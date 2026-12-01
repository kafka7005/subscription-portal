"""Read the recorded outcome of one history entry owned by the signed-in customer."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Request, Response
from sqlalchemy import select

from api.depends import get_request_actor, get_session, verify_identity_token
from database.models import Payment, SubscriptionEvent, User

router = APIRouter()
EVENT_KINDS = {"created": "purchase", "renewed": "renewal", "addons": "addons"}


def event_result(event):
    return {"kind": EVENT_KINDS[event.event_type],
            "expiry": event.expiry_time if event.event_type in ("created", "renewed") else None}


async def recorded_result(session, owner, payment):
    if payment.status != "success":
        return None
    meta = payment.metadata_ if isinstance(payment.metadata_, dict) else {}
    # A provider-generated, single-order key ID can link an invoice to its creation event.
    # Renewal targets and target dates in the checkout snapshot alone prove only intent.
    operation = meta.get("payment_checkout_operation")
    client = operation.get("client_id") if isinstance(operation, dict) else None
    if isinstance(client, str) and client:
        events = (await session.scalars(select(SubscriptionEvent).where(
            SubscriptionEvent.user_id == owner, SubscriptionEvent.client_id == client,
            SubscriptionEvent.event_type == "created", SubscriptionEvent.source.is_distinct_from("backfill")
        ).limit(2))).all()
        if len(events) == 1:
            return event_result(events[0])
    applied = meta.get("kassa2328_checkout_result")
    checkout = meta.get("kassa2328_checkout")
    if payment.payment_system == "2328" and isinstance(applied, dict) and isinstance(checkout, dict):
        if applied.get("status") == "review":
            return {"kind": "review"}
        if applied.get("status") == "applied":
            kind = {"waiting_for_renewal_payment": "renewal", "waiting_for_payment": "purchase",
                    "waiting_for_addons_payment": "addons", "waiting_for_gift_payment": "gift"}.get(checkout.get("state"))
            if kind == "addons":
                before = checkout.get("key_snapshot")
                after = checkout.get("data")
                if isinstance(before, dict) and isinstance(after, dict) and before.get("client_id") == applied.get("client_id"):
                    old, new = before.get("current_device_limit"), after.get("target_device_limit")
                    if type(old) is int and type(new) is int and 0 < old < new:
                        return {"kind": kind, "extra_devices": new - old}
            if kind:
                return {"kind": kind}
    if meta.get("payment_flow") == "balance_topup" and not meta.get("payment_checkout_snapshot") and payment.amount > 0:
        return {"kind": "topup"}
    return None


@router.get("/payment-results/{entry}/{record_id}")
async def payment_result(entry: Literal["payment", "event"], request: Request, response: Response,
                         record_id: int = Path(ge=1, le=9223372036854775807),
                         identity=Depends(verify_identity_token), session=Depends(get_session)):
    response.headers["Cache-Control"] = "private, no-store"
    actor = get_request_actor(request)
    owner = getattr(actor, "billing_user_id", None)
    if owner is None:
        owner = await session.scalar(select(User.id).where(User.identity_id == identity.id).order_by(User.id).limit(1))
    missing = HTTPException(404, "Операция не найдена")
    if owner is None:
        raise missing
    if entry == "event":
        event = await session.scalar(select(SubscriptionEvent).where(
            SubscriptionEvent.id == record_id, SubscriptionEvent.user_id == owner,
            SubscriptionEvent.event_type.in_(tuple(EVENT_KINDS)), SubscriptionEvent.price_rub > 0,
            SubscriptionEvent.source.is_distinct_from("backfill")))
        if event is None:
            raise missing
        return {"result": event_result(event)}
    payment = await session.scalar(select(Payment).where(Payment.id == record_id, Payment.user_id == owner))
    if payment is None:
        raise missing
    return {"status": payment.status, "result": await recorded_result(session, owner, payment)}
