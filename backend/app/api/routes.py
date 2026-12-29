from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.extractor import get_active_ai_config, set_active_ai_config
from app.config import get_settings
from app.db.models import (
    Conversation,
    EvalCase,
    Message,
    Order,
    OrderEvent,
    Product,
    PromoRule,
    utcnow,
)
from app.db.session import get_db
from app.orders.adapter import SimulatedChannelAdapter
from app.orders.validator import (
    get_order_snapshot,
    ingest_message,
    load_catalog_maps,
    record_eval_case,
    send_verified_order_summary,
    serialize_event,
)

router = APIRouter(prefix="/api/v1")
adapter = SimulatedChannelAdapter()


class CreateConversationReq(BaseModel):
    customer_name: str = Field(min_length=1, max_length=160)
    preferred_lang: Literal["bn", "en", "banglish"] = "banglish"


class SendMessageReq(BaseModel):
    sender: Literal["customer", "seller"] = "customer"
    body: str = Field(min_length=1, max_length=2000)


class UpdateLanguageReq(BaseModel):
    preferred_lang: Literal["bn", "en", "banglish"]


class ResolveReviewReq(BaseModel):
    resolution: Literal["add", "replace", "set_address", "dismiss"]
    data: dict[str, Any] = Field(default_factory=dict)


class ManualEditReq(BaseModel):
    op: Literal["set_quantity", "add_item", "set_address", "set_delivery_zone", "set_phone", "set_promo", "seller_discount"]
    sku: str | None = None
    product_slug: str | None = None
    color: str | None = None
    size: str | None = None
    quantity: int | None = None
    address: str | None = None
    delivery_zone: Literal["dhaka_inside", "sub_dhaka", "dhaka_outside"] | None = None
    phone: str | None = None
    promo_code: str | None = None
    discount_bdt: int | None = None


class SendSummaryReq(BaseModel):
    lang: Literal["bn", "en", "banglish"] | None = None


class PostLockDecisionReq(BaseModel):
    decision: Literal["approve", "reject"]


class CancelDecisionReq(BaseModel):
    decision: Literal["confirm", "reject"]


class UpdateAiConfigReq(BaseModel):
    provider: Literal["mock", "gemini", "openai", "anthropic", "ollama"]
    model: str | None = None


