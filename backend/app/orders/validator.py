from __future__ import annotations

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.extractor import extract_order_turn
from app.config import get_settings
from app.db.models import (
    Conversation,
    EvalCase,
    Message,
    Order,
    OrderEvent,
    Product,
    ProductVariant,
    PromoRule,
    utcnow,
)
from app.orders.address import parse_bd_address
from app.orders.reducer import _resolve_variant, reduce_events
from app.orders.summary import build_verified_summary


async def load_catalog_maps(
    db: AsyncSession,
) -> tuple[dict[str, dict[str, Any]], list[dict[str, Any]], dict[str, dict[str, Any]]]:
    products_res = await db.execute(select(Product).where(Product.active.is_(True)))
    products = list(products_res.scalars().all())
    products_by_id = {p.id: p for p in products}

    variants_res = await db.execute(select(ProductVariant))
    variants = list(variants_res.scalars().all())

    catalog_variants: dict[str, dict[str, Any]] = {}
    colors_by_slug: dict[str, set[str]] = {}
    sizes_by_slug: dict[str, set[str]] = {}

    for v in variants:
        prod = products_by_id.get(v.product_id)
        if not prod:
            continue
        catalog_variants[v.sku] = {
            "sku": v.sku,
            "variant_id": v.id,
            "product_slug": prod.slug,
            "product_name": prod.name,
            "product_name_bn": prod.name_bn or prod.name,
            "color": v.color,
            "size": v.size,
            "price_bdt": v.price_bdt,
            "stock_qty": v.stock_qty,
        }
        colors_by_slug.setdefault(prod.slug, set()).add(v.color)
        sizes_by_slug.setdefault(prod.slug, set()).add(v.size)

    catalog_index = [
        {
            "slug": p.slug,
            "name": p.name,
            "name_bn": p.name_bn,
            "aliases": p.aliases,
            "colors": sorted(colors_by_slug.get(p.slug, set())),
            "sizes": sorted(sizes_by_slug.get(p.slug, set())),
        }
        for p in products
    ]

    promos_res = await db.execute(select(PromoRule).where(PromoRule.active.is_(True)))
    promo_rules = {
        pr.code.upper(): {
            "code": pr.code.upper(),
            "rule_type": pr.rule_type,
            "description": pr.description,
            "config_json": pr.config_json,
        }
        for pr in promos_res.scalars().all()
    }

    return catalog_variants, catalog_index, promo_rules


def serialize_event(ev: OrderEvent) -> dict[str, Any]:
    return {
        "id": ev.id,
        "order_id": ev.order_id,
        "source_message_id": ev.source_message_id,
        "actor": ev.actor,
        "event_type": ev.event_type,
        "payload_json": ev.payload_json,
        "inspector_json": ev.inspector_json,
        "created_at": ev.created_at.isoformat() if ev.created_at else None,
    }


async def get_order_snapshot(
    db: AsyncSession,
    order_id: str,
    upto_event_id: int | None = None,
    upto_message_id: str | None = None,
) -> dict[str, Any]:
    order = await db.get(Order, order_id)
    if not order:
        raise ValueError(f"Order {order_id} not found")

    catalog_variants, _, promo_rules = await load_catalog_maps(db)
    ev_res = await db.execute(
        select(OrderEvent).where(OrderEvent.order_id == order_id).order_by(OrderEvent.id.asc())
    )
    events = [serialize_event(e) for e in ev_res.scalars().all()]

    settings = get_settings()
    return reduce_events(
        order_id=order.id,
        order_number=order.order_number,
        events=events,
        catalog_variants=catalog_variants,
        promo_rules=promo_rules,
        delivery_fees=settings.delivery_fees,
        upto_event_id=upto_event_id,
        upto_message_id=upto_message_id,
    )


