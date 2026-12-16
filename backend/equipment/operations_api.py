from datetime import date, datetime
from typing import Literal
from uuid import UUID

from backend_platform.api import define_http_endpoint, not_found
from cleanforce_identity.users.facade import current_identity
from django.db.models import Q
from django.http import HttpRequest
from django.views.decorators.csrf import csrf_protect
from ninja import Query, Router, Schema, Status
from pydantic import Field, field_validator, model_validator

from companies.access import capabilities, require_member
from config.contracts import CommandInput, PageInput, RevisionInput, paginate

from . import condition, handoffs, reconciliation, recovery, request_decisions, returns
from .api import AssetView, RequestView
from .models import (
    AssetIncident,
    AssetLifecycleEvent,
    AssetServiceEvent,
    CustodyHandoff,
    CustodyPeriod,
    ReconciliationCase,
    ToolRequest,
    WarehouseRoleGrant,
)
from .queries import asset_view, assets_with_availability

router = Router(tags=["equipment operations"])


class NoteInput(RevisionInput):
    note: str = Field(default="", max_length=2000)


class ReasonInput(RevisionInput):
    note: str = Field(min_length=1, max_length=2000)


class ReceiptInput(NoteInput):
    """Personal receipts require a return date. Coded tools also need a code or photo."""

    expected_return_on: date | None = None
    unit_code: str | None = Field(default=None, max_length=12)
    photo_id: UUID | None = None

    @field_validator("unit_code")
    @classmethod
    def unit_code_format(cls, value):
        # A misread label is a mismatch for the command to report, not a malformed request.
        return (value or "").upper() or None


class HandoffInput(RevisionInput):
    request_key: UUID
    destination_membership_id: UUID | None = None
    destination_warehouse_id: UUID | None = None
    note: str = Field(default="", max_length=2000)
    photo_id: UUID | None = None


class HandoffView(Schema):
    id: UUID
    asset_id: UUID
    source_custody_id: UUID
    destination_membership_id: UUID | None
    destination_warehouse_id: UUID | None
    tool_request_id: UUID | None
    proposed_by_id: UUID
    status: Literal["pending", "accepted", "declined", "cancelled"]
    proposed_at: datetime
    resolved_at: datetime | None
    resolved_by_id: UUID | None
    note: str
    resolution_note: str
    revision: int
    photo_ids: list[UUID]
    source_warehouse_id: UUID | None
    destination_name: str
    proposed_by_name: str
    requires_unit_code: bool
    receipt_verification: Literal["", "code", "photo"]
    receipt_photo_id: UUID | None

    @staticmethod
    def resolve_requires_unit_code(obj):
        return obj.asset.tool_model.requires_unit_code

    @staticmethod
    def resolve_source_warehouse_id(obj):
        return obj.source_custody.holder_warehouse_id

    @staticmethod
    def resolve_destination_name(obj):
        return (
            obj.destination_membership.person.preferred_name
            if obj.destination_membership_id
            else obj.destination_warehouse.name
        )

    @staticmethod
    def resolve_proposed_by_name(obj):
        return obj.proposed_by.person.preferred_name

    @staticmethod
    def resolve_photo_ids(obj):
        return list(obj.handoffattachment_set.values_list("file_id", flat=True))


class HandoffPage(Schema):
    items: list[HandoffView]
    next_offset: int | None


class RequestPage(Schema):
    items: list[RequestView]
    next_offset: int | None


class CustodyView(Schema):
    id: UUID
    asset_id: UUID
    holder_membership_id: UUID | None
    holder_warehouse_id: UUID | None
    starts_at: datetime
    ends_at: datetime | None
    holder_name: str

    @staticmethod
    def resolve_holder_name(obj):
        return (
            obj.holder_membership.person.preferred_name
            if obj.holder_membership_id
            else obj.holder_warehouse.name
        )


class CustodyPage(Schema):
    items: list[CustodyView]
    next_offset: int | None


class IncidentInput(RevisionInput):
    kind: Literal["damage", "missing"]
    description: str = Field(min_length=1, max_length=2000)
    photo_id: UUID | None = None


class IncidentView(Schema):
    id: UUID
    asset_id: UUID
    kind: Literal["damage", "missing"]
    description: str
    reported_by_id: UUID
    reported_at: datetime
    resolved_at: datetime | None
    resolved_by_id: UUID | None
    resolution_note: str
    revision: int
    photo_ids: list[UUID]
    reported_by_name: str
    resolved_by_name: str | None

    @staticmethod
    def resolve_reported_by_name(obj):
        return obj.reported_by.person.preferred_name

    @staticmethod
    def resolve_resolved_by_name(obj):
        return obj.resolved_by.person.preferred_name if obj.resolved_by_id else None

    @staticmethod
    def resolve_photo_ids(obj):
        return list(obj.incidentattachment_set.values_list("file_id", flat=True))


