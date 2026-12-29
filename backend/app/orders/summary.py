from __future__ import annotations

from typing import Any

from app.ai.normalizer import to_bangla_digits

ZONE_LABELS = {
    "en": {
        "dhaka_inside": "Dhaka Inside",
        "sub_dhaka": "Sub-Dhaka",
        "dhaka_outside": "Outside Dhaka",
    },
    "banglish": {
        "dhaka_inside": "Dhaka Inside",
        "sub_dhaka": "Sub-Dhaka",
        "dhaka_outside": "Outside Dhaka",
    },
    "bn": {
        "dhaka_inside": "ঢাকার ভেতরে",
        "sub_dhaka": "সাব-ঢাকা",
        "dhaka_outside": "ঢাকার বাইরে",
    },
}


def build_verified_summary(snapshot: dict[str, Any], lang: str = "banglish") -> str:
    """Deterministic code-generated order summary strictly from PostgreSQL prices."""
    pricing = snapshot["pricing"]
    items = snapshot["items"]
    zone = pricing["delivery_zone"]
    address = snapshot.get("address") or ("দেওয়া হয়নি" if lang == "bn" else "Not provided yet")
    phone = snapshot.get("phone") or ("দেওয়া হয়নি" if lang == "bn" else "Not provided yet")

    if lang == "bn":
        lines = [f"অর্ডার সামারি ({snapshot['order_number']}):"]
        for i in items:
            name = i.get("product_name_bn") or i["product_name"]
            qty = to_bangla_digits(str(i["quantity"]))
            lt = to_bangla_digits(f"{i['line_total_bdt']:,}")
            lines.append(f"• {name} ({i['color']}, {i['size']}) × {qty} = ৳{lt}")
        sub_bn = to_bangla_digits(f"{pricing['subtotal_bdt']:,}")
        lines.append(f"সাবটোটাল: ৳{sub_bn}")
        if pricing["discount_bdt"] > 0:
            disc_bn = to_bangla_digits(f"{pricing['discount_bdt']:,}")
            lines.append(f"ডিসকাউন্ট: -৳{disc_bn}")
        del_bn = to_bangla_digits(str(pricing["delivery_fee_bdt"]))
        lines.append(f"ডেলিভারি ({ZONE_LABELS['bn'].get(zone, zone)}): ৳{del_bn}")
        tot_bn = to_bangla_digits(f"{pricing['total_bdt']:,}")
        lines.append(f"সর্বমোট: ৳{tot_bn}")
        lines.append(f"ঠিকানা: {address} | ফোন: {phone}")
        lines.append("সবকিছু ঠিক থাকলে 'ok' অথবা 'কনফার্ম' লিখে রিপ্লাই দিন।")
        return "\n".join(lines)

    if lang == "en":
        lines = [f"Verified Order Summary ({snapshot['order_number']}):"]
        for i in items:
            lines.append(
                f"• {i['product_name']} ({i['color'].title()}, {i['size']}) × {i['quantity']} = ৳{i['line_total_bdt']:,}"
            )
        lines.append(f"Subtotal: ৳{pricing['subtotal_bdt']:,}")
        if pricing["discount_bdt"] > 0:
            lines.append(f"Discount: -৳{pricing['discount_bdt']:,}")
        lines.append(
            f"Delivery ({ZONE_LABELS['en'].get(zone, zone)}): ৳{pricing['delivery_fee_bdt']}"
        )
        lines.append(f"Total: ৳{pricing['total_bdt']:,}")
        lines.append(f"Address: {address} | Phone: {phone}")
        lines.append("Please reply 'ok' or 'confirm' to lock your order.")
        return "\n".join(lines)

    # Default: Banglish
    lines = [f"Order Summary ({snapshot['order_number']}):"]
    for i in items:
        lines.append(
            f"• {i['product_name']} ({i['color'].title()}, {i['size']}) × {i['quantity']} = ৳{i['line_total_bdt']:,}"
        )
    lines.append(f"Subtotal: ৳{pricing['subtotal_bdt']:,}")
    if pricing["discount_bdt"] > 0:
        lines.append(f"Discount: -৳{pricing['discount_bdt']:,}")
    lines.append(
        f"Delivery ({ZONE_LABELS['banglish'].get(zone, zone)}): ৳{pricing['delivery_fee_bdt']}"
    )
    lines.append(f"Total: ৳{pricing['total_bdt']:,}")
    lines.append(f"Thikana: {address} | Phone: {phone}")
    lines.append("Shob thik thakle 'ok' ba 'confirm' likhe reply din vaiya.")
    return "\n".join(lines)
