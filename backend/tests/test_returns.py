from datetime import timedelta
from uuid import uuid4

from django.utils import timezone

from equipment.models import CustodyPeriod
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
    assert ctx.receiver.get(f"{ctx.base}/returns-due").json() == {"overdue": [], "extensions": []}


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


def test_a_holder_asks_for_more_time_and_a_manager_decides(custody):  # noqa: F811
    ctx = custody
    asset, due = checkout(ctx)
    later = due + timedelta(days=7)
    path = f"{ctx.base}/tools/{asset.pk}/extensions"
    assert (
        ctx.receiver.post(path, {"requested_until": str(later)}, content_type=JSON).status_code
        == 403
    )
    asked = ctx.worker.post(
        path, {"requested_until": str(later), "note": "Job ran long"}, content_type=JSON
    )
    assert asked.status_code == 201, asked.content
    again = ctx.worker.post(path, {"requested_until": str(later)}, content_type=JSON)
    assert again.json()["code"] == "extension_pending"
    tool = ctx.worker.get(f"{ctx.base}/tools/{asset.pk}").json()
    assert tool["pending_extension_until"] == str(later)
    listed = ctx.manager.get(f"{ctx.base}/returns-due").json()["extensions"]
    assert [item["note"] for item in listed] == ["Job ran long"]
    decide = f"{ctx.base}/extensions/{asked.json()['id']}"
    assert (
        ctx.worker.post(
            f"{decide}/approve", {"expected_revision": 1}, content_type=JSON
        ).status_code
        == 403
    )
    approved = ctx.manager.post(f"{decide}/approve", {"expected_revision": 1}, content_type=JSON)
    assert approved.status_code == 200 and approved.json()["status"] == "approved"
    assert open_period(asset).due_on == later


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


def test_a_recipient_must_choose_a_date_and_cannot_extend_the_deadline(custody):  # noqa: F811
    ctx = custody
    asset, due = checkout(ctx)
    path, receipt = offer_to_receiver(ctx, asset, ctx.worker)
    missing = ctx.receiver.post(path, receipt, content_type=JSON)
    assert missing.status_code == 409 and missing.json()["code"] == "return_date_required"
    receipt["expected_return_on"] = str(due + timedelta(days=1))
    late = ctx.receiver.post(path, receipt, content_type=JSON)
    assert late.status_code == 409 and late.json()["code"] == "return_extension_required"
    assert open_period(asset).holder_membership == ctx.world.member
    assert open_period(asset).due_on == due
    earlier = due - timedelta(days=1)
    receipt["expected_return_on"] = str(earlier)
    accepted = ctx.receiver.post(path, receipt, content_type=JSON)
    assert accepted.status_code == 200, accepted.content
    assert open_period(asset).holder_membership == ctx.receiver_member
    assert open_period(asset).due_on == earlier


def test_a_late_tool_can_change_hands_only_with_the_existing_deadline(custody):  # noqa: F811
    ctx = custody
    asset, _ = checkout(ctx)
    period = open_period(asset)
    period.due_on = timezone.localdate() - timedelta(days=1)
    period.save()
    path, receipt = offer_to_receiver(ctx, asset, ctx.worker)
    receipt["expected_return_on"] = str(timezone.localdate())
    assert ctx.receiver.post(path, receipt, content_type=JSON).status_code == 409
    receipt["expected_return_on"] = str(period.due_on)
    assert ctx.receiver.post(path, receipt, content_type=JSON).status_code == 200
    assert open_period(asset).due_on == period.due_on
    assert ctx.receiver.get(f"{ctx.base}/tools/{asset.pk}").json()["overdue"] is True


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
