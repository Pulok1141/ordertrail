from __future__ import annotations

from copy import deepcopy
from typing import Any

from app.orders.address import parse_bd_address
from app.orders.pricing import calculate_order_pricing


def _variant_key(product_slug: str, color: str, size: str) -> str:
    return f"{product_slug.lower()}|{color.lower()}|{size.upper()}"


def _resolve_variant(
    catalog_variants: dict[str, dict[str, Any]],
    sku: str | None = None,
    product_slug: str | None = None,
    color: str | None = None,
    size: str | None = None,
) -> dict[str, Any] | None:
    if sku and sku in catalog_variants:
        return catalog_variants[sku]
    if product_slug:
        # Exact match first
        for v in catalog_variants.values():
            if (
                v["product_slug"] == product_slug
                and (not color or v["color"].lower() == color.lower())
                and (not size or v["size"].upper() == size.upper())
            ):
                return v
        # Fallback to same product + color if size missing
        for v in catalog_variants.values():
            if v["product_slug"] == product_slug and (not color or v["color"].lower() == color.lower()):
                return v
    return None


def _reduce_prefix(
    order_id: str,
    order_number: str,
    events: list[dict[str, Any]],
    catalog_variants: dict[str, dict[str, Any]],
    promo_rules: dict[str, dict[str, Any]],
    delivery_fees: dict[str, int],
) -> dict[str, Any]:
    # Collect undone event IDs present in this prefix (pure, lossless time-travel!)
    undone_ids: set[int] = set()
    for ev in events:
        if ev["event_type"] == "undo_event":
            target_id = ev["payload_json"].get("target_event_id")
            if isinstance(target_id, int):
                undone_ids.add(target_id)

    items_map: dict[str, dict[str, Any]] = {}
    address: str | None = None
    address_area: str | None = None
    address_partial: bool = False
    delivery_zone: str = "dhaka_inside"
    phone: str | None = None
    applied_promo_code: str | None = None
    seller_discount_bdt: int = 0
    status: str = "draft"
    locked_at: str | None = None
    summary_sent_at_event_id: int | None = None

    pending_reviews: dict[int, dict[str, Any]] = {}
    post_lock_changes: dict[int, dict[str, Any]] = {}
    security_events: list[dict[str, Any]] = []
    stock_warnings: list[dict[str, Any]] = []
    last_reversible_event_id: int | None = None

    reversible_types = {
        "item_added",
        "item_removed",
        "item_replaced",
        "address_set",
        "phone_set",
        "promo_applied",
        "seller_discount",
        "manual_edit",
    }

    def apply_item_add(payload: dict[str, Any], source_msg_id: str | None) -> None:
        v = _resolve_variant(
            catalog_variants,
            sku=payload.get("sku"),
            product_slug=payload.get("product_slug"),
            color=payload.get("color"),
            size=payload.get("size"),
        )
        if not v:
            return
        qty = max(1, int(payload.get("quantity", 1)))
        sku = v["sku"]
        if sku in items_map:
            items_map[sku]["quantity"] += qty
            if source_msg_id and source_msg_id not in items_map[sku]["source_message_ids"]:
                items_map[sku]["source_message_ids"].append(source_msg_id)
        else:
            items_map[sku] = {
                "sku": sku,
                "product_slug": v["product_slug"],
                "product_name": v["product_name"],
                "product_name_bn": v.get("product_name_bn", v["product_name"]),
                "color": v["color"],
                "size": v["size"],
                "quantity": qty,
                "unit_price_bdt": int(v["price_bdt"]),
                "stock_qty": int(v["stock_qty"]),
                "source_message_ids": [source_msg_id] if source_msg_id else [],
            }

    def apply_item_remove(payload: dict[str, Any]) -> None:
        v = _resolve_variant(
            catalog_variants,
            sku=payload.get("sku"),
            product_slug=payload.get("product_slug"),
            color=payload.get("color"),
            size=payload.get("size"),
        )
        if not v or v["sku"] not in items_map:
            return
        qty = max(1, int(payload.get("quantity", 1)))
        items_map[v["sku"]]["quantity"] -= qty
        if items_map[v["sku"]]["quantity"] <= 0:
            del items_map[v["sku"]]

    for ev in events:
        ev_id = int(ev["id"])
        if ev_id in undone_ids:
            continue

        et = ev["event_type"]
        payload = ev.get("payload_json") or {}
        src_msg = ev.get("source_message_id")

        if et in reversible_types:
            last_reversible_event_id = ev_id

        if et == "item_added":
            apply_item_add(payload, src_msg)
            if status == "awaiting_confirmation":
                status = "draft"

        elif et == "item_removed":
            apply_item_remove(payload)
            if status == "awaiting_confirmation":
                status = "draft"

        elif et == "item_replaced":
            from_p = payload.get("from", {})
            to_p = payload.get("to", {})
            qty = max(1, int(payload.get("quantity", 1)))
            apply_item_remove({**from_p, "quantity": qty})
            apply_item_add({**to_p, "quantity": qty}, src_msg)
            if status == "awaiting_confirmation":
                status = "draft"

        elif et == "address_set":
            address = payload.get("address")
            parsed = parse_bd_address(address or "")
            address_area = payload.get("area") or parsed["area"]
            delivery_zone = payload.get("delivery_zone") or parsed["delivery_zone"]
            address_partial = bool(payload.get("is_partial", parsed["is_partial"]))

        elif et == "phone_set":
            phone = payload.get("phone")

        elif et == "promo_applied":
            code = str(payload.get("promo_code", "")).upper()
            if code in promo_rules:
                applied_promo_code = code

        elif et == "seller_discount":
            if ev.get("actor") == "seller":
                seller_discount_bdt = max(0, int(payload.get("discount_bdt", 0)))

        elif et == "needs_review_flagged":
            pending_reviews[ev_id] = {
                "event_id": ev_id,
                "source_message_id": src_msg,
                "reason": payload.get("ambiguity_reason") or "uncertain_intent",
                "raw_clause": payload.get("raw_clause") or "",
                "proposal": payload.get("proposal") or {},
                "suggested_clarification_bn": payload.get("suggested_clarification_bn"),
                "suggested_clarification_en": payload.get("suggested_clarification_en"),
            }

        elif et == "needs_review_resolved":
            target_review_id = payload.get("review_event_id")
            if isinstance(target_review_id, int):
                pending_reviews.pop(target_review_id, None)
            resolution = payload.get("resolution")
            if resolution == "add":
                apply_item_add(payload.get("data", {}), src_msg)
            elif resolution == "replace":
                data = payload.get("data", {})
                qty = max(1, int(data.get("quantity", 1)))
                apply_item_remove({**data.get("from", {}), "quantity": qty})
                apply_item_add({**data.get("to", {}), "quantity": qty}, src_msg)
            elif resolution == "set_address":
                address = payload.get("data", {}).get("address")
                parsed = parse_bd_address(address or "")
                address_area = parsed["area"]
                delivery_zone = payload.get("data", {}).get("delivery_zone") or parsed["delivery_zone"]
                address_partial = False

        elif et == "security_blocked":
            security_events.append(
                {
                    "event_id": ev_id,
                    "source_message_id": src_msg,
                    "security_flag": payload.get("security_flag", "price_tampering"),
                    "raw_clause": payload.get("raw_clause", ""),
                    "created_at": ev.get("created_at"),
                }
            )

        elif et == "summary_sent":
            if status not in ("confirmed_locked", "cancelled"):
                status = "awaiting_confirmation"
                summary_sent_at_event_id = ev_id

        elif et == "order_locked":
            status = "confirmed_locked"
            locked_at = ev.get("created_at")

        elif et == "post_lock_change_proposed":
            post_lock_changes[ev_id] = {
                "event_id": ev_id,
                "source_message_id": src_msg,
                "raw_clause": payload.get("raw_clause", ""),
                "deltas": payload.get("deltas", []),
                "created_at": ev.get("created_at"),
            }
            if status == "confirmed_locked":
                status = "post_lock_pending"

        elif et == "post_lock_change_approved":
            target_pl = payload.get("proposal_event_id")
            if isinstance(target_pl, int):
                proposed = post_lock_changes.pop(target_pl, None)
                if proposed:
                    for d in proposed.get("deltas", []):
                        act = d.get("action")
                        if act == "add":
                            apply_item_add(
                                {
                                    "product_slug": d.get("product_slug"),
                                    "color": d.get("attributes", {}).get("color"),
                                    "size": d.get("attributes", {}).get("size"),
                                    "quantity": d.get("quantity", 1),
                                },
                                proposed.get("source_message_id"),
                            )
                        elif act == "replace":
                            rf = d.get("replace_from") or {}
                            at = d.get("attributes") or {}
                            qty = max(1, int(d.get("quantity", 1)))
                            apply_item_remove(
                                {
                                    "product_slug": d.get("product_slug"),
                                    "color": rf.get("color"),
                                    "size": rf.get("size"),
                                    "quantity": qty,
                                }
                            )
                            apply_item_add(
                                {
                                    "product_slug": d.get("product_slug"),
                                    "color": at.get("color"),
                                    "size": at.get("size"),
                                    "quantity": qty,
                                },
                                proposed.get("source_message_id"),
                            )
                        elif act == "remove":
                            at = d.get("attributes") or {}
                            apply_item_remove(
                                {
                                    "product_slug": d.get("product_slug"),
                                    "color": at.get("color"),
                                    "size": at.get("size"),
                                    "quantity": d.get("quantity", 1),
                                }
                            )
                        elif act == "set_address" and d.get("address"):
                            address = d["address"]
                            parsed = parse_bd_address(address)
                            address_area = parsed["area"]
                            delivery_zone = parsed["delivery_zone"]
                            address_partial = parsed["is_partial"]
            if not post_lock_changes and status == "post_lock_pending":
                status = "confirmed_locked"

        elif et == "post_lock_change_rejected":
            target_pl = payload.get("proposal_event_id")
            if isinstance(target_pl, int):
                post_lock_changes.pop(target_pl, None)
            if not post_lock_changes and status == "post_lock_pending":
                status = "confirmed_locked"

        elif et == "cancel_requested":
            if status != "cancelled":
                status = "cancel_requested"

        elif et == "order_cancelled":
            status = "cancelled"

        elif et == "cancel_rejected":
            if status == "cancel_requested":
                status = "confirmed_locked" if locked_at else "draft"

        elif et == "manual_edit":
            op = payload.get("op")
            if op == "set_quantity":
                sku = payload.get("sku")
                new_qty = int(payload.get("quantity", 0))
                if sku in items_map:
                    if new_qty <= 0:
                        del items_map[sku]
                    else:
                        items_map[sku]["quantity"] = new_qty
            elif op == "add_item":
                apply_item_add(payload, src_msg)
            elif op == "set_address":
                address = payload.get("address")
                if payload.get("delivery_zone"):
                    delivery_zone = payload["delivery_zone"]
                else:
                    parsed = parse_bd_address(address or "")
                    delivery_zone = parsed["delivery_zone"]
                    address_area = parsed["area"]
                address_partial = False
            elif op == "set_delivery_zone":
                delivery_zone = payload.get("delivery_zone", delivery_zone)
            elif op == "set_phone":
                phone = payload.get("phone")
            elif op == "set_promo":
                code = str(payload.get("promo_code") or "").upper()
                applied_promo_code = code if code in promo_rules else None

    # Compute effective status considering open reviews
    if status == "draft" and pending_reviews:
        status = "needs_review"

    items_list = []
    for item in items_map.values():
        copy_item = deepcopy(item)
        copy_item["line_total_bdt"] = copy_item["unit_price_bdt"] * copy_item["quantity"]
        copy_item["stock_status"] = (
            "out_of_stock"
            if copy_item["quantity"] > copy_item["stock_qty"]
            else ("low_stock" if copy_item["stock_qty"] <= 3 else "in_stock")
        )
        if copy_item["stock_status"] == "out_of_stock":
            stock_warnings.append(
                {
                    "sku": copy_item["sku"],
                    "product_name": copy_item["product_name"],
                    "requested": copy_item["quantity"],
                    "available": copy_item["stock_qty"],
                }
            )
        items_list.append(copy_item)

    applied_promo_obj = promo_rules.get(applied_promo_code) if applied_promo_code else None
    pricing = calculate_order_pricing(
        items=items_list,
        delivery_zone=delivery_zone,
        delivery_fees=delivery_fees,
        applied_promo=applied_promo_obj,
        seller_discount_bdt=seller_discount_bdt,
    )

    return {
        "order_id": order_id,
        "order_number": order_number,
        "status": status,
        "locked_at": locked_at,
        "items": items_list,
        "address": address,
        "address_area": address_area,
        "address_partial": address_partial,
        "phone": phone,
        "pricing": pricing,
        "pending_reviews": list(pending_reviews.values()),
        "post_lock_changes": list(post_lock_changes.values()),
        "security_events": security_events,
        "stock_warnings": stock_warnings,
        "summary_sent_at_event_id": summary_sent_at_event_id,
        "last_reversible_event_id": last_reversible_event_id,
        "version": len(events),
    }


