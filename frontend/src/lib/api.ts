import type { ReplyLang } from "./i18n";

export interface CatalogVariant {
  id: string;
  sku: string;
  color: string;
  size: string;
  price_bdt: number;
  stock_qty: number;
}

export interface CatalogProduct {
  id: string;
  slug: string;
  name: string;
  name_bn: string;
  aliases: string[];
  variants: CatalogVariant[];
}

export interface PromoRule {
  code: string;
  rule_type: string;
  description: string;
  config_json: Record<string, unknown>;
}

export interface CatalogResponse {
  products: CatalogProduct[];
  promos: PromoRule[];
  delivery_fees: Record<string, number>;
}

export interface ConversationSummary {
  id: string;
  customer_name: string;
  customer_phone: string | null;
  preferred_lang: ReplyLang;
  active_order_id: string;
  order_number: string;
  orders_count: number;
  status: string;
  total_bdt: number;
  items_count: number;
  pending_reviews_count: number;
  security_blocks_count: number;
  post_lock_count: number;
  address: string | null;
  last_message: string;
  updated_at: string;
}

export interface OrderEventRecord {
  id: number;
  order_id: string;
  source_message_id: string | null;
  actor: string;
  event_type: string;
  payload_json: Record<string, unknown>;
  inspector_json?: Record<string, unknown> | null;
  created_at: string | null;
}

export interface ChatMessage {
  id: string;
  index: number;
  order_id: string;
  order_number: string;
  sender: "customer" | "seller" | "system";
  body: string;
  created_at: string;
  events: OrderEventRecord[];
}

export interface ConversationThread {
  conversation: {
    id: string;
    customer_name: string;
    customer_phone: string | null;
    preferred_lang: ReplyLang;
    active_order_id: string;
    orders: Array<{ id: string; order_number: string; status: string }>;
  };
  messages: ChatMessage[];
}

export interface OrderItem {
  sku: string;
  product_slug: string;
  product_name: string;
  product_name_bn: string;
  color: string;
  size: string;
  quantity: number;
  unit_price_bdt: number;
  line_total_bdt: number;
  stock_qty: number;
  stock_status: "in_stock" | "low_stock" | "out_of_stock";
  source_message_ids: string[];
}

export interface PendingReview {
  event_id: number;
  source_message_id: string | null;
  reason: string;
  raw_clause: string;
  proposal: Record<string, unknown>;
  suggested_clarification_bn: string | null;
  suggested_clarification_en: string | null;
}

export interface PostLockChange {
  event_id: number;
  source_message_id: string | null;
  raw_clause: string;
  deltas: Array<Record<string, unknown>>;
  created_at: string | null;
}

export interface TimelineEntry {
  version: number;
  event_id: number;
  source_message_id: string | null;
  event_type: string;
  actor: string;
  created_at: string | null;
  inspector?: Record<string, unknown> | null;
}

export interface OrderSnapshot {
  order_id: string;
  order_number: string;
  status: string;
  locked_at: string | null;
  items: OrderItem[];
  address: string | null;
  address_area: string | null;
  address_partial: boolean;
  phone: string | null;
  pricing: {
    subtotal_bdt: number;
    promo_code: string | null;
    promo_discount_bdt: number;
    seller_discount_bdt: number;
    discount_bdt: number;
    delivery_zone: "dhaka_inside" | "sub_dhaka" | "dhaka_outside";
    delivery_fee_bdt: number;
    total_bdt: number;
  };
  pending_reviews: PendingReview[];
  post_lock_changes: PostLockChange[];
  security_events: Array<{
    event_id: number;
    source_message_id: string | null;
    security_flag: string;
    raw_clause: string;
    created_at: string | null;
  }>;
  stock_warnings: Array<{
    sku: string;
    product_name: string;
    requested: number;
    available: number;
  }>;
  last_reversible_event_id: number | null;
  version: number;
  item_diffs: Record<
    string,
    {
      type: "added" | "qty_changed" | "removed";
      delta_qty?: number;
      from_qty?: number;
      to_qty?: number;
    }
  >;
  is_replay: boolean;
  events_behind_live: number;
  total_events: number;
  current_event_id: number | null;
  timeline: TimelineEntry[];
}

export interface AnalyticsOverview {
  ai_provider: string;
  ai_model?: string;
  total_orders: number;
  locked_orders: number;
  total_events: number;
  eval_cases_captured: number;
  security_blocks: number;
}

