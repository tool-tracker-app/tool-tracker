from datetime import timedelta
from uuid import uuid4

import pytest
from backend_platform.jobs import run_pending_jobs
from backend_platform.models import PlatformAuditEventRecord
from django.utils import timezone

from equipment.models import CustodyPeriod, ReturnExtension
from tests.test_custody_workflows import custody  # noqa: F401

JSON = "application/json"


def checkout(ctx, days=3):
    asset = ctx.world.assets[0]
    due = timezone.localdate() + timedelta(days=days)
    request = ctx.worker.post(
        f"{ctx.base}/tools/{asset.pk}/requests",
        {"request_key": str(uuid4()), "expected_return_on": str(due)},
        content_type=JSON,
    )
    assert request.status_code == 201, request.content
    assert request.json()["expected_return_on"] == str(due)
    approved = ctx.manager.post(
        f"{ctx.base}/tool-requests/{request.json()['id']}/approve",
        {"expected_revision": 1},
        content_type=JSON,
    )
    assert approved.status_code == 200, approved.content
    return asset, due


def open_period(asset):
    return CustodyPeriod.objects.get(asset=asset, ends_at__isnull=True)


def test_the_return_date_becomes_the_due_date_and_lapses_into_overdue(custody):  # noqa: F811
    ctx = custody
    asset, due = checkout(ctx)
    tool = ctx.manager.get(f"{ctx.base}/tools/{asset.pk}").json()
    assert tool["due_on"] == str(due) and tool["overdue"] is False
    period = open_period(asset)
    period.due_on = timezone.localdate() - timedelta(days=2)
    period.save()
    tool = ctx.manager.get(f"{ctx.base}/tools/{asset.pk}").json()
    assert tool["overdue"] is True
    due_list = ctx.manager.get(f"{ctx.base}/returns-due").json()
    assert [(item["asset_id"], item["days_overdue"]) for item in due_list["overdue"]] == [
        (str(asset.pk), 2)
    ]
    # A worker with no warehouse to manage sees none of it.
    assert ctx.receiver.get(f"{ctx.base}/returns-due").json() == {
        "overdue": [],
        "extensions": [],
        "extension_notices": [],
    }


def test_a_past_return_date_is_refused(custody):  # noqa: F811
    ctx = custody
    response = ctx.worker.post(
        f"{ctx.base}/tools/{ctx.world.assets[0].pk}/requests",
        {
            "request_key": str(uuid4()),
            "expected_return_on": str(timezone.localdate() - timedelta(days=1)),
        },
        content_type=JSON,
    )
    assert response.status_code == 409 and response.json()["code"] == "return_date_past"


def test_holder_extends_immediately_and_office_gets_a_notice(custody):  # noqa: F811
    ctx = custody
    asset, due = checkout(ctx)
    later = due + timedelta(days=7)
    path = f"{ctx.base}/tools/{asset.pk}/extensions"
    body = {"requested_until": str(later), "note": "Job ran long"}
    for other in (ctx.receiver, ctx.manager):
        assert other.post(path, body, content_type=JSON).status_code == 403
    assert open_period(asset).due_on == due
    changed = ctx.worker.post(path, body, content_type=JSON)
    assert changed.status_code == 201, changed.content
    assert open_period(asset).due_on == later
    assert not ReturnExtension.objects.filter(custody=open_period(asset), status="pending").exists()
    tool = ctx.manager.get(f"{ctx.base}/tools/{asset.pk}").json()
    assert tool["due_on"] == str(later) and tool["pending_extension_until"] is None
    queue = f"{ctx.base}/returns-due"
    assert ctx.receiver.get(queue).json()["extension_notices"] == []
    office = ctx.manager.get(queue).json()
    assert office["extensions"] == []
    (notice,) = office["extension_notices"]
    assert notice["asset_id"] == str(asset.pk) and notice["due_on"] == str(later)
    assert notice["note"] == "Job ran long" and notice["holder_name"]
    run_pending_jobs(limit=100)
    event = PlatformAuditEventRecord.objects.get(event_key="equipment.return.extended")
    assert event.actor_user_id == ctx.world.user.id
    assert event.metadata["previous_due_on"] == str(due)
    assert event.metadata["due_on"] == str(later)
    assert ctx.worker.post(path, body, content_type=JSON).status_code == 409
    assert len(ctx.manager.get(queue).json()["extension_notices"]) == 1
    decline = f"{ctx.base}/extensions/{changed.json()['id']}/decline"
    assert ctx.manager.post(decline, {"expected_revision": 1}, content_type=JSON).status_code == 409
    assert open_period(asset).due_on == later
    next_date = later + timedelta(days=3)
    again = ctx.worker.post(path, {"requested_until": str(next_date)}, content_type=JSON)
    assert again.status_code == 201 and open_period(asset).due_on == next_date
    assert [n["due_on"] for n in ctx.manager.get(queue).json()["extension_notices"]] == [
        str(next_date),
        str(later),
    ]


