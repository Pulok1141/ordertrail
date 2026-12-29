from __future__ import annotations

import re
from typing import Any

from app.ai.normalizer import to_ascii_digits

DHAKA_INSIDE_AREAS = {
    "mirpur": "Mirpur",
    "মিরপুর": "Mirpur",
    "dhanmondi": "Dhanmondi",
    "ধানমন্ডি": "Dhanmondi",
    "uttara": "Uttara",
    "উত্তরা": "Uttara",
    "gulshan": "Gulshan",
    "গুলশান": "Gulshan",
    "banani": "Banani",
    "বনানী": "Banani",
    "mohammadpur": "Mohammadpur",
    "মোহাম্মদপুর": "Mohammadpur",
    "motijheel": "Motijheel",
    "মতিঝিল": "Motijheel",
    "badda": "Badda",
    "বাড্ডা": "Badda",
    "rampura": "Rampura",
    "রামপুরা": "Rampura",
    "farmgate": "Farmgate",
    "ফার্মগেট": "Farmgate",
    "bashundhara": "Bashundhara",
    "বসুন্ধরা": "Bashundhara",
    "wari": "Wari",
    "ওয়ারী": "Wari",
    "jatrabari": "Jatrabari",
    "যাত্রাবাড়ী": "Jatrabari",
    "khilgaon": "Khilgaon",
    "খিলগাঁও": "Khilgaon",
    "lalmatia": "Lalmatia",
    "dhaka": "Dhaka",
    "ঢাকা": "Dhaka",
}

SUB_DHAKA_AREAS = {
    "savar": "Savar",
    "সাভার": "Savar",
    "gazipur": "Gazipur",
    "গাজীপুর": "Gazipur",
    "narayanganj": "Narayanganj",
    "নারায়ণগঞ্জ": "Narayanganj",
    "keraniganj": "Keraniganj",
    "কেরানীগঞ্জ": "Keraniganj",
    "tongi": "Tongi",
    "টঙ্গী": "Tongi",
    "ashulia": "Ashulia",
    "আশুলিয়া": "Ashulia",
}

OUTSIDE_DHAKA_AREAS = {
    "chattogram": "Chattogram",
    "chittagong": "Chattogram",
    "চট্টগ্রাম": "Chattogram",
    "sylhet": "Sylhet",
    "সিলেট": "Sylhet",
    "rajshahi": "Rajshahi",
    "রাজশাহী": "Rajshahi",
    "khulna": "Khulna",
    "খুলনা": "Khulna",
    "barishal": "Barishal",
    "barisal": "Barishal",
    "বরিশাল": "Barishal",
    "rangpur": "Rangpur",
    "রংপুর": "Rangpur",
    "cumilla": "Cumilla",
    "comilla": "Cumilla",
    "কুমিল্লা": "Cumilla",
    "bogura": "Bogura",
    "bogra": "Bogura",
    "বগুড়া": "Bogura",
    "mymensingh": "Mymensingh",
    "ময়মনসিংহ": "Mymensingh",
}

ADDRESS_PREFIX_RE = re.compile(
    r"^\s*(?:thikana|address|delivery\s*address|বাসা|ঠিকানা)\s*[:\-]?\s*",
    re.IGNORECASE,
)
DETAIL_MARKERS_RE = re.compile(
    r"\b(road|rd|house|basha|holding|flat|sector|block|lane|avenue|রোড|বাসা|সেক্টর|ব্লক|ফ্ল্যাট)\b",
    re.IGNORECASE,
)


def parse_bd_address(raw_text: str) -> dict[str, Any]:
    """Detect and normalize a Bangladesh address and infer delivery zone."""
    text_ascii = to_ascii_digits(raw_text).strip()
    lower = text_ascii.lower()

    has_prefix = bool(ADDRESS_PREFIX_RE.search(text_ascii))
    cleaned = ADDRESS_PREFIX_RE.sub("", text_ascii).strip()
    # Strip trailing filler verbs like "e pathaben", "te pathan"
    cleaned = re.sub(r"\s+(?:e|te|এ|তে)?\s*(?:pathaben|pathan|diben|পাঠাবেন|পাঠান)\s*$", "", cleaned, flags=re.IGNORECASE).strip()

    matched_zone: str | None = None
    matched_area: str | None = None

    for key, area_name in SUB_DHAKA_AREAS.items():
        if key in lower:
            matched_zone = "sub_dhaka"
            matched_area = area_name
            break

    if not matched_zone:
        for key, area_name in OUTSIDE_DHAKA_AREAS.items():
            if key in lower:
                matched_zone = "dhaka_outside"
                matched_area = area_name
                break

    if not matched_zone:
        for key, area_name in DHAKA_INSIDE_AREAS.items():
            if key in lower:
                matched_zone = "dhaka_inside"
                matched_area = area_name
                break

    found = has_prefix or matched_zone is not None
    if not found:
        return {
            "found": False,
            "cleaned_address": None,
            "area": None,
            "delivery_zone": "dhaka_inside",
            "is_partial": False,
        }

    is_partial = not bool(DETAIL_MARKERS_RE.search(cleaned))
    return {
        "found": True,
        "cleaned_address": cleaned or matched_area,
        "area": matched_area,
        "delivery_zone": matched_zone or "dhaka_inside",
        "is_partial": is_partial,
    }
