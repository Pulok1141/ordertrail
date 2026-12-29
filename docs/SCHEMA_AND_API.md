# OrderTrail — Database Schema, API Contract & Mock AI Spec

This specification defines the exact PostgreSQL tables, REST/SSE endpoints, multi-delta AI schema, and `$0` Offline Mock AI extractor contract so backend and frontend can be built in parallel with zero drift.

---

## 1. PostgreSQL 16 Schema (v1 Core + v1.5 Ready)

> All monetary columns store integer **BDT** (`INTEGER`, never floats). Every table includes `shop_id` (defaulted to `'default_shop'` in v1) so enabling multi-tenant PostgreSQL RLS in v1.5 requires zero schema rewrites.

### `products` & `product_variants` (Pricing & Stock Source of Truth)
```sql
CREATE TABLE products (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id     TEXT NOT NULL DEFAULT 'default_shop',
    slug        TEXT NOT NULL,
    name        TEXT NOT NULL,
    aliases     TEXT[] NOT NULL DEFAULT '{}', -- e.g. {'shirt','shart','শার্ট'}
    active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shop_id, slug)
);

CREATE TABLE product_variants (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id     TEXT NOT NULL DEFAULT 'default_shop',
    product_id  UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    sku         TEXT NOT NULL,
    color       TEXT NOT NULL,
    size        TEXT NOT NULL,
    price_bdt   INTEGER NOT NULL CHECK (price_bdt > 0),
    stock_qty   INTEGER NOT NULL CHECK (stock_qty >= 0),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shop_id, sku)
);
```

### `promo_rules` (DB-Validated Bundles & Coupons — Never Chat-Invented)
```sql
CREATE TABLE promo_rules (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id         TEXT NOT NULL DEFAULT 'default_shop',
    code            TEXT NOT NULL,           -- e.g. 'EID10', 'COMBO2SHIRT'
    rule_type       TEXT NOT NULL,           -- 'bundle_fixed_price' | 'percent_off' | 'flat_bdt_off'
    config_json     JSONB NOT NULL,          -- {"product_slug":"cotton-shirt","min_qty":2,"bundle_price_bdt":1200}
    active          BOOLEAN NOT NULL DEFAULT TRUE,
    starts_at       TIMESTAMPTZ,
    ends_at         TIMESTAMPTZ,
    UNIQUE (shop_id, code)
);
```