def test_overdue_holder_can_extend_to_today_without_a_note(custody):  # noqa: F811
    ctx = custody
    asset, _ = checkout(ctx)
    period = open_period(asset)
    today = timezone.localdate()
    period.due_on = today - timedelta(days=3)
    period.save()
    path = f"{ctx.base}/tools/{asset.pk}/extensions"
    past = {"requested_until": str(today - timedelta(days=1))}
    assert ctx.worker.post(path, past, content_type=JSON).status_code == 409
    body = {"requested_until": str(today)}
    assert ctx.worker.post(path, body, content_type=JSON).status_code == 201
    assert open_period(asset).due_on == today
    assert ctx.manager.get(f"{ctx.base}/returns-due").json()["overdue"] == []


def offer_to_receiver(ctx, asset, sender):
    asset.refresh_from_db()
    proposed = sender.post(
        f"{ctx.base}/tools/{asset.pk}/handoffs",
        {
            "request_key": str(uuid4()),
            "expected_revision": asset.revision,
            "destination_membership_id": str(ctx.receiver_member.pk),
        },
        content_type=JSON,
    ).json()
    return f"{ctx.base}/handoffs/{proposed['id']}/accept", {
        "expected_revision": proposed["revision"]
    }


def test_receiving_from_warehouse_requires_a_date_even_on_direct_issue(custody):  # noqa: F811
    ctx = custody
    asset = ctx.world.assets[0]
    path, receipt = offer_to_receiver(ctx, asset, ctx.manager)
    for value, code in [
        (None, "return_date_required"),
        (str(timezone.localdate() - timedelta(days=1)), "return_date_past"),
    ]:
        body = receipt if value is None else {**receipt, "expected_return_on": value}
        response = ctx.receiver.post(path, body, content_type=JSON)
        assert response.status_code == 409 and response.json()["code"] == code
        assert open_period(asset).holder_warehouse == ctx.world.warehouse
    date = timezone.localdate() + timedelta(days=6)
    receipt["expected_return_on"] = str(date)
    for _ in range(2):
        assert ctx.receiver.post(path, receipt, content_type=JSON).status_code == 200
    assert open_period(asset).due_on == date
    assert CustodyPeriod.objects.filter(asset=asset).count() == 2


@pytest.mark.parametrize(
    ("previous_days", "chosen_days"),
    [(3, 0), (3, 2), (3, 3), (3, 14), (-1, 0), (-1, 14), (-1, -1)],
)
def test_recipient_sets_their_own_due_date(custody, previous_days, chosen_days):  # noqa: F811
    ctx = custody
    asset, _ = checkout(ctx)
    today = timezone.localdate()
    previous = open_period(asset)
    previous.due_on = today + timedelta(days=previous_days)
    previous.save()
    path, receipt = offer_to_receiver(ctx, asset, ctx.worker)
    missing = ctx.receiver.post(path, receipt, content_type=JSON)
    assert missing.status_code == 409 and missing.json()["code"] == "return_date_required"
    assert open_period(asset) == previous

    chosen = today + timedelta(days=chosen_days)
    receipt["expected_return_on"] = str(chosen)
    accepted = ctx.receiver.post(path, receipt, content_type=JSON)
    assert accepted.status_code == 200, accepted.content
    assert open_period(asset).holder_membership == ctx.receiver_member
    assert open_period(asset).due_on == chosen
    previous.refresh_from_db()
    assert previous.due_on == today + timedelta(days=previous_days)
    assert previous.ends_at is not None

    tool = ctx.manager.get(f"{ctx.base}/tools/{asset.pk}").json()
    assert tool["due_on"] == str(chosen)
    assert tool["overdue"] is (chosen < today)
    assert tool["pending_extension_until"] is None
    queue = ctx.manager.get(f"{ctx.base}/returns-due").json()
    assert queue["extensions"] == []
    assert bool(queue["overdue"]) is (chosen < today)


def test_a_tool_records_where_it_is_kept(custody):  # noqa: F811
    ctx = custody
    registered = ctx.manager.post(
        f"{ctx.base}/tools",
        {
            "request_key": str(uuid4()),
            "tool_model_id": str(ctx.world.model.pk),
            "warehouse_id": str(ctx.world.warehouse.pk),
            "storage_location": "  Rack 1 - A ",
        },
        content_type=JSON,
    )
    assert registered.status_code == 201, registered.content
    assert registered.json()["storage_location"] == "Rack 1 - A"