export type AiProviderName = "mock" | "gemini" | "openai" | "anthropic" | "ollama";

export interface AiConfig {
  provider: AiProviderName;
  model: string;
  available_models: Record<AiProviderName, string[]>;
  configured_keys: Record<AiProviderName, boolean>;
}

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || "";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json", ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(detail || `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const api = {
  getCatalog: () => request<CatalogResponse>("/api/v1/catalog/products"),
  listConversations: (status?: string, q?: string) => {
    const params = new URLSearchParams();
    if (status && status !== "all") params.set("status", status);
    if (q) params.set("q", q);
    const qs = params.toString();
    return request<{ conversations: ConversationSummary[] }>(
      `/api/v1/conversations${qs ? `?${qs}` : ""}`
    );
  },
  createConversation: (customer_name: string, preferred_lang: ReplyLang) =>
    request<{ id: string; active_order_id: string }>("/api/v1/conversations", {
      method: "POST",
      body: JSON.stringify({ customer_name, preferred_lang }),
    }),
  startNewOrder: (conversationId: string) =>
    request<{ order: OrderSnapshot }>(`/api/v1/conversations/${conversationId}/new-order`, {
      method: "POST",
    }),
  updateLanguage: (conversationId: string, preferred_lang: ReplyLang) =>
    request<{ id: string; preferred_lang: ReplyLang }>(
      `/api/v1/conversations/${conversationId}/language`,
      {
        method: "PATCH",
        body: JSON.stringify({ preferred_lang }),
      }
    ),
  getMessages: (conversationId: string) =>
    request<ConversationThread>(`/api/v1/conversations/${conversationId}/messages`),
  sendMessage: (conversationId: string, sender: "customer" | "seller", body: string) =>
    request<{ message: ChatMessage; events_created: OrderEventRecord[]; order: OrderSnapshot }>(
      `/api/v1/conversations/${conversationId}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ sender, body }),
      }
    ),
  getOrder: (orderId: string) => request<OrderSnapshot>(`/api/v1/orders/${orderId}`),
  replayOrder: (orderId: string, params: { upto_event_id?: number; upto_message_id?: string }) => {
    const qs = new URLSearchParams();
    if (params.upto_event_id !== undefined) qs.set("upto_event_id", String(params.upto_event_id));
    if (params.upto_message_id) qs.set("upto_message_id", params.upto_message_id);
    return request<OrderSnapshot>(`/api/v1/orders/${orderId}/replay?${qs.toString()}`);
  },
  resolveReview: (
    orderId: string,
    eventId: number,
    resolution: "add" | "replace" | "set_address" | "dismiss",
    data: Record<string, unknown>
  ) =>
    request<{ order: OrderSnapshot; eval_case_number: number }>(
      `/api/v1/orders/${orderId}/review/${eventId}/resolve`,
      {
        method: "POST",
        body: JSON.stringify({ resolution, data }),
      }
    ),
  manualEdit: (orderId: string, payload: Record<string, unknown>) =>
    request<{ order: OrderSnapshot; eval_case_number: number }>(
      `/api/v1/orders/${orderId}/manual-edit`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  undoOrder: (orderId: string) =>
    request<{ undone_event_id: number; order: OrderSnapshot }>(`/api/v1/orders/${orderId}/undo`, {
      method: "POST",
    }),
  sendSummary: (orderId: string, lang: ReplyLang) =>
    request<{ summary_text: string; order: OrderSnapshot }>(
      `/api/v1/orders/${orderId}/send-summary`,
      {
        method: "POST",
        body: JSON.stringify({ lang }),
      }
    ),
  decidePostLock: (orderId: string, eventId: number, decision: "approve" | "reject") =>
    request<{ order: OrderSnapshot }>(`/api/v1/orders/${orderId}/post-lock/${eventId}`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    }),
  decideCancel: (orderId: string, decision: "confirm" | "reject") =>
    request<{ order: OrderSnapshot }>(`/api/v1/orders/${orderId}/cancel`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    }),
  getAnalytics: () => request<AnalyticsOverview>("/api/v1/analytics/overview"),
  getAiConfig: () => request<AiConfig>("/api/v1/ai/config"),
  updateAiConfig: (provider: AiProviderName, model?: string) =>
    request<AiConfig>("/api/v1/ai/config", {
      method: "PATCH",
      body: JSON.stringify({ provider, model }),
    }),
};