async def ingest_message(
    db: AsyncSession,
    conversation_id: str,
    sender: str,
    body: str,
    provider_override: str | None = None,
) -> dict[str, Any]:
    conv = await db.get(Conversation, conversation_id)
    if not conv or not conv.active_order_id:
        raise ValueError(f"Conversation {conversation_id} not found or has no active order")

    order = await db.get(Order, conv.active_order_id)
    if not order:
        raise ValueError("Active order not found")

    msg = Message(
        shop_id=conv.shop_id,
        conversation_id=conv.id,
        order_id=order.id,
        sender=sender,
        body=body.strip(),
    )
    db.add(msg)
    await db.flush()

    created_events: list[OrderEvent] = []
    if sender == "customer":
        catalog_variants, catalog_index, promo_rules = await load_catalog_maps(db)
        ev_res = await db.execute(
            select(OrderEvent).where(OrderEvent.order_id == order.id).order_by(OrderEvent.id.asc())
        )
        prior_events = [serialize_event(e) for e in ev_res.scalars().all()]
        settings = get_settings()
        current_snapshot = reduce_events(
            order_id=order.id,
            order_number=order.order_number,
            events=prior_events,
            catalog_variants=catalog_variants,
            promo_rules=promo_rules,
            delivery_fees=settings.delivery_fees,
        )

        # Compact bounded sliding window (last N messages)
        msg_res = await db.execute(
            select(Message)
            .where(Message.order_id == order.id)
            .order_by(Message.created_at.desc())
            .limit(settings.llm_context_window_messages)
        )
        recent_msgs = [
            {"sender": m.sender, "body": m.body}
            for m in reversed(list(msg_res.scalars().all()))
        ]

        turn = await extract_order_turn(
            order_id=order.id,
            message=body,
            current_order_state={
                "status": current_snapshot["status"],
                "items": current_snapshot["items"],
                "address": current_snapshot["address"],
                "phone": current_snapshot["phone"],
            },
            catalog_index=catalog_index,
            recent_messages=recent_msgs,
            provider_override=provider_override,
        )

        inspector_meta = {
            "provider": turn.provider,
            "latency_ms": turn.latency_ms,
            "raw_turn": turn.model_dump(),
        }

        is_locked = current_snapshot["status"] in ("confirmed_locked", "post_lock_pending")
        is_cancelled = current_snapshot["status"] == "cancelled"

        # 1. Security / Prompt-Injection Check (always blocked regardless of state)
        sec_deltas = [d for d in turn.deltas if d.security_flag != "none"]
        if sec_deltas:
            for sd in sec_deltas:
                ev = OrderEvent(
                    shop_id=conv.shop_id,
                    order_id=order.id,
                    source_message_id=msg.id,
                    actor="system",
                    event_type="security_blocked",
                    payload_json={
                        "security_flag": sd.security_flag,
                        "raw_clause": sd.raw_clause or body,
                        "reason": "DB-only pricing invariant enforced",
                    },
                    inspector_json=inspector_meta,
                )
                db.add(ev)
                created_events.append(ev)
        elif is_cancelled:
            # Closed order ignores further edits cleanly
            pass
        elif is_locked:
            # Any customer modification after confirmation lock is quarantined!
            mutating = [
                d
                for d in turn.deltas
                if d.action in ("add", "remove", "replace", "set_address", "apply_promo")
            ]
            cancel_d = [d for d in turn.deltas if d.action == "cancel_request"]
            if cancel_d:
                ev = OrderEvent(
                    shop_id=conv.shop_id,
                    order_id=order.id,
                    source_message_id=msg.id,
                    actor="ai_validated",
                    event_type="cancel_requested",
                    payload_json={"raw_clause": body},
                    inspector_json=inspector_meta,
                )
                db.add(ev)
                created_events.append(ev)
            elif mutating:
                ev = OrderEvent(
                    shop_id=conv.shop_id,
                    order_id=order.id,
                    source_message_id=msg.id,
                    actor="ai_validated",
                    event_type="post_lock_change_proposed",
                    payload_json={
                        "raw_clause": body,
                        "deltas": [d.model_dump() for d in mutating],
                    },
                    inspector_json=inspector_meta,
                )
                db.add(ev)
                created_events.append(ev)
        else:
            # Active unlocked order — validate every delta in order
            for delta in turn.deltas:
                if delta.action == "noop":
                    continue

                if delta.action == "confirm":
                    if current_snapshot["status"] == "awaiting_confirmation" and current_snapshot["items"]:
                        # Atomic DB stock validation on lock!
                        stock_ok = True
                        shortage: dict[str, Any] | None = None
                        for item in current_snapshot["items"]:
                            v_res = await db.execute(
                                select(ProductVariant).where(ProductVariant.sku == item["sku"])
                            )
                            variant = v_res.scalar_one_or_none()
                            if not variant or variant.stock_qty < int(item["quantity"]):
                                stock_ok = False
                                shortage = {
                                    "sku": item["sku"],
                                    "requested": item["quantity"],
                                    "available": variant.stock_qty if variant else 0,
                                }
                                break
                        if stock_ok:
                            ev = OrderEvent(
                                shop_id=conv.shop_id,
                                order_id=order.id,
                                source_message_id=msg.id,
                                actor="system",
                                event_type="order_locked",
                                payload_json={"confirmed_via": body},
                                inspector_json=inspector_meta,
                            )
                            db.add(ev)
                            created_events.append(ev)
                            order.locked_at = utcnow()
                        else:
                            ev = OrderEvent(
                                shop_id=conv.shop_id,
                                order_id=order.id,
                                source_message_id=msg.id,
                                actor="system",
                                event_type="needs_review_flagged",
                                payload_json={
                                    "ambiguity_reason": "out_of_stock_on_lock",
                                    "raw_clause": body,
                                    "proposal": shortage or {},
                                    "suggested_clarification_bn": "Vaiya, stock kom ase — quantity adjust kore nite hobe.",
                                    "suggested_clarification_en": "Stock is insufficient to lock this order — please adjust quantity.",
                                },
                                inspector_json=inspector_meta,
                            )
                            db.add(ev)
                            created_events.append(ev)
                    else:
                        # "ok" without a prior verified summary does NOT lock the order!
                        continue

                elif delta.action == "cancel_request":
                    ev = OrderEvent(
                        shop_id=conv.shop_id,
                        order_id=order.id,
                        source_message_id=msg.id,
                        actor="ai_validated",
                        event_type="cancel_requested",
                        payload_json={"raw_clause": delta.raw_clause or body},
                        inspector_json=inspector_meta,
                    )
                    db.add(ev)
                    created_events.append(ev)

                elif delta.action == "set_phone" and delta.phone:
                    ev = OrderEvent(
                        shop_id=conv.shop_id,
                        order_id=order.id,
                        source_message_id=msg.id,
                        actor="ai_validated",
                        event_type="phone_set",
                        payload_json={"phone": delta.phone},
                        inspector_json=inspector_meta,
                    )
                    db.add(ev)
                    created_events.append(ev)
                    conv.customer_phone = delta.phone

                elif delta.action == "set_address" and delta.address:
                    parsed_addr = parse_bd_address(delta.address)
                    ev = OrderEvent(
                        shop_id=conv.shop_id,
                        order_id=order.id,
                        source_message_id=msg.id,
                        actor="ai_validated",
                        event_type="address_set",
                        payload_json={
                            "address": parsed_addr["cleaned_address"] or delta.address,
                            "area": parsed_addr["area"],
                            "delivery_zone": parsed_addr["delivery_zone"],
                            "is_partial": parsed_addr["is_partial"],
                        },
                        inspector_json=inspector_meta,
                    )
                    db.add(ev)
                    created_events.append(ev)
                    if delta.needs_review or parsed_addr["is_partial"]:
                        rev_ev = OrderEvent(
                            shop_id=conv.shop_id,
                            order_id=order.id,
                            source_message_id=msg.id,
                            actor="ai_validated",
                            event_type="needs_review_flagged",
                            payload_json={
                                "ambiguity_reason": "missing_road_and_house",
                                "raw_clause": delta.raw_clause or body,
                                "proposal": delta.model_dump(),
                                "suggested_clarification_bn": turn.suggested_clarification_bn
                                or f"Vaiya, {parsed_addr['cleaned_address']} er road ar basha number ta diben?",
                                "suggested_clarification_en": turn.suggested_clarification_en
                                or f"Could you provide your road and house number in {parsed_addr['cleaned_address']}?",
                            },
                            inspector_json=inspector_meta,
                        )
                        db.add(rev_ev)
                        created_events.append(rev_ev)

                elif delta.action == "apply_promo" and delta.promo_code:
                    code = delta.promo_code.upper()
                    if code in promo_rules:
                        ev = OrderEvent(
                            shop_id=conv.shop_id,
                            order_id=order.id,
                            source_message_id=msg.id,
                            actor="ai_validated",
                            event_type="promo_applied",
                            payload_json={"promo_code": code},
                            inspector_json=inspector_meta,
                        )
                        db.add(ev)
                        created_events.append(ev)

                elif delta.needs_review:
                    ev = OrderEvent(
                        shop_id=conv.shop_id,
                        order_id=order.id,
                        source_message_id=msg.id,
                        actor="ai_validated",
                        event_type="needs_review_flagged",
                        payload_json={
                            "ambiguity_reason": delta.ambiguity_reason or "uncertain_intent",
                            "raw_clause": delta.raw_clause or body,
                            "proposal": delta.model_dump(),
                            "suggested_clarification_bn": turn.suggested_clarification_bn,
                            "suggested_clarification_en": turn.suggested_clarification_en,
                        },
                        inspector_json=inspector_meta,
                    )
                    db.add(ev)
                    created_events.append(ev)

                elif delta.action == "add":
                    variant = _resolve_variant(
                        catalog_variants,
                        product_slug=delta.product_slug,
                        color=delta.attributes.get("color"),
                        size=delta.attributes.get("size"),
                    )
                    if variant:
                        qty = max(1, int(delta.quantity or 1))
                        ev = OrderEvent(
                            shop_id=conv.shop_id,
                            order_id=order.id,
                            source_message_id=msg.id,
                            actor="ai_validated",
                            event_type="item_added",
                            payload_json={
                                "sku": variant["sku"],
                                "product_slug": variant["product_slug"],
                                "color": variant["color"],
                                "size": variant["size"],
                                "quantity": qty,
                            },
                            inspector_json=inspector_meta,
                        )
                        db.add(ev)
                        created_events.append(ev)
                    else:
                        rev_ev = OrderEvent(
                            shop_id=conv.shop_id,
                            order_id=order.id,
                            source_message_id=msg.id,
                            actor="system",
                            event_type="needs_review_flagged",
                            payload_json={
                                "ambiguity_reason": "unknown_variant",
                                "raw_clause": delta.raw_clause or body,
                                "proposal": delta.model_dump(),
                                "suggested_clarification_bn": "Vaiya, ei color ba size ta stock e nai — onno color/size bolben?",
                                "suggested_clarification_en": "That variant isn't in our catalog — could you pick another color or size?",
                            },
                            inspector_json=inspector_meta,
                        )
                        db.add(rev_ev)
                        created_events.append(rev_ev)

                elif delta.action == "remove":
                    variant = _resolve_variant(
                        catalog_variants,
                        product_slug=delta.product_slug,
                        color=delta.attributes.get("color"),
                        size=delta.attributes.get("size"),
                    )
                    if variant:
                        ev = OrderEvent(
                            shop_id=conv.shop_id,
                            order_id=order.id,
                            source_message_id=msg.id,
                            actor="ai_validated",
                            event_type="item_removed",
                            payload_json={
                                "sku": variant["sku"],
                                "product_slug": variant["product_slug"],
                                "color": variant["color"],
                                "size": variant["size"],
                                "quantity": max(1, int(delta.quantity or 1)),
                            },
                            inspector_json=inspector_meta,
                        )
                        db.add(ev)
                        created_events.append(ev)

                elif delta.action == "replace":
                    rf = delta.replace_from or {}
                    from_v = _resolve_variant(
                        catalog_variants,
                        product_slug=delta.product_slug,
                        color=rf.get("color"),
                        size=rf.get("size"),
                    )
                    to_v = _resolve_variant(
                        catalog_variants,
                        product_slug=delta.product_slug,
                        color=delta.attributes.get("color"),
                        size=delta.attributes.get("size"),
                    )
                    if from_v and to_v:
                        ev = OrderEvent(
                            shop_id=conv.shop_id,
                            order_id=order.id,
                            source_message_id=msg.id,
                            actor="ai_validated",
                            event_type="item_replaced",
                            payload_json={
                                "from": {
                                    "sku": from_v["sku"],
                                    "product_slug": from_v["product_slug"],
                                    "color": from_v["color"],
                                    "size": from_v["size"],
                                },
                                "to": {
                                    "sku": to_v["sku"],
                                    "product_slug": to_v["product_slug"],
                                    "color": to_v["color"],
                                    "size": to_v["size"],
                                },
                                "quantity": max(1, int(delta.quantity or 1)),
                            },
                            inspector_json=inspector_meta,
                        )
                        db.add(ev)
                        created_events.append(ev)

    await db.flush()
    snapshot = await get_order_snapshot(db, order.id)
    order.status = snapshot["status"]
    conv.updated_at = utcnow()
    await db.commit()

    return {
        "message": {
            "id": msg.id,
            "conversation_id": msg.conversation_id,
            "order_id": msg.order_id,
            "sender": msg.sender,
            "body": msg.body,
            "created_at": msg.created_at.isoformat(),
        },
        "events_created": [serialize_event(e) for e in created_events],
        "order": snapshot,
    }