class IncidentPage(Schema):
    items: list[IncidentView]
    next_offset: int | None


class ServiceInput(ReasonInput):
    serviceability: Literal["serviceable", "damaged", "out_of_service"]
    photo_id: UUID | None = None


class ServiceView(Schema):
    id: UUID
    asset_id: UUID
    performed_by_id: UUID
    occurred_at: datetime
    resulting_serviceability: Literal["serviceable", "damaged", "out_of_service"]
    note: str
    photo_ids: list[UUID]
    performed_by_name: str

    @staticmethod
    def resolve_performed_by_name(obj):
        return obj.performed_by.person.preferred_name

    @staticmethod
    def resolve_photo_ids(obj):
        return list(obj.serviceeventattachment_set.values_list("file_id", flat=True))


class ServicePage(Schema):
    items: list[ServiceView]
    next_offset: int | None


class LifecycleInput(ReasonInput):
    lifecycle: Literal["active", "retired", "disposed"]


class ExtensionInput(CommandInput):
    requested_until: date
    note: str = Field(default="", max_length=2000)


class ExtensionView(Schema):
    id: UUID
    requested_until: date
    note: str
    status: Literal["pending", "approved", "declined", "cancelled"]
    revision: int


class OverdueTool(Schema):
    asset_id: UUID
    name: str
    unit_code: str
    holder_name: str
    due_on: date
    days_overdue: int


class ExtensionRequest(Schema):
    id: UUID
    asset_id: UUID
    name: str
    unit_code: str
    requested_by_name: str
    due_on: date | None
    requested_until: date
    note: str
    revision: int


class ExtensionNotice(Schema):
    id: UUID
    asset_id: UUID
    name: str
    unit_code: str
    holder_name: str
    due_on: date
    changed_at: datetime
    note: str


class ReturnsDue(Schema):
    extension_notices: list[ExtensionNotice]
    overdue: list[OverdueTool]
    extensions: list[ExtensionRequest]


class RecoveryInput(NoteInput):
    """Take a tool back into its warehouse, hand a found one to whoever has it, or write it off."""

    outcome: Literal["take_back", "found_with", "write_off"]
    membership_id: UUID | None = None

    @model_validator(mode="after")
    def holder_for_found(self):
        if (self.outcome == "found_with") != (self.membership_id is not None):
            raise ValueError("Name who has the tool only when it was found with someone.")
        return self


class LifecycleView(Schema):
    id: UUID
    asset_id: UUID
    actor_id: UUID
    actor_name: str
    occurred_at: datetime
    from_lifecycle: Literal["active", "retired", "disposed"]
    to_lifecycle: Literal["active", "retired", "disposed"]
    reason: str

    @staticmethod
    def resolve_actor_name(obj):
        return obj.actor.person.preferred_name


class LifecyclePage(Schema):
    items: list[LifecycleView]
    next_offset: int | None


ReconciliationKind = Literal["custody_dispute", "missing_asset", "duplicate_asset"]
ReconciliationOutcome = Literal[
    "merge", "not_duplicate", "found", "write_off", "move_custody", "records_correct"
]


class ReconciliationInput(CommandInput):
    kind: ReconciliationKind
    # Required for a duplicate: the other record for the same physical unit.
    duplicate_of_id: UUID | None = None
    narrative: str = Field(default="", max_length=4000)


# Which fields each outcome needs. Everything else must be left out.
RESOLUTION_FIELDS = {
    "merge": {"keep_asset_id", "expected_asset_revision", "expected_duplicate_revision"},
    "not_duplicate": set(),
    "found": {"expected_asset_revision", "destination"},
    "write_off": {"expected_asset_revision"},
    "move_custody": {"expected_asset_revision", "destination"},
    "records_correct": set(),
}


