from types import SimpleNamespace
from uuid import uuid4

import pytest
from django.utils import timezone

from equipment.models import CustodyHandoff, CustodyPeriod, ToolRequest, WarehouseRoleGrant
from tests.conftest import login_client
from tests.factories import member_in
from tests.http_contract import assert_response


@pytest.fixture
def custody(world, password_hash, api_client):
    manager = member_in(world.company, password_hash, "manager")
    receiver = member_in(world.company, password_hash)
    return SimpleNamespace(
        world=world,
        worker=api_client,
        manager=login_client(manager.user),
        receiver=login_client(receiver.user),
        receiver_member=receiver.member,
        manager_member=manager.member,
        base=f"/api/companies/{world.company.pk}",
    )


def request_and_approve(ctx, asset=None):
    asset = asset or ctx.world.assets[0]
    response = ctx.worker.post(
        f"{ctx.base}/tools/{asset.pk}/requests",
        {"request_key": str(uuid4())},
        content_type="application/json",
    )
    request = assert_response(
        response, "/api/companies/{company_id}/tools/{asset_id}/requests", status=201
    )
    approved = ctx.manager.post(
        f"{ctx.base}/tool-requests/{request['id']}/approve",
        {"expected_revision": 1, "note": "Ready to collect"},
        content_type="application/json",
    )
    assert_response(approved, "/api/companies/{company_id}/tool-requests/{request_id}/{action}")
    return request, CustodyHandoff.objects.get(tool_request_id=request["id"])


def accept(ctx, handoff, client=None):
    data = {"expected_revision": handoff.revision, "note": "Received physically"}
    if handoff.destination_membership_id:
        data["expected_return_on"] = str(timezone.localdate())
    response = (client or ctx.worker).post(
        f"{ctx.base}/handoffs/{handoff.pk}/accept",
        data,
        content_type="application/json",
    )
    return assert_response(response, "/api/companies/{company_id}/handoffs/{handoff_id}/{action}")


def test_approval_hands_the_tool_over_and_is_replay_safe(custody):
    ctx = custody
    request, handoff = request_and_approve(ctx)
    asset = ctx.world.assets[0]
    # The tool is already in the warehouse, so approving it is the handover.
    assert handoff.status == "accepted" and handoff.resolved_by == ctx.manager_member
    assert (
        CustodyPeriod.objects.get(asset=asset, ends_at__isnull=True).holder_membership
        == ctx.world.member
    )
    assert ToolRequest.objects.get(pk=request["id"]).status == "fulfilled"
    retry = ctx.manager.post(
        f"{ctx.base}/tool-requests/{request['id']}/approve",
        {"expected_revision": 1},
        content_type="application/json",
    )
    assert retry.status_code == 200 and retry.json()["status"] == "fulfilled"
    assert CustodyPeriod.objects.filter(asset=asset).count() == 2
    assert CustodyHandoff.objects.filter(asset=asset).count() == 1
    assert (
        CustodyPeriod.objects.get(asset=ctx.world.assets[1]).holder_warehouse == ctx.world.warehouse
    )


def test_a_coded_tool_is_requested_by_its_code_then_handed_over(custody):
    ctx = custody
    asset = ctx.world.assets[0]
    asset.tool_model.requires_unit_code = True
    asset.tool_model.save()
    path = f"{ctx.base}/tools/{asset.pk}/requests"

    def ask(**extra):
        return ctx.worker.post(
            path, {"request_key": str(uuid4()), **extra}, content_type="application/json"
        )

    missing = ask()
    assert missing.status_code == 409 and missing.json()["code"] == "unit_code_required"
    wrong = ask(unit_code="ZZZZ")
    assert wrong.status_code == 409 and wrong.json()["code"] == "unit_code_mismatch"
    request = ask(unit_code=asset.unit_code.lower())
    assert request.status_code == 201, request.content
    # The warehouse only approves; the worker already named the unit.
    approved = ctx.manager.post(
        f"{ctx.base}/tool-requests/{request.json()['id']}/approve",
        {"expected_revision": 1},
        content_type="application/json",
    )
    assert approved.status_code == 200, approved.content
    assert CustodyPeriod.objects.get(asset=asset, ends_at__isnull=True).holder_membership == (
        ctx.world.member
    )
    handoff = CustodyHandoff.objects.get(tool_request_id=request.json()["id"])
    assert handoff.receipt_verification == "code"