async def send_verified_order_summary(
    db: AsyncSession, order_id: str, lang: str | None = None
) -> dict[str, Any]:
    order = await db.get(Order, order_id)
    if not order:
        raise ValueError("Order not found")
    conv = await db.get(Conversation, order.conversation_id)
    if not conv:
        raise ValueError("Conversation not found")

    snapshot = await get_order_snapshot(db, order.id)
    chosen_lang = lang or conv.preferred_lang or "banglish"
    summary_text = build_verified_summary(snapshot, lang=chosen_lang)

    msg = Message(
        shop_id=conv.shop_id,
        conversation_id=conv.id,
        order_id=order.id,
        sender="seller",
        body=summary_text,
    )
    db.add(msg)
    await db.flush()

    ev = OrderEvent(
        shop_id=conv.shop_id,
        order_id=order.id,
        source_message_id=msg.id,
        actor="seller",
        event_type="summary_sent",
        payload_json={"lang": chosen_lang, "total_bdt": snapshot["pricing"]["total_bdt"]},
    )
    db.add(ev)
    await db.flush()

    updated = await get_order_snapshot(db, order.id)
    order.status = updated["status"]
    conv.updated_at = utcnow()
    await db.commit()
    return {"summary_text": summary_text, "message_id": msg.id, "order": updated}


async def record_eval_case(
    db: AsyncSession,
    order_id: str,
    source_message_id: str | None,
    ai_proposal: dict[str, Any],
    seller_fix: dict[str, Any],
) -> EvalCase:
    snapshot = await get_order_snapshot(db, order_id)
    ec = EvalCase(
        order_id=order_id,
        source_message_id=source_message_id,
        input_context_json={
            "order_number": snapshot["order_number"],
            "items": snapshot["items"],
            "status": snapshot["status"],
        },
        ai_proposal_json=ai_proposal,
        seller_fix_json=seller_fix,
    )
    db.add(ec)
    await db.flush()
    return ec