def _compute_item_diffs(prev_items: list[dict[str, Any]], curr_items: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    prev_by_sku = {i["sku"]: i for i in prev_items}
    curr_by_sku = {i["sku"]: i for i in curr_items}
    diffs: dict[str, dict[str, Any]] = {}

    for sku, item in curr_by_sku.items():
        if sku not in prev_by_sku:
            diffs[sku] = {"type": "added", "delta_qty": item["quantity"]}
        elif item["quantity"] != prev_by_sku[sku]["quantity"]:
            diffs[sku] = {
                "type": "qty_changed",
                "from_qty": prev_by_sku[sku]["quantity"],
                "to_qty": item["quantity"],
                "delta_qty": item["quantity"] - prev_by_sku[sku]["quantity"],
            }
    for sku, item in prev_by_sku.items():
        if sku not in curr_by_sku:
            diffs[sku] = {"type": "removed", "from_qty": item["quantity"], "product_name": item["product_name"], "color": item["color"], "size": item["size"]}
    return diffs


def reduce_events(
    order_id: str,
    order_number: str,
    events: list[dict[str, Any]],
    catalog_variants: dict[str, dict[str, Any]],
    promo_rules: dict[str, dict[str, Any]],
    delivery_fees: dict[str, int],
    upto_event_id: int | None = None,
    upto_message_id: str | None = None,
) -> dict[str, Any]:
    """Pure event-sourced reducer powering both Live Order and Time-Travel Replay."""
    sliced = list(events)

    if upto_event_id is not None:
        sliced = [e for e in events if int(e["id"]) <= upto_event_id]
    elif upto_message_id is not None:
        last_idx = -1
        for idx, ev in enumerate(events):
            if ev.get("source_message_id") == upto_message_id:
                last_idx = idx
        if last_idx >= 0:
            sliced = events[: last_idx + 1]

    snapshot = _reduce_prefix(
        order_id=order_id,
        order_number=order_number,
        events=sliced,
        catalog_variants=catalog_variants,
        promo_rules=promo_rules,
        delivery_fees=delivery_fees,
    )

    prev_snapshot = (
        _reduce_prefix(
            order_id=order_id,
            order_number=order_number,
            events=sliced[:-1],
            catalog_variants=catalog_variants,
            promo_rules=promo_rules,
            delivery_fees=delivery_fees,
        )
        if sliced
        else {"items": []}
    )

    snapshot["item_diffs"] = _compute_item_diffs(prev_snapshot["items"], snapshot["items"])
    snapshot["is_replay"] = len(sliced) < len(events)
    snapshot["events_behind_live"] = len(events) - len(sliced)
    snapshot["total_events"] = len(events)
    snapshot["current_event_id"] = int(sliced[-1]["id"]) if sliced else None
    snapshot["timeline"] = [
        {
            "version": idx + 1,
            "event_id": int(ev["id"]),
            "source_message_id": ev.get("source_message_id"),
            "event_type": ev["event_type"],
            "actor": ev["actor"],
            "created_at": ev.get("created_at"),
            "inspector": ev.get("inspector_json"),
        }
        for idx, ev in enumerate(events)
    ]
    return snapshot
