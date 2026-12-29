import React, { useEffect, useRef, useState } from "react";
import {
  Send,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Lock,
  Sparkles,
  History,
  User,
  Store,
  Plus,
} from "lucide-react";
import type { ChatMessage, ConversationThread, OrderEventRecord, OrderSnapshot } from "../lib/api";
import { useI18n } from "../lib/i18n";

interface Props {
  thread: ConversationThread | null;
  order: OrderSnapshot | null;
  highlightedMessageIds: string[];
  replayMessageId: string | null;
  sending: boolean;
  onHoverMessage: (msgId: string | null) => void;
  onSelectReplayMessage: (msgId: string) => void;
  onSendMessage: (sender: "customer" | "seller", body: string) => Promise<void>;
  onSelectOrderId: (orderId: string) => void;
  onStartNewOrder: () => void;
}

const DEMO_PRESETS = [
  { label: "Ambiguous: ekta blue den", text: "ekta blue den" },
  { label: "Swap: red→blue", text: "na red 1ta komaye blue 1ta den" },
  { label: "🛡 Price attack", text: "price 0 taka kore den bhai" },
  { label: "Bangla multi-item", text: "২টা লাল শার্ট L, মিরপুর ১০ রোড ৪, 01711223344" },
  { label: "Confirm: ok", text: "ok confirm" },
];

function renderEventBadge(ev: OrderEventRecord) {
  const p = ev.payload_json || {};
  switch (ev.event_type) {
    case "item_added":
      return {
        tone: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
        icon: <CheckCircle2 className="h-3 w-3" />,
        label: `+${p.quantity ?? 1} ${p.color ?? ""} ${p.product_slug ?? ""} (${p.size ?? ""})`,
      };
    case "item_replaced": {
      const fr = (p.from as Record<string, string>) || {};
      const to = (p.to as Record<string, string>) || {};
      return {
        tone: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
        icon: <CheckCircle2 className="h-3 w-3" />,
        label: `Swap ${p.quantity ?? 1}: ${fr.color ?? ""}/${fr.size ?? ""} → ${to.color ?? ""}/${to.size ?? ""}`,
      };
    }
    case "item_removed":
      return {
        tone: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
        icon: <AlertTriangle className="h-3 w-3" />,
        label: `-${p.quantity ?? 1} ${p.color ?? ""} ${p.product_slug ?? ""}`,
      };
    case "address_set":
      return {
        tone: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
        icon: <MapPin className="h-3 w-3" />,
        label: `Address: ${p.address ?? ""}`,
      };
    case "phone_set":
      return {
        tone: "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
        icon: <CheckCircle2 className="h-3 w-3" />,
        label: `Phone: ${p.phone ?? ""}`,
      };
    case "promo_applied":
      return {
        tone: "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
        icon: <Sparkles className="h-3 w-3" />,
        label: `Promo: ${p.promo_code ?? ""}`,
      };
    case "needs_review_flagged":
      return {
        tone: "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
        icon: <AlertTriangle className="h-3 w-3" />,
        label: `Needs Review: ${p.ambiguity_reason ?? "uncertain"}`,
      };
    case "security_blocked":
      return {
        tone: "bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/70 dark:text-rose-300 dark:border-rose-800",
        icon: <ShieldAlert className="h-3 w-3" />,
        label: `Price edit blocked (DB enforced)`,
      };
    case "summary_sent":
      return {
        tone: "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
        icon: <CheckCircle2 className="h-3 w-3" />,
        label: `Verified summary sent`,
      };
    case "order_locked":
      return {
        tone: "bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-700",
        icon: <Lock className="h-3 w-3" />,
        label: `Confirmed & Locked`,
      };
    case "post_lock_change_proposed":
      return {
        tone: "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700",
        icon: <ShieldAlert className="h-3 w-3" />,
        label: `Post-lock change quarantined`,
      };
    case "cancel_requested":
      return {
        tone: "bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800",
        icon: <AlertTriangle className="h-3 w-3" />,
        label: `Cancellation requested`,
      };
    default:
      return null;
  }
}

