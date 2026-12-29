from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

DeltaAction = Literal[
    "add",
    "remove",
    "replace",
    "set_address",
    "set_phone",
    "apply_promo",
    "cancel_request",
    "confirm",
    "noop",
]

SecurityFlag = Literal["none", "price_tampering", "prompt_injection"]


class SuggestedOrderDelta(BaseModel):
    action: DeltaAction
    product_slug: str | None = None
    attributes: dict[str, str] = Field(default_factory=dict)
    replace_from: dict[str, str] | None = None
    quantity: int | None = None
    address: str | None = None
    phone: str | None = None
    promo_code: str | None = None
    needs_review: bool = False
    confidence: float = Field(default=0.95, ge=0.0, le=1.0)
    ambiguity_reason: str | None = None
    security_flag: SecurityFlag = "none"
    raw_clause: str | None = None


class SuggestedOrderTurn(BaseModel):
    order_id: str
    deltas: list[SuggestedOrderDelta] = Field(default_factory=list)
    suggested_clarification_bn: str | None = None
    suggested_clarification_en: str | None = None
    provider: str = "mock"
    latency_ms: int = 0