@router.get("/catalog/products")
async def list_catalog(db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    products_res = await db.execute(select(Product).where(Product.active.is_(True)))
    products = list(products_res.scalars().all())
    promos_res = await db.execute(select(PromoRule).where(PromoRule.active.is_(True)))
    promos = list(promos_res.scalars().all())
    settings = get_settings()

    return {
        "products": [
            {
                "id": p.id,
                "slug": p.slug,
                "name": p.name,
                "name_bn": p.name_bn,
                "aliases": p.aliases,
                "variants": [
                    {
                        "id": v.id,
                        "sku": v.sku,
                        "color": v.color,
                        "size": v.size,
                        "price_bdt": v.price_bdt,
                        "stock_qty": v.stock_qty,
                    }
                    for v in p.variants
                ],
            }
            for p in products
        ],
        "promos": [
            {
                "code": pr.code,
                "rule_type": pr.rule_type,
                "description": pr.description,
                "config_json": pr.config_json,
            }
            for pr in promos
        ],
        "delivery_fees": settings.delivery_fees,
    }


@router.get("/conversations")
async def list_conversations(
    status: str | None = Query(default=None),
    q: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    res = await db.execute(select(Conversation).order_by(Conversation.updated_at.desc()))
    convs = list(res.scalars().all())

    results: list[dict[str, Any]] = []
    for c in convs:
        if not c.active_order_id:
            continue
        snap = await get_order_snapshot(db, c.active_order_id)
        last_msg_res = await db.execute(
            select(Message)
            .where(Message.conversation_id == c.id)
            .order_by(Message.created_at.desc())
            .limit(1)
        )
        last_msg = last_msg_res.scalar_one_or_none()

        orders_count = (
            await db.execute(select(func.count(Order.id)).where(Order.conversation_id == c.id))
        ).scalar_one()

        if status and status != "all" and snap["status"] != status:
            continue
        if q:
            needle = q.lower()
            haystack = " ".join(
                [
                    c.customer_name,
                    c.customer_phone or "",
                    snap["order_number"],
                    snap.get("address") or "",
                    last_msg.body if last_msg else "",
                ]
            ).lower()
            if needle not in haystack:
                continue

        results.append(
            {
                "id": c.id,
                "customer_name": c.customer_name,
                "customer_phone": c.customer_phone or snap.get("phone"),
                "preferred_lang": c.preferred_lang,
                "active_order_id": c.active_order_id,
                "order_number": snap["order_number"],
                "orders_count": orders_count,
                "status": snap["status"],
                "total_bdt": snap["pricing"]["total_bdt"],
                "items_count": sum(i["quantity"] for i in snap["items"]),
                "pending_reviews_count": len(snap["pending_reviews"]),
                "security_blocks_count": len(snap["security_events"]),
                "post_lock_count": len(snap["post_lock_changes"]),
                "address": snap.get("address"),
                "last_message": last_msg.body if last_msg else "",
                "updated_at": c.updated_at.isoformat(),
            }
        )

    return {"conversations": results}


@router.post("/conversations", status_code=201)
async def create_conversation(
    req: CreateConversationReq, db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    count = (await db.execute(select(func.count(Order.id)))).scalar_one()
    order_num = f"OT-{1046 + count}"

    conv = Conversation(customer_name=req.customer_name.strip(), preferred_lang=req.preferred_lang)
    db.add(conv)
    await db.flush()

    order = Order(conversation_id=conv.id, order_number=order_num)
    db.add(order)
    await db.flush()
    conv.active_order_id = order.id
    await db.commit()

    return {
        "id": conv.id,
        "customer_name": conv.customer_name,
        "preferred_lang": conv.preferred_lang,
        "active_order_id": order.id,
        "order_number": order.order_number,
    }


@router.post("/conversations/{conversation_id}/new-order", status_code=201)
async def start_new_order_in_conversation(
    conversation_id: str, db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    conv = await db.get(Conversation, conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    count = (await db.execute(select(func.count(Order.id)))).scalar_one()
    order_num = f"OT-{1046 + count}"

    order = Order(conversation_id=conv.id, order_number=order_num)
    db.add(order)
    await db.flush()
    conv.active_order_id = order.id
    conv.updated_at = utcnow()
    await db.commit()

    snap = await get_order_snapshot(db, order.id)
    return {"order": snap}


@router.patch("/conversations/{conversation_id}/language")
async def update_conversation_language(
    conversation_id: str, req: UpdateLanguageReq, db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    conv = await db.get(Conversation, conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    conv.preferred_lang = req.preferred_lang
    conv.updated_at = utcnow()
    await db.commit()
    return {"id": conv.id, "preferred_lang": conv.preferred_lang}


@router.get("/conversations/{conversation_id}/messages")
async def get_conversation_messages(
    conversation_id: str, db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    conv = await db.get(Conversation, conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    orders_res = await db.execute(
        select(Order).where(Order.conversation_id == conv.id).order_by(Order.created_at.asc())
    )
    orders = list(orders_res.scalars().all())
    order_numbers = {o.id: o.order_number for o in orders}

    msg_res = await db.execute(
        select(Message)
        .where(Message.conversation_id == conv.id)
        .order_by(Message.created_at.asc())
    )
    messages = list(msg_res.scalars().all())

    ev_res = await db.execute(
        select(OrderEvent)
        .where(OrderEvent.order_id.in_([o.id for o in orders]))
        .order_by(OrderEvent.id.asc())
    )
    events_by_msg: dict[str, list[dict[str, Any]]] = {}
    for ev in ev_res.scalars().all():
        if ev.source_message_id:
            events_by_msg.setdefault(ev.source_message_id, []).append(serialize_event(ev))

    return {
        "conversation": {
            "id": conv.id,
            "customer_name": conv.customer_name,
            "customer_phone": conv.customer_phone,
            "preferred_lang": conv.preferred_lang,
            "active_order_id": conv.active_order_id,
            "orders": [
                {"id": o.id, "order_number": o.order_number, "status": o.status} for o in orders
            ],
        },
        "messages": [
            {
                "id": m.id,
                "index": idx + 1,
                "order_id": m.order_id,
                "order_number": order_numbers.get(m.order_id, ""),
                "sender": m.sender,
                "body": m.body,
                "created_at": m.created_at.isoformat(),
                "events": events_by_msg.get(m.id, []),
            }
            for idx, m in enumerate(messages)
        ],
    }


@router.post("/conversations/{conversation_id}/messages")
async def post_conversation_message(
    conversation_id: str, req: SendMessageReq, db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    incoming = adapter.normalize(conversation_id, req.sender, req.body)
    try:
        return await ingest_message(db, incoming.conversation_id, incoming.sender, incoming.body)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/orders/{order_id}")
async def get_order(order_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    try:
        return await get_order_snapshot(db, order_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/orders/{order_id}/replay")
async def replay_order(
    order_id: str,
    upto_event_id: int | None = Query(default=None),
    upto_message_id: str | None = Query(default=None),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    try:
        return await get_order_snapshot(
            db, order_id, upto_event_id=upto_event_id, upto_message_id=upto_message_id
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/orders/{order_id}/review/{event_id}/resolve")
async def resolve_needs_review(
    order_id: str,
    event_id: int,
    req: ResolveReviewReq,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    review_ev = await db.get(OrderEvent, event_id)
    if not review_ev or review_ev.order_id != order_id:
        raise HTTPException(status_code=404, detail="Review event not found")

    ev = OrderEvent(
        shop_id=order.shop_id,
        order_id=order.id,
        source_message_id=review_ev.source_message_id,
        actor="seller",
        event_type="needs_review_resolved",
        payload_json={
            "review_event_id": event_id,
            "resolution": req.resolution,
            "data": req.data,
        },
    )
    db.add(ev)
    eval_case = await record_eval_case(
        db,
        order_id=order.id,
        source_message_id=review_ev.source_message_id,
        ai_proposal=review_ev.payload_json,
        seller_fix={"resolution": req.resolution, "data": req.data},
    )
    await db.flush()
    snap = await get_order_snapshot(db, order.id)
    order.status = snap["status"]
    await db.commit()
    eval_count = (await db.execute(select(func.count(EvalCase.id)))).scalar_one()
    return {"order": snap, "eval_case_id": eval_case.id, "eval_case_number": eval_count}


@router.post("/orders/{order_id}/manual-edit")
async def manual_edit_order(
    order_id: str, req: ManualEditReq, db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    if req.op == "seller_discount":
        ev = OrderEvent(
            shop_id=order.shop_id,
            order_id=order.id,
            actor="seller",
            event_type="seller_discount",
            payload_json={"discount_bdt": max(0, int(req.discount_bdt or 0))},
        )
    else:
        payload = req.model_dump(exclude_none=True)
        if req.op == "add_item":
            catalog_variants, _, _ = await load_catalog_maps(db)
            if req.sku and req.sku not in catalog_variants:
                raise HTTPException(status_code=400, detail="Unknown SKU")
        ev = OrderEvent(
            shop_id=order.shop_id,
            order_id=order.id,
            actor="seller",
            event_type="manual_edit",
            payload_json=payload,
        )

    db.add(ev)
    eval_case = await record_eval_case(
        db,
        order_id=order.id,
        source_message_id=None,
        ai_proposal={"source": "manual_seller_override"},
        seller_fix=req.model_dump(exclude_none=True),
    )
    await db.flush()
    snap = await get_order_snapshot(db, order.id)
    order.status = snap["status"]
    await db.commit()
    eval_count = (await db.execute(select(func.count(EvalCase.id)))).scalar_one()
    return {"order": snap, "eval_case_id": eval_case.id, "eval_case_number": eval_count}


@router.post("/orders/{order_id}/undo")
async def undo_last_order_event(order_id: str, db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    snap = await get_order_snapshot(db, order.id)
    target_id = snap.get("last_reversible_event_id")
    if not target_id:
        raise HTTPException(status_code=400, detail="No reversible event to undo")

    ev = OrderEvent(
        shop_id=order.shop_id,
        order_id=order.id,
        actor="seller",
        event_type="undo_event",
        payload_json={"target_event_id": target_id},
    )
    db.add(ev)
    await db.flush()
    updated = await get_order_snapshot(db, order.id)
    order.status = updated["status"]
    await db.commit()
    return {"undone_event_id": target_id, "order": updated}


@router.post("/orders/{order_id}/send-summary")
async def post_send_summary(
    order_id: str, req: SendSummaryReq | None = None, db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    try:
        return await send_verified_order_summary(db, order_id, lang=req.lang if req else None)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.post("/orders/{order_id}/post-lock/{event_id}")
async def decide_post_lock_change(
    order_id: str,
    event_id: int,
    req: PostLockDecisionReq,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    ev_type = (
        "post_lock_change_approved" if req.decision == "approve" else "post_lock_change_rejected"
    )
    ev = OrderEvent(
        shop_id=order.shop_id,
        order_id=order.id,
        actor="seller",
        event_type=ev_type,
        payload_json={"proposal_event_id": event_id},
    )
    db.add(ev)
    await db.flush()
    snap = await get_order_snapshot(db, order.id)
    order.status = snap["status"]
    await db.commit()
    return {"order": snap}


@router.post("/orders/{order_id}/cancel")
async def decide_cancellation(
    order_id: str, req: CancelDecisionReq, db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    order = await db.get(Order, order_id)
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    ev_type = "order_cancelled" if req.decision == "confirm" else "cancel_rejected"
    ev = OrderEvent(
        shop_id=order.shop_id,
        order_id=order.id,
        actor="seller",
        event_type=ev_type,
        payload_json={"decision": req.decision},
    )
    db.add(ev)
    await db.flush()
    snap = await get_order_snapshot(db, order.id)
    order.status = snap["status"]
    await db.commit()
    return {"order": snap}


@router.get("/ai/config")
async def get_ai_config() -> dict[str, Any]:
    return get_active_ai_config()


@router.patch("/ai/config")
async def patch_ai_config(req: UpdateAiConfigReq) -> dict[str, Any]:
    try:
        return set_active_ai_config(req.provider, req.model)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/analytics/overview")
async def analytics_overview(db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    total_orders = (await db.execute(select(func.count(Order.id)))).scalar_one()
    locked_orders = (
        await db.execute(select(func.count(Order.id)).where(Order.status == "confirmed_locked"))
    ).scalar_one()
    eval_cases_count = (await db.execute(select(func.count(EvalCase.id)))).scalar_one()
    security_blocks = (
        await db.execute(
            select(func.count(OrderEvent.id)).where(OrderEvent.event_type == "security_blocked")
        )
    ).scalar_one()
    total_events = (await db.execute(select(func.count(OrderEvent.id)))).scalar_one()
    ai_cfg = get_active_ai_config()

    return {
        "ai_provider": ai_cfg["provider"],
        "ai_model": ai_cfg["model"],
        "total_orders": total_orders,
        "locked_orders": locked_orders,
        "total_events": total_events,
        "eval_cases_captured": eval_cases_count,
        "security_blocks": security_blocks,
    }