### `conversations`, `orders`, and `messages` (`order_id` ≠ `conversation_id`)
```sql
CREATE TABLE conversations (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id         TEXT NOT NULL DEFAULT 'default_shop',
    channel         TEXT NOT NULL DEFAULT 'simulated', -- 'simulated' | 'messenger' | 'whatsapp'
    external_ref    TEXT,                              -- external thread ID for live adapters
    customer_name   TEXT NOT NULL,
    customer_phone  TEXT,
    preferred_lang  TEXT NOT NULL DEFAULT 'banglish' CHECK (preferred_lang IN ('bn', 'en', 'banglish')),
    active_order_id UUID,                              -- points to current open order in this chat
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE orders (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id          TEXT NOT NULL DEFAULT 'default_shop',
    conversation_id  UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    order_number     TEXT NOT NULL,                    -- e.g. 'OT-1042'
    status           TEXT NOT NULL DEFAULT 'draft',
    -- 'draft' | 'needs_review' | 'awaiting_confirmation' | 'confirmed_locked'
    -- | 'post_lock_pending' | 'cancel_requested' | 'cancelled'
    locked_at        TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (shop_id, order_number)
);

CREATE TABLE messages (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id          TEXT NOT NULL DEFAULT 'default_shop',
    conversation_id  UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    order_id         UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    sender           TEXT NOT NULL CHECK (sender IN ('customer', 'seller', 'system')),
    body             TEXT NOT NULL,
    burst_group_id   UUID,                             -- links rapid-burst messages merged into one AI turn
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### `order_events` (Immutable Append-Only Ledger for Live State & Replay)
```sql
CREATE TABLE order_events (
    id                BIGSERIAL PRIMARY KEY,
    shop_id           TEXT NOT NULL DEFAULT 'default_shop',
    order_id          UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    source_message_id UUID REFERENCES messages(id),
    actor             TEXT NOT NULL CHECK (actor IN ('ai_validated', 'seller', 'system')),
    event_type        TEXT NOT NULL,
    -- 'item_added' | 'item_removed' | 'item_replaced' | 'address_set' | 'phone_set'
    -- | 'promo_applied' | 'seller_discount' | 'needs_review_flagged' | 'needs_review_resolved'
    -- | 'security_blocked' | 'summary_sent' | 'order_locked'
    -- | 'post_lock_change_proposed' | 'post_lock_change_approved' | 'post_lock_change_rejected'
    -- | 'cancel_requested' | 'order_cancelled' | 'manual_edit' | 'undo_event'
    payload_json      JSONB NOT NULL,
    inspector_json    JSONB,                           -- raw LLM output, latency_ms, tokens, cost_usd
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_order_events_order_seq ON order_events (order_id, id ASC);
```

### `eval_cases` (Active Learning Dataset Captured from Seller Fixes)
```sql
CREATE TABLE eval_cases (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shop_id             TEXT NOT NULL DEFAULT 'default_shop',
    order_id            UUID NOT NULL REFERENCES orders(id),
    source_message_id   UUID REFERENCES messages(id),
    input_context_json  JSONB NOT NULL,                -- prior reduced order + sliding window messages
    ai_proposal_json    JSONB NOT NULL,
    seller_fix_json     JSONB NOT NULL,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

---

## 2. REST & SSE API Contract

Base prefix: `/api/v1`

### Health & Catalog
| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Returns `{"status": "ok", "ai_provider": "mock", "db": "ok"}` |
| `GET` | `/api/v1/catalog/products` | List active products, variants, DB prices, stock, and active `promo_rules` |

### Conversations & Channel Adapter Ingestion
| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/v1/conversations` | Inbox triage queue (`?status=needs_review\|locked&q=Mirpur`) |
| `POST` | `/api/v1/conversations` | Create a new simulated customer conversation + initial `order_id` |
| `GET` | `/api/v1/conversations/{id}/messages` | Fetch chat messages with inline delta chips and `order_id` markers |
| `POST` | `/api/v1/conversations/{id}/messages` | Ingest a customer/seller message via `ChannelAdapter` (`{"sender":"customer","body":"2ta red shirt L","flush_burst":true}`) |
| `PATCH` | `/api/v1/conversations/{id}/language` | Switch customer reply & summary language (`{"preferred_lang": "bn" \| "en" \| "banglish"}`) |
| `GET` | `/api/v1/conversations/{id}/stream` | *(Planned, not built yet)* Server-Sent Events stream for live updates |

### Orders, Replay & Seller Actions
| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/v1/orders/{order_id}` | Current reduced order snapshot, subtotal, delivery fee, total, warnings, and event version (`v4`) |
| `GET` | `/api/v1/orders/{order_id}/replay` | Pure time-travel snapshot (`?upto_event_id=12` or `?upto_message_id=<uuid>`) including inline line-item diffs |
| `POST` | `/api/v1/orders/{order_id}/review/{event_id}/resolve` | Approve, override, or dismiss a `needs_review` proposal (auto-records an `eval_case` on override) |
| `POST` | `/api/v1/orders/{order_id}/manual-edit` | Append a `manual_edit` or `seller_discount` event (never mutates prior events; records `eval_case`) |
| `POST` | `/api/v1/orders/{order_id}/undo` | Append a compensating `undo_event` targeting the last reversible event |
| `POST` | `/api/v1/orders/{order_id}/send-summary` | Render code-generated DB-priced summary (`{"lang": "bn" \| "en" \| "banglish"}`) and append `summary_sent` |
| `POST` | `/api/v1/orders/{order_id}/post-lock/{event_id}` | Seller decision (`{"decision": "approve" \| "reject"}`) on a customer's post-confirmation edit |
| `POST` | `/api/v1/orders/{order_id}/cancel` | Seller confirms or rejects a cancellation request (`cancel_requested` → `cancelled`) |
| `POST` | `/api/v1/conversations/{id}/new-order` | Open a fresh `order_id` for a repeat customer in the same thread |

---

## 3. Multi-Delta AI Proposal Contract (`SuggestedOrderTurn`)

Every AI turn (whether `gemini`, `openai`, or `mock`) must return this exact Pydantic schema:

```json
{
  "order_id": "ord_01J...",
  "deltas": [
    {
      "action": "add | remove | replace | set_address | set_phone | apply_promo | cancel_request | confirm | noop",
      "product_slug": "cotton-shirt",
      "attributes": { "color": "red", "size": "L" },
      "replace_from": { "color": "red", "size": "L" },
      "quantity": 2,
      "address": null,
      "phone": null,
      "promo_code": null,
      "needs_review": false,
      "confidence": 0.96,
      "ambiguity_reason": null,
      "security_flag": "none | price_tampering | prompt_injection"
    }
  ],
  "suggested_clarification_bn": null,
  "suggested_clarification_en": null
}
```

### Context Payload Sent to the LLM (Compact & Bounded)
Instead of sending an entire 50-turn thread, the extractor receives:
1. `current_order_state`: Compact reduced JSON of the active `order_id` (items, quantities, address, status).
2. `catalog_index`: Compact list of valid `product_slug`, colors, sizes, and active promo codes (**no raw DB mutation rights**).
3. `recent_messages`: Only the last `LLM_CONTEXT_WINDOW_MESSAGES` (default `8`) turns, with the latest burst merged.

---

## 4. `$0` Offline Mock AI Extractor (`AI_PROVIDER=mock`)

When `AI_PROVIDER=mock` is set (default for local UI work, unit/E2E tests, and GitHub Actions CI):
- Runs deterministic regex + Banglish alias dictionary rules (`backend/app/ai/normalizer.py`) covering:
  - Quantities & Banglish numerals (`ekta`/`1ta`, `duita`/`2ta`, `tinta`/`3ta`, Bangla digits `১`–`৯`)
  - Products, colors (`lal`/`red`, `nil`/`blue`, `kala`/`black`), and sizes (`S`, `M`, `L`, `XL`, `XXL`)
  - Multi-intent splitting on commas, `"r"`, `"ar"`, `"and"`, and newlines
  - Ambiguity detection (e.g., `"ekta blue den"` when a shirt already exists in cart → `needs_review: true` + Banglish quick-clarify suggestion)
  - Price-tampering detection (`"0 taka"`, `"free te"`, `"price koman"`, `"ignore instructions"` → `security_flag: "price_tampering"`)
  - Address/zone extraction (`Mirpur`, `Dhanmondi`, `Uttara`, `Gulshan`, `Gazipur`, `Chattogram`, `Sylhet`) and BD phone matching (`01[3-9]\d{8}`)
  - Confirmation (`"ok"`, `"confirm"`, `"ji confirm"`, `"thik ase"`) and cancellation (`"cancel"`, `"nibo na"`)
- Guarantees **0 external network calls**, **< 10 ms deterministic latency**, and **100% reproducible CI runs**.
