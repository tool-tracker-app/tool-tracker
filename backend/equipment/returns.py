"""A holder can extend their own due date immediately. The office sees a notice."""

from datetime import timedelta

from backend_platform.api import conflict, forbidden, not_found
from django.db import transaction
from django.utils import timezone

from companies.access import authorize_write, capabilities, require_member
from companies.audit import record_company_event
from companies.revisions import expect_revision

from .access import lock_asset, require_warehouse_authority
from .events import asset_event_metadata
from .handoffs import current_custody
from .models import CustodyPeriod, ReturnExtension, WarehouseRoleGrant


@transaction.atomic
def extend_return(identity, company_id, asset_id, data):
    member = authorize_write(identity, company_id, "tools.read")
    asset = lock_asset(company_id, asset_id)
    custody = current_custody(asset)
    if custody.holder_membership_id != member.pk:
        raise forbidden("Only the current holder can extend the return date.")
    if data.requested_until < timezone.localdate():
        raise conflict("Pick today or a later date.", code="return_date_past")
    if custody.due_on and data.requested_until <= custody.due_on:
        raise conflict("Pick a date after the current due date.", code="return_date_not_later")
    previous = custody.due_on
    now = timezone.now()
    # A holder saving a date supersedes any outstanding pre-upgrade request.
    ReturnExtension.objects.filter(custody=custody, status="pending").update(
        status="cancelled", decided_at=now
    )
    custody.due_on = data.requested_until
    custody.save(update_fields=["due_on"])
    extension = ReturnExtension.objects.create(
        company_id=company_id,
        custody=custody,
        requested_by=member,
        requested_until=data.requested_until,
        note=data.note.strip(),
        # Use the existing completed state without attributing a decision to a manager.
        status="approved",
        decided_at=now,
    )
    asset.revision += 1
    asset.save(update_fields=["revision"])
    record_company_event(
        identity,
        company_id,
        "equipment.return.extended",
        extension,
        metadata=asset_event_metadata(
            asset,
            previous_due_on=previous.isoformat() if previous else None,
            due_on=custody.due_on.isoformat(),
        ),
    )
    return extension


@transaction.atomic
def decide_extension(identity, company_id, extension_id, action, data):
    member = authorize_write(identity, company_id, "tools.read")
    reference = ReturnExtension.objects.filter(company_id=company_id, pk=extension_id).first()
    if reference is None:
        raise not_found("Extension request not found.")
    custody = CustodyPeriod.objects.get(pk=reference.custody_id)
    asset = lock_asset(company_id, custody.asset_id)
    extension = ReturnExtension.objects.select_for_update().get(pk=extension_id)
    if action == "cancel":
        if extension.requested_by_id != member.pk:
            raise forbidden("Only the person who asked can cancel.")
        target = "cancelled"
    else:
        require_warehouse_authority(member, asset.responsible_warehouse_id)
        target = "approved" if action == "approve" else "declined"
    if extension.status == target:
        return extension
    expect_revision(extension, data.expected_revision)
    if extension.status != "pending":
        raise conflict("This request was already decided.", code="extension_resolved")
    custody = CustodyPeriod.objects.select_for_update().get(pk=extension.custody_id)
    if custody.ends_at is not None:
        raise conflict("The tool has already changed hands.", code="stale_custody")
    if target == "approved":
        custody.due_on = extension.requested_until
        custody.save(update_fields=["due_on"])
    extension.status = target
    extension.decided_at = timezone.now()
    extension.decided_by = member if target != "cancelled" else None
    extension.decision_note = data.note.strip()
    extension.revision += 1
    extension.save()
    asset.revision += 1
    asset.save(update_fields=["revision"])
    record_company_event(
        identity,
        company_id,
        f"equipment.return.extension_{target}",
        extension,
        metadata=asset_event_metadata(asset, requested_until=str(extension.requested_until)),
    )
    return extension


def returns_due(identity, company_id):
    """Scope overdue tools and recent extension notices to the viewer’s warehouses."""
    member = require_member(identity, company_id, "tools.read")
    visible = CustodyPeriod.objects.filter(company_id=company_id, holder_membership__isnull=False)
    if "tools.manage" not in capabilities(member):
        managed = WarehouseRoleGrant.objects.filter(
            membership=member, revoked_at__isnull=True
        ).values("warehouse_id")
        visible = visible.filter(asset__responsible_warehouse_id__in=managed)
    open_custody = visible.filter(ends_at__isnull=True)
    today = timezone.localdate()
    overdue = (
        open_custody.filter(due_on__lt=today)
        .select_related("asset__tool_model", "holder_membership__person")
        .order_by("due_on")
    )
    notices = (
        ReturnExtension.objects.filter(
            company_id=company_id,
            custody__in=visible.values("pk"),
            status="approved",
            decided_by__isnull=True,
            decided_at__gte=timezone.now() - timedelta(days=7),
        )
        .select_related("custody__asset__tool_model", "requested_by__person")
        .order_by("-decided_at", "-pk")[:20]
    )
    # Keep old clients' approval list separate from informational notices.
    extensions = (
        ReturnExtension.objects.filter(status="pending", custody__in=open_custody.values("pk"))
        .select_related("custody__asset__tool_model", "requested_by__person")
        .order_by("requested_at")
    )
    return {
        "overdue": [
            {
                "asset_id": period.asset_id,
                "name": period.asset.tool_model.name,
                "unit_code": period.asset.unit_code,
                "holder_name": period.holder_membership.person.preferred_name,
                "due_on": period.due_on,
                "days_overdue": (today - period.due_on).days,
            }
            for period in overdue
        ],
        "extension_notices": [
            {
                "id": item.id,
                "asset_id": item.custody.asset_id,
                "name": item.custody.asset.tool_model.name,
                "unit_code": item.custody.asset.unit_code,
                "holder_name": item.requested_by.person.preferred_name,
                "due_on": item.requested_until,
                "changed_at": item.decided_at,
                "note": item.note,
            }
            for item in notices
        ],
        "extensions": [
            {
                "id": item.id,
                "asset_id": item.custody.asset_id,
                "name": item.custody.asset.tool_model.name,
                "unit_code": item.custody.asset.unit_code,
                "requested_by_name": item.requested_by.person.preferred_name,
                "due_on": item.custody.due_on,
                "requested_until": item.requested_until,
                "note": item.note,
                "revision": item.revision,
            }
            for item in extensions
        ],
    }
