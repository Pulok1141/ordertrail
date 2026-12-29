from __future__ import annotations

from typing import Any


def calculate_order_pricing(
    items: list[dict[str, Any]],
    delivery_zone: str,
    delivery_fees: dict[str, int],
    applied_promo: dict[str, Any] | None = None,
    seller_discount_bdt: int = 0,
) -> dict[str, Any]:
    """Deterministic DB-backed pricing engine. Never trusts AI or customer-supplied prices."""
    subtotal = sum(int(item["unit_price_bdt"]) * int(item["quantity"]) for item in items)

    promo_discount = 0
    promo_code: str | None = None
    if applied_promo and subtotal > 0:
        rule_type = applied_promo.get("rule_type")
        cfg = applied_promo.get("config_json", {})
        promo_code = applied_promo.get("code")

        if rule_type == "percent_off":
            pct = int(cfg.get("percent", 0))
            max_cap = int(cfg.get("max_discount_bdt", subtotal))
            promo_discount = min(max_cap, (subtotal * pct) // 100)
        elif rule_type == "flat_bdt_off":
            min_sub = int(cfg.get("min_subtotal_bdt", 0))
            if subtotal >= min_sub:
                promo_discount = int(cfg.get("discount_bdt", 0))
        elif rule_type == "bundle_fixed_price":
            target_slug = cfg.get("product_slug")
            min_qty = int(cfg.get("min_qty", 2))
            bundle_price = int(cfg.get("bundle_price_bdt", 0))
            matching_items = [i for i in items if i["product_slug"] == target_slug]
            total_qty = sum(int(i["quantity"]) for i in matching_items)
            if total_qty >= min_qty and matching_items:
                unit_price = int(matching_items[0]["unit_price_bdt"])
                bundles = total_qty // min_qty
                regular_bundle_cost = unit_price * min_qty
                if regular_bundle_cost > bundle_price > 0:
                    promo_discount = bundles * (regular_bundle_cost - bundle_price)

    safe_seller_discount = max(0, int(seller_discount_bdt))
    total_discount = min(subtotal, promo_discount + safe_seller_discount)
    delivery_fee = int(delivery_fees.get(delivery_zone, delivery_fees.get("dhaka_inside", 60))) if items else 0
    total = max(0, subtotal - total_discount) + delivery_fee

    return {
        "subtotal_bdt": subtotal,
        "promo_code": promo_code if promo_discount > 0 else None,
        "promo_discount_bdt": promo_discount,
        "seller_discount_bdt": safe_seller_discount,
        "discount_bdt": total_discount,
        "delivery_zone": delivery_zone,
        "delivery_fee_bdt": delivery_fee,
        "total_bdt": total,
    }