class ReconciliationResolution(RevisionInput):
    """How a case was settled. Each outcome takes only the fields it needs:

    - merge: keep_asset_id, expected_asset_revision, expected_duplicate_revision
    - found, move_custody: expected_asset_revision and one destination
    - write_off: expected_asset_revision
    - not_duplicate, records_correct: nothing more

    A note and a photo are optional on every outcome.
    """

    outcome: ReconciliationOutcome
    keep_asset_id: UUID | None = None
    expected_asset_revision: int | None = Field(default=None, ge=1)
    expected_duplicate_revision: int | None = Field(default=None, ge=1)
    destination_membership_id: UUID | None = None
    destination_warehouse_id: UUID | None = None
    note: str = Field(default="", max_length=2000)
    photo_id: UUID | None = None

    @model_validator(mode="after")
    def fields_match_outcome(self):
        needed = RESOLUTION_FIELDS[self.outcome]
        given = {
            name
            for name in ("keep_asset_id", "expected_asset_revision", "expected_duplicate_revision")
            if getattr(self, name) is not None
        }
        destinations = [self.destination_membership_id, self.destination_warehouse_id]
        if any(destinations):
            given.add("destination")
        if missing := sorted(needed - given):
            raise ValueError(f"{self.outcome} needs {', '.join(missing)}.")
        if extra := sorted(given - needed):
            raise ValueError(f"{self.outcome} does not take {', '.join(extra)}.")
        if "destination" in needed and all(destinations):
            raise ValueError("Choose one person or one warehouse, not both.")
        return self


class ReconciliationRecordView(Schema):
    """One tool record in a case, with what tells two units apart."""

    id: UUID
    name: str
    manufacturer: str
    model_number: str
    serial_number: str | None
    unit_code: str | None
    registration_photo_id: UUID | None
    registered_at: datetime
    holder_name: str | None
    lifecycle: Literal["active", "retired", "disposed"]
    revision: int


class ReconciliationView(Schema):
    id: UUID
    asset_id: UUID
    duplicate_of_id: UUID | None
    kind: ReconciliationKind
    narrative: str
    opened_at: datetime
    opened_by_id: UUID
    opened_by_name: str
    resolved_at: datetime | None
    resolved_by_id: UUID | None
    outcome: ReconciliationOutcome | None
    resolution_note: str
    corrected_custody_id: UUID | None
    revision: int
    photo_ids: list[UUID]
    record: ReconciliationRecordView
    duplicate_record: ReconciliationRecordView | None

    @staticmethod
    def resolve_photo_ids(obj):
        return list(obj.reconciliationattachment_set.values_list("file_id", flat=True))

    @staticmethod
    def resolve_opened_by_name(obj):
        return obj.opened_by.person.preferred_name

    @staticmethod
    def resolve_outcome(obj):
        return obj.outcome or None

    @staticmethod
    def resolve_record(obj):
        return reconciliation.record_summary(obj.asset)

    @staticmethod
    def resolve_duplicate_record(obj):
        return reconciliation.record_summary(obj.duplicate_of)


class ReconciliationPage(Schema):
    items: list[ReconciliationView]
    next_offset: int | None


def asset_detail(request: HttpRequest, company_id: UUID, asset_id: UUID):
    member = require_member(current_identity(request), company_id, "tools.read")
    asset = assets_with_availability(company_id).filter(pk=asset_id).first()
    if asset is None:
        raise not_found("Tool not found.")
    return asset_view(asset, sensitive="tools.manage" in capabilities(member), viewer_id=member.pk)


def requests_list(
    request: HttpRequest,
    company_id: UUID,
    page: Query[PageInput],
    pending: bool = True,
    warehouse_id: UUID | None = None,
    asset_id: UUID | None = None,
    mine: bool = False,
):
    member = require_member(current_identity(request), company_id, "tools.read")
    query = ToolRequest.objects.filter(company_id=company_id).select_related(
        "source_custody", "requester__person", "asset__tool_model"
    )
    if "tools.manage" not in capabilities(member):
        grants = WarehouseRoleGrant.objects.filter(
            membership=member, revoked_at__isnull=True
        ).values_list("warehouse_id", flat=True)
        query = query.filter(
            Q(requester=member) | Q(source_custody__holder_warehouse_id__in=grants)
        )
    if pending:
        query = query.filter(status__in=["pending", "approved"])
    if asset_id:
        query = query.filter(asset_id=asset_id)
    if mine:
        query = query.filter(requester=member)
    if warehouse_id:
        query = query.filter(source_custody__holder_warehouse_id=warehouse_id)
    return paginate(query.order_by("requested_at", "id"), page.limit, page.offset)


@csrf_protect
def request_decide(
    request: HttpRequest,
    company_id: UUID,
    request_id: UUID,
    action: Literal["approve", "reject", "withdraw"],
    data: NoteInput,
):
    return request_decisions.decide_request(
        current_identity(request), company_id, request_id, action, data
    )