def test_worker_transfer_and_return_update_only_the_correct_authorities(custody):
    ctx = custody
    _, handoff = request_and_approve(ctx)
    accept(ctx, handoff)
    asset = ctx.world.assets[0]
    asset.refresh_from_db()
    payload = {
        "request_key": str(uuid4()),
        "expected_revision": asset.revision,
        "destination_membership_id": str(ctx.receiver_member.pk),
        "note": "Pass this drill",
    }
    response = ctx.worker.post(
        f"{ctx.base}/tools/{asset.pk}/handoffs", payload, content_type="application/json"
    )
    proposed = assert_response(
        response, "/api/companies/{company_id}/tools/{asset_id}/handoffs", status=201
    )
    retry = ctx.worker.post(
        f"{ctx.base}/tools/{asset.pk}/handoffs", payload, content_type="application/json"
    )
    assert retry.status_code == 200
    assert retry.json() == proposed
    transfer = CustodyHandoff.objects.get(pk=proposed["id"])
    accept(ctx, transfer, ctx.receiver)
    asset.refresh_from_db()
    assert asset.responsible_warehouse == ctx.world.warehouse
    returned = ctx.receiver.post(
        f"{ctx.base}/tools/{asset.pk}/handoffs",
        {
            "request_key": str(uuid4()),
            "expected_revision": asset.revision,
            "destination_warehouse_id": str(ctx.world.warehouse.pk),
        },
        content_type="application/json",
    )
    assert returned.status_code == 201
    accept(ctx, CustodyHandoff.objects.get(pk=returned.json()["id"]), ctx.manager)
    assert CustodyPeriod.objects.get(asset=asset, ends_at__isnull=True).due_on is None
    assert (
        CustodyPeriod.objects.get(asset=asset, ends_at__isnull=True).holder_warehouse
        == ctx.world.warehouse
    )
    assert CustodyPeriod.objects.filter(asset=asset).count() == 4


def test_a_handed_over_request_cannot_be_withdrawn(custody):
    ctx = custody
    request, _ = request_and_approve(ctx)
    response = ctx.worker.post(
        f"{ctx.base}/tool-requests/{request['id']}/withdraw",
        {"expected_revision": 2},
        content_type="application/json",
    )
    assert response.status_code == 409
    assert CustodyPeriod.objects.filter(asset=ctx.world.assets[0]).count() == 2


def test_audit_failure_rolls_back_the_handover(custody, monkeypatch):
    ctx = custody
    request = ctx.worker.post(
        f"{ctx.base}/tools/{ctx.world.assets[0].pk}/requests",
        {"request_key": str(uuid4())},
        content_type="application/json",
    ).json()

    def fail_audit(*args, **kwargs):
        raise RuntimeError("Audit enqueue unavailable")

    monkeypatch.setattr("companies.audit.record_audit_event", fail_audit)
    with pytest.raises(RuntimeError, match="Audit enqueue unavailable"):
        ctx.manager.post(
            f"{ctx.base}/tool-requests/{request['id']}/approve",
            {"expected_revision": 1},
            content_type="application/json",
        )
    assert ToolRequest.objects.get(pk=request["id"]).status == "pending"
    assert not CustodyHandoff.objects.exists()
    assert CustodyPeriod.objects.filter(asset=ctx.world.assets[0]).count() == 1


def test_unrelated_worker_cannot_propose_cancel_or_accept(custody):
    ctx = custody
    asset = ctx.world.assets[0]
    asset.refresh_from_db()
    proposed = ctx.manager.post(
        f"{ctx.base}/tools/{asset.pk}/handoffs",
        {
            "request_key": str(uuid4()),
            "expected_revision": asset.revision,
            "destination_membership_id": str(ctx.world.member.pk),
        },
        content_type="application/json",
    )
    assert proposed.status_code == 201, proposed.content
    handoff = CustodyHandoff.objects.get(pk=proposed.json()["id"])
    for action in ["accept", "decline", "cancel"]:
        response = ctx.receiver.post(
            f"{ctx.base}/handoffs/{handoff.pk}/{action}",
            {"expected_revision": 1},
            content_type="application/json",
        )
        assert response.status_code == 403
    assert (
        ctx.receiver.post(
            f"{ctx.base}/tools/{ctx.world.assets[1].pk}/handoffs",
            {
                "expected_revision": 1,
                "request_key": str(uuid4()),
                "destination_membership_id": str(ctx.world.member.pk),
            },
            content_type="application/json",
        ).status_code
        == 403
    )


def test_warehouse_grant_is_scoped_and_revocation_is_live(custody):
    ctx = custody
    request = ctx.worker.post(
        f"{ctx.base}/tools/{ctx.world.assets[0].pk}/requests",
        {"request_key": str(uuid4())},
        content_type="application/json",
    ).json()
    path = f"{ctx.base}/tool-requests/{request['id']}/approve"
    body = {"expected_revision": 1}
    assert ctx.receiver.post(path, body, content_type="application/json").status_code == 403
    grant = WarehouseRoleGrant.objects.create(
        company=ctx.world.company,
        warehouse=ctx.world.warehouse,
        membership=ctx.receiver_member,
        granted_by=ctx.manager_member,
    )
    assert ctx.receiver.post(path, body, content_type="application/json").status_code == 200
    grant.revoked_at = timezone.now()
    grant.save()
    assert ctx.receiver.post(path, body, content_type="application/json").status_code == 403
