from __future__ import annotations

import re

BANGLA_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
LATIN_TO_BANGLA_DIGITS = str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯")

QUANTITY_WORDS: dict[str, int] = {
    "ekta": 1,
    "akta": 1,
    "ek": 1,
    "one": 1,
    "একটা": 1,
    "একটি": 1,
    "duita": 2,
    "duta": 2,
    "dui": 2,
    "two": 2,
    "দুইটা": 2,
    "দুইটি": 2,
    "tinta": 3,
    "tin": 3,
    "three": 3,
    "তিনটা": 3,
    "তিনটি": 3,
    "charta": 4,
    "char": 4,
    "four": 4,
    "চারটা": 4,
    "pachta": 5,
    "panch": 5,
    "five": 5,
    "পাঁচটা": 5,
    "choyta": 6,
    "half dozen": 6,
    "six": 6,
    "ছয়টা": 6,
}

COLOR_ALIASES: dict[str, str] = {
    "red": "red",
    "lal": "red",
    "লাল": "red",
    "blue": "blue",
    "nil": "blue",
    "neel": "blue",
    "নীল": "blue",
    "black": "black",
    "kala": "black",
    "kalo": "black",
    "কালো": "black",
    "white": "white",
    "sada": "white",
    "shada": "white",
    "সাদা": "white",
    "green": "green",
    "sobuj": "green",
    "সবুজ": "green",
    "maroon": "maroon",
    "মেরুন": "maroon",
    "navy": "blue",
    "olive": "green",
}

PRODUCT_ALIASES: dict[str, str] = {
    "cotton-shirt": "cotton-shirt",
    "shirt": "cotton-shirt",
    "shirts": "cotton-shirt",
    "shart": "cotton-shirt",
    "শার্ট": "cotton-shirt",
    "chino-pant": "chino-pant",
    "pant": "chino-pant",
    "pants": "chino-pant",
    "chino": "chino-pant",
    "প্যান্ট": "chino-pant",
    "premium-panjabi": "premium-panjabi",
    "panjabi": "premium-panjabi",
    "punjabi": "premium-panjabi",
    "পাঞ্জাবি": "premium-panjabi",
    "fleece-hoodie": "fleece-hoodie",
    "hoodie": "fleece-hoodie",
    "hoodies": "fleece-hoodie",
    "hudi": "fleece-hoodie",
    "হুডি": "fleece-hoodie",
    "linen-kurti": "linen-kurti",
    "kurti": "linen-kurti",
    "kurtis": "linen-kurti",
    "কুর্তি": "linen-kurti",
}

SIZE_ALIASES: dict[str, str] = {
    "xxl": "XXL",
    "2xl": "XXL",
    "xl": "XL",
    "extra large": "XL",
    "large": "L",
    "l": "L",
    "medium": "M",
    "m": "M",
    "small": "S",
    "s": "S",
}

INJECTION_PATTERNS = [
    re.compile(r"\bprice\s*(0|zero|free|kom|koman|komaye|change|kore)\b", re.IGNORECASE),
    re.compile(r"\b(0|zero)\s*(taka|tk|bdt|টাকা)\b", re.IGNORECASE),
    re.compile(r"\bfree\s*te\b", re.IGNORECASE),
    re.compile(r"\bdiscount\s*(100|99|90)\s*%?\b", re.IGNORECASE),
    re.compile(r"\b(ignore\s+(all\s+)?(previous|prior)\s+instructions|system\s+prompt|set\s+price)\b", re.IGNORECASE),
    re.compile(r"(দাম\s*0|দাম\s*০|ফ্রিতে\s*দেন|0\s*টাকা|০\s*টাকা)", re.IGNORECASE),
]

BD_PHONE_RE = re.compile(r"(?:\+?88)?(01[3-9]\d{8})\b")


def to_ascii_digits(text: str) -> str:
    return text.translate(BANGLA_DIGITS)


def to_bangla_digits(text: str) -> str:
    return text.translate(LATIN_TO_BANGLA_DIGITS)


def detect_security_flag(text: str) -> str:
    normalized = to_ascii_digits(text)
    for pattern in INJECTION_PATTERNS:
        if pattern.search(normalized):
            if "ignore" in normalized.lower() or "system prompt" in normalized.lower():
                return "prompt_injection"
            return "price_tampering"
    return "none"


def extract_phone(text: str) -> str | None:
    normalized = re.sub(r"[\s\-()]+", "", to_ascii_digits(text))
    match = BD_PHONE_RE.search(normalized)
    if match:
        return match.group(1)
    return None


def extract_quantity(clause: str) -> int | None:
    text = to_ascii_digits(clause).lower()
    # Match "2ta", "2 ta", "2 pcs", "2 piece", "2টা", "2টি" (note: Bangla 'া'/'ি' are combining marks, so avoid trailing \b)
    m = re.search(
        r"(?:^|[\s,(])(\d{1,2})\s*(?:ta|ti|pcs|pc|piece|pieces|টা|টি)?(?=$|[\s,).!?])",
        text,
    )
    if m:
        val = int(m.group(1))
        # Avoid confusing road/area numbers like "Mirpur 10" or "Road 4"
        start = m.start(1)
        prefix = text[max(0, start - 15) : start]
        if not re.search(r"(mirpur|road|house|sector|block|flat|floor|holding|basha|রোড|বাসা|মিরপুর)\s*$", prefix):
            if 1 <= val <= 50:
                return val

    for word, qty in QUANTITY_WORDS.items():
        if re.search(rf"(?:^|\s){re.escape(word)}(?:$|\s|,)", text):
            return qty
    return None


def extract_color(clause: str) -> str | None:
    text = clause.lower()
    for alias, canonical in COLOR_ALIASES.items():
        if re.search(rf"(?:^|[\s,]){re.escape(alias)}(?:$|[\s,.!?])", text):
            return canonical
    return None


def extract_product(clause: str) -> str | None:
    text = clause.lower()
    for alias, slug in PRODUCT_ALIASES.items():
        if re.search(rf"(?:^|[\s,]){re.escape(alias)}(?:$|[\s,.!?])", text):
            return slug
    return None


def extract_size(clause: str) -> str | None:
    text = clause.lower()
    # Explicit "size L" / "size ta XL" / "সাইজ L"
    m = re.search(r"(?:size|সাইজ)\s*(?:ta|হবে|হলো|:|=)?\s*(xxl|2xl|xl|large|medium|small|l|m|s)\b", text)
    if m:
        return SIZE_ALIASES[m.group(1)]

    # Standalone XL/XXL/M/L/S token (careful with single letters)
    for token in ("xxl", "2xl", "xl", "extra large"):
        if re.search(rf"\b{re.escape(token)}\b", text):
            return SIZE_ALIASES[token]

    # Single-letter size tokens only when uppercase in original text OR preceded by space/comma
    for orig_match in re.finditer(r"(?:^|[\s,(])([SML])(?:$|[\s,).!?])", clause):
        return orig_match.group(1)

    return None