@csrf_protect
def handoff_propose(request: HttpRequest, company_id: UUID, asset_id: UUID, data: HandoffInput):
    result, created = handoffs.propose_handoff(
        current_identity(request), company_id, asset_id, data
    )
    return Status(201 if created else 200, HandoffView.model_validate(result))


@csrf_protect
def handoff_resolve(
    request: HttpRequest,
    company_id: UUID,
    handoff_id: UUID,
    action: Literal["accept", "decline", "cancel", "void"],
    data: ReceiptInput,
):
    return handoffs.resolve_handoff(current_identity(request), company_id, handoff_id, action, data)


def handoffs_list(
    request: HttpRequest,
    company_id: UUID,
    page: Query[PageInput],
    pending: bool = True,
    warehouse_id: UUID | None = None,
    mine: bool = False,
):
    member = require_member(current_identity(request), company_id, "tools.read")
    query = CustodyHandoff.objects.filter(company_id=company_id).select_related(
        "asset__tool_model",
        "source_custody",
        "destination_membership__person",
        "destination_warehouse",
        "proposed_by__person",
    )
    if "tools.manage" not in capabilities(member):
        grants = WarehouseRoleGrant.objects.filter(
            membership=member, revoked_at__isnull=True
        ).values_list("warehouse_id", flat=True)
        query = query.filter(
            Q(proposed_by=member)
            | Q(destination_membership=member)
            | Q(destination_warehouse_id__in=grants)
            | Q(source_custody__holder_warehouse_id__in=grants)
            | (
                Q(source_custody__holder_membership_id__isnull=False)
                & Q(asset__responsible_warehouse_id__in=grants)
            )
        )
    if mine:
        query = query.filter(Q(proposed_by=member) | Q(destination_membership=member))
    if pending:
        query = query.filter(status="pending")
    if warehouse_id:
        query = query.filter(
            Q(destination_warehouse_id=warehouse_id)
            | Q(source_custody__holder_warehouse_id=warehouse_id)
            | (
                Q(source_custody__holder_membership_id__isnull=False)
                & Q(asset__responsible_warehouse_id=warehouse_id)
            )
        )
    return paginate(query.order_by("proposed_at", "id"), page.limit, page.offset)


def custody_history(request: HttpRequest, company_id: UUID, asset_id: UUID, page: Query[PageInput]):
    require_member(current_identity(request), company_id, "tools.read")
    if not assets_with_availability(company_id).filter(pk=asset_id).exists():
        raise not_found("Tool not found.")
    return paginate(
        CustodyPeriod.objects.filter(company_id=company_id, asset_id=asset_id)
        .select_related("holder_membership__person", "holder_warehouse")
        .order_by("-starts_at", "id"),
        page.limit,
        page.offset,
    )


@csrf_protect
def incident_report(request: HttpRequest, company_id: UUID, asset_id: UUID, data: IncidentInput):
    return condition.report_incident(current_identity(request), company_id, asset_id, data)


def incidents_list(
    request: HttpRequest,
    company_id: UUID,
    page: Query[PageInput],
    open_only: bool = True,
    asset_id: UUID | None = None,
):
    require_member(current_identity(request), company_id, "tools.read")
    query = AssetIncident.objects.filter(company_id=company_id).select_related(
        "reported_by__person", "resolved_by__person"
    )
    if open_only:
        query = query.filter(resolved_at__isnull=True)
    if asset_id:
        query = query.filter(asset_id=asset_id)
    return paginate(query.order_by("-reported_at", "id"), page.limit, page.offset)


@csrf_protect
def missing_resolve(request: HttpRequest, company_id: UUID, incident_id: UUID, data: ReasonInput):
    return condition.resolve_missing(current_identity(request), company_id, incident_id, data)


@csrf_protect
def service_record(request: HttpRequest, company_id: UUID, asset_id: UUID, data: ServiceInput):
    return condition.record_service(current_identity(request), company_id, asset_id, data)


def services_list(request: HttpRequest, company_id: UUID, asset_id: UUID, page: Query[PageInput]):
    require_member(current_identity(request), company_id, "tools.read")
    return paginate(
        AssetServiceEvent.objects.filter(company_id=company_id, asset_id=asset_id)
        .select_related("performed_by__person")
        .order_by("-occurred_at", "id"),
        page.limit,
        page.offset,
    )


@csrf_protect
def lifecycle_change(request: HttpRequest, company_id: UUID, asset_id: UUID, data: LifecycleInput):
    asset = condition.change_lifecycle(current_identity(request), company_id, asset_id, data)
    return asset_view(assets_with_availability(company_id).get(pk=asset.pk), sensitive=True)