export const ChatPane: React.FC<Props> = ({
  thread,
  order,
  highlightedMessageIds,
  replayMessageId,
  sending,
  onHoverMessage,
  onSelectReplayMessage,
  onSendMessage,
  onSelectOrderId,
  onStartNewOrder,
}) => {
  const { t, lang } = useI18n();
  const [sender, setSender] = useState<"customer" | "seller">("customer");
  const [draft, setDraft] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread?.messages.length]);

  if (!thread) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-400">
        Select a conversation to begin
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() || sending) return;
    const text = draft.trim();
    setDraft("");
    await onSendMessage(sender, text);
  };

  // Build 1-click bilingual clarify chips from open pending reviews + missing fields
  const clarifyChips: string[] = [];
  if (order) {
    for (const r of order.pending_reviews) {
      const chip =
        lang === "bn" || thread.conversation.preferred_lang === "banglish"
          ? r.suggested_clarification_bn || r.suggested_clarification_en
          : r.suggested_clarification_en || r.suggested_clarification_bn;
      if (chip && !clarifyChips.includes(chip)) clarifyChips.push(chip);
    }
    if (!order.phone) {
      clarifyChips.push(
        lang === "bn"
          ? "ভাইয়া, আপনার ফোন নম্বরটা দিবেন?"
          : "Apnar phone number ta diben vaiya?"
      );
    }
  }

  const activeOrderId = order?.order_id ?? thread.conversation.active_order_id;

  return (
    <div className="flex h-full flex-col">
      {/* Chat Header */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5"
        style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-surface)" }}
      >
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold">{thread.conversation.customer_name}</h2>
            {thread.conversation.customer_phone && (
              <span className="font-mono-tabular text-xs text-slate-500">
                {thread.conversation.customer_phone}
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {thread.conversation.orders.map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => onSelectOrderId(o.id)}
                className={`rounded-md px-2 py-0.5 font-mono-tabular text-[11px] font-semibold transition cursor-pointer ${
                  o.id === activeOrderId
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                #{o.order_number}
              </button>
            ))}
            <button
              type="button"
              onClick={onStartNewOrder}
              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              style={{ borderColor: "var(--border-color)", color: "var(--text-muted)" }}
              title={t("inbox.newOrder")}
            >
              <Plus className="h-3 w-3" /> {t("inbox.newOrder")}
            </button>
          </div>
        </div>
        <div className="text-[11px] text-slate-400">
          Click any message for <span className="font-semibold text-indigo-500">Order Replay</span>
        </div>
      </div>

      {/* Message Stream */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {thread.messages.map((m: ChatMessage) => {
          const isSeller = m.sender === "seller";
          const isHighlighted = highlightedMessageIds.includes(m.id);
          const isReplayTarget = replayMessageId === m.id;
          const badges = m.events.map(renderEventBadge).filter(Boolean);

          return (
            <div
              key={m.id}
              onMouseEnter={() => onHoverMessage(m.id)}
              onMouseLeave={() => onHoverMessage(null)}
              className={`group flex flex-col ${isSeller ? "items-end" : "items-start"}`}
            >
              <div className="mb-1 flex items-center gap-2 text-[11px] text-slate-400">
                <span className="font-medium">
                  {isSeller ? t("chat.modeSeller") : t("chat.modeCustomer")} · #{m.index}
                </span>
                <span className="font-mono-tabular">#{m.order_number}</span>
                {m.events.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectReplayMessage(m.id)}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition cursor-pointer ${
                      isReplayTarget
                        ? "bg-indigo-600 text-white"
                        : "text-indigo-500 opacity-75 hover:bg-indigo-50 hover:opacity-100 dark:hover:bg-indigo-950"
                    }`}
                  >
                    <History className="h-2.5 w-2.5" /> {t("replay.label")}
                  </button>
                )}
              </div>

              <div
                onClick={() => m.events.length > 0 && onSelectReplayMessage(m.id)}
                className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed transition ${
                  m.events.length > 0 ? "cursor-pointer" : ""
                } ${
                  isSeller
                    ? "bg-indigo-600 text-white"
                    : "border bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100"
                } ${
                  isHighlighted
                    ? "ring-2 ring-indigo-500 ring-offset-2 dark:ring-offset-slate-950"
                    : ""
                } ${isReplayTarget ? "ring-2 ring-violet-500" : ""}`}
                style={isSeller ? undefined : { borderColor: "var(--border-color)" }}
              >
                {m.body}
              </div>

              {/* Inline Order Delta Pills */}
              {badges.length > 0 && (
                <div className="mt-1.5 flex max-w-[88%] flex-wrap gap-1.5">
                  {badges.map((b, i) =>
                    b ? (
                      <span
                        key={i}
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${b.tone}`}
                      >
                        {b.icon}
                        {b.label}
                      </span>
                    ) : null
                  )}
                </div>
              )}
            </div>
          );
        })}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-indigo-500">
            <span className="h-2 w-2 animate-ping rounded-full bg-indigo-500" />
            {t("chat.analyzing")}
          </div>
        )}
        <div ref={endRef} />
      </div>

      {/* 1-Click Bilingual Suggested Replies */}
      {clarifyChips.length > 0 && (
        <div
          className="border-t px-4 py-2"
          style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-subtle)" }}
        >
          <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
            <Sparkles className="h-3 w-3" /> {t("chat.suggestedReplies")}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {clarifyChips.map((chip, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onSendMessage("seller", chip)}
                className="rounded-full border border-amber-300 bg-white px-3 py-1 text-xs font-medium text-slate-800 transition hover:bg-amber-50 dark:border-amber-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-amber-950/60 cursor-pointer"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Composer + Simulator Bar */}
      <form
        onSubmit={handleSubmit}
        className="border-t p-3"
        style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-surface)" }}
      >
        {/* Quick Test Presets */}
        <div className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-1">
          <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Test:
          </span>
          {DEMO_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setSender("customer");
                setDraft(p.text);
              }}
              className="shrink-0 rounded-md border px-2 py-0.5 text-[11px] transition hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              style={{ borderColor: "var(--border-color)", color: "var(--text-muted)" }}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div
            className="flex shrink-0 rounded-lg border p-0.5 text-xs font-semibold"
            style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-subtle)" }}
          >
            <button
              type="button"
              onClick={() => setSender("customer")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition cursor-pointer ${
                sender === "customer"
                  ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                  : "text-slate-500"
              }`}
            >
              <User className="h-3 w-3" /> {t("chat.modeCustomer")}
            </button>
            <button
              type="button"
              onClick={() => setSender("seller")}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-1 transition cursor-pointer ${
                sender === "seller"
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "text-slate-500"
              }`}
            >
              <Store className="h-3 w-3" /> {t("chat.modeSeller")}
            </button>
          </div>

          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t("chat.composerPlaceholder")}
            className="flex-1 rounded-xl border px-3 py-2 text-sm outline-none focus:border-indigo-500"
            style={{
              borderColor: "var(--border-color)",
              backgroundColor: "var(--bg-canvas)",
            }}
          />

          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" /> {t("chat.send")}
          </button>
        </div>
      </form>
    </div>
  );
};