@csrf_protect
def tool_recover(request: HttpRequest, company_id: UUID, asset_id: UUID, data: RecoveryInput):
    asset = recovery.recover_tool(current_identity(request), company_id, asset_id, data)
    return asset_view(assets_with_availability(company_id).get(pk=asset.pk), sensitive=True)


@csrf_protect
def extension_request(request: HttpRequest, company_id: UUID, asset_id: UUID, data: ExtensionInput):
    result = returns.extend_return(current_identity(request), company_id, asset_id, data)
    return Status(201, ExtensionView.model_validate(result))


@csrf_protect
def extension_decide(
    request: HttpRequest,
    company_id: UUID,
    extension_id: UUID,
    action: Literal["approve", "decline", "cancel"],
    data: NoteInput,
):
    return returns.decide_extension(
        current_identity(request), company_id, extension_id, action, data
    )


def returns_due_view(request: HttpRequest, company_id: UUID):
    return returns.returns_due(current_identity(request), company_id)


def lifecycle_history(
    request: HttpRequest, company_id: UUID, asset_id: UUID, page: Query[PageInput]
):
    require_member(current_identity(request), company_id, "tools.read")
    return paginate(
        AssetLifecycleEvent.objects.filter(company_id=company_id, asset_id=asset_id)
        .select_related("actor__person")
        .order_by("-occurred_at", "id"),
        page.limit,
        page.offset,
    )


@csrf_protect
def case_open(request: HttpRequest, company_id: UUID, asset_id: UUID, data: ReconciliationInput):
    return reconciliation.open_case(current_identity(request), company_id, asset_id, data)


@csrf_protect
def case_resolve(
    request: HttpRequest, company_id: UUID, case_id: UUID, data: ReconciliationResolution
):
    return reconciliation.resolve_case(current_identity(request), company_id, case_id, data)


def cases_list(
    request: HttpRequest, company_id: UUID, page: Query[PageInput], open_only: bool = True
):
    require_member(current_identity(request), company_id, "reconciliation.manage")
    query = ReconciliationCase.objects.filter(company_id=company_id).select_related(
        "asset__tool_model", "duplicate_of__tool_model", "opened_by__person"
    )
    if open_only:
        query = query.filter(resolved_at__isnull=True)
    return paginate(query.order_by("-opened_at", "id"), page.limit, page.offset)


define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/tools/{asset_id}",
    endpoint=asset_detail,
    response=AssetView,
)
define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/tool-requests",
    endpoint=requests_list,
    response=RequestPage,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/tool-requests/{request_id}/{action}",
    endpoint=request_decide,
    response=RequestView,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/tools/{asset_id}/handoffs",
    endpoint=handoff_propose,
    response={200: HandoffView, 201: HandoffView},
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/handoffs/{handoff_id}/{action}",
    endpoint=handoff_resolve,
    response=HandoffView,
)
define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/handoffs",
    endpoint=handoffs_list,
    response=HandoffPage,
)
define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/tools/{asset_id}/custody",
    endpoint=custody_history,
    response=CustodyPage,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/tools/{asset_id}/incidents",
    endpoint=incident_report,
    response=IncidentView,
)
define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/incidents",
    endpoint=incidents_list,
    response=IncidentPage,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/incidents/{incident_id}/found",
    endpoint=missing_resolve,
    response=IncidentView,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/tools/{asset_id}/service",
    endpoint=service_record,
    response=ServiceView,
)
define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/tools/{asset_id}/service",
    endpoint=services_list,
    response=ServicePage,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/tools/{asset_id}/lifecycle",
    endpoint=lifecycle_change,
    response=AssetView,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/tools/{asset_id}/recover",
    endpoint=tool_recover,
    response=AssetView,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/tools/{asset_id}/extensions",
    endpoint=extension_request,
    response={201: ExtensionView},
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/extensions/{extension_id}/{action}",
    endpoint=extension_decide,
    response=ExtensionView,
)
define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/returns-due",
    endpoint=returns_due_view,
    response=ReturnsDue,
)
define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/tools/{asset_id}/lifecycle",
    endpoint=lifecycle_history,
    response=LifecyclePage,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/tools/{asset_id}/reconciliations",
    endpoint=case_open,
    response=ReconciliationView,
)
define_http_endpoint(
    router,
    method="post",
    path="/companies/{company_id}/reconciliations/{case_id}/resolve",
    endpoint=case_resolve,
    response=ReconciliationView,
)
define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/reconciliations",
    endpoint=cases_list,
    response=ReconciliationPage,
)
