import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  History,
  Lock,
  MapPin,
  Minus,
  Phone,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  Tag,
  XCircle,
} from "lucide-react";
import type { CatalogResponse, OrderSnapshot } from "../lib/api";
import { useI18n, type ReplyLang } from "../lib/i18n";

interface Props {
  order: OrderSnapshot | null;
  catalog: CatalogResponse | null;
  replyLang: ReplyLang;
  hoveredMessageId: string | null;
  onChangeReplyLang: (lang: ReplyLang) => void;
  onHoverItemMessageIds: (ids: string[]) => void;
  onSelectReplayEvent: (eventId: number) => void;
  onBackToLive: () => void;
  onResolveReview: (
    eventId: number,
    resolution: "add" | "replace" | "set_address" | "dismiss",
    data: Record<string, unknown>
  ) => Promise<void>;
  onManualEdit: (payload: Record<string, unknown>) => Promise<void>;
  onUndo: () => Promise<void>;
  onSendSummary: (lang: ReplyLang) => Promise<void>;
  onDecidePostLock: (eventId: number, decision: "approve" | "reject") => Promise<void>;
  onDecideCancel: (decision: "confirm" | "reject") => Promise<void>;
  onSendQuickClarify: (text: string) => Promise<void>;
}

const STATUS_BADGE: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  needs_review: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  awaiting_confirmation: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300",
  confirmed_locked: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  post_lock_pending: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  cancel_requested: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  cancelled: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
};

export const OrderPane: React.FC<Props> = ({
  order,
  catalog,
  replyLang,
  hoveredMessageId,
  onChangeReplyLang,
  onHoverItemMessageIds,
  onSelectReplayEvent,
  onBackToLive,
  onResolveReview,
  onManualEdit,
  onUndo,
  onSendSummary,
  onDecidePostLock,
  onDecideCancel,
  onSendQuickClarify,
}) => {
  const { t, lang, formatBDT, formatNumber } = useI18n();
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [selectedSku, setSelectedSku] = useState("");
  const [editingAddress, setEditingAddress] = useState(false);
  const [addressDraft, setAddressDraft] = useState("");
  const [editingPhone, setEditingPhone] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState("");

  if (!order) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-slate-400">
        Loading live order...
      </div>
    );
  }

  const readOnly = order.is_replay;
  const allVariants = catalog?.products.flatMap((p) =>
    p.variants.map((v) => ({
      ...v,
      product_name: lang === "bn" && p.name_bn ? p.name_bn : p.name,
    }))
  ) ?? [];

  return (
    <div
      className={`flex h-full flex-col border-l transition-colors ${
        order.is_replay ? "bg-indigo-50/40 dark:bg-indigo-950/20" : ""
      }`}
      style={{
        borderColor: "var(--border-color)",
        backgroundColor: order.is_replay ? undefined : "var(--bg-surface)",
      }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between border-b px-4 py-2.5"
        style={{ borderColor: "var(--border-color)" }}
      >
        <div className="flex items-center gap-2">
          <span className="font-mono-tabular text-sm font-bold">#{order.order_number}</span>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
              STATUS_BADGE[order.status] || STATUS_BADGE.draft
            }`}
          >
            {order.status === "confirmed_locked" && <Lock className="mr-1 inline h-3 w-3" />}
            {t(`status.${order.status}`)}
          </span>
        </div>

        <button
          type="button"
          disabled={!order.last_reversible_event_id || readOnly}
          onClick={onUndo}
          className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800 cursor-pointer"
          style={{ borderColor: "var(--border-color)" }}
          title="Ctrl+Z"
        >
          <RotateCcw className="h-3 w-3" /> {t("order.undo")}
        </button>
      </div>

      {/* Time-Travel Replay Banner & Interactive Scrubber */}
      <div
        className="border-b px-4 py-2.5"
        style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-subtle)" }}
      >
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-indigo-600 dark:text-indigo-400">
            <History className="h-3.5 w-3.5" />
            {t("replay.label")} (v{formatNumber(order.version)} / v{formatNumber(order.total_events)})
          </span>
          {order.is_replay ? (
            <button
              type="button"
              onClick={onBackToLive}
              className="rounded-md bg-indigo-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-indigo-700 cursor-pointer"
            >
              {t("replay.backToLive")}
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-500" /> {t("app.liveMode")}
            </span>
          )}
        </div>

        {/* Scrubber Track */}
        {order.timeline.length > 0 && (
          <div className="flex items-center gap-1 overflow-x-auto py-1">
            {order.timeline.map((step) => {
              const active = step.event_id === order.current_event_id;
              return (
                <button
                  key={step.event_id}
                  type="button"
                  onClick={() =>
                    step.version === order.total_events
                      ? onBackToLive()
                      : onSelectReplayEvent(step.event_id)
                  }
                  className={`shrink-0 rounded-md px-2 py-0.5 font-mono-tabular text-[11px] font-semibold transition cursor-pointer ${
                    active
                      ? "bg-indigo-600 text-white shadow-xs"
                      : "bg-white text-slate-600 hover:bg-indigo-50 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                  title={`v${step.version}: ${step.event_type}`}
                >
                  v{step.version}
                </button>
              );
            })}
          </div>
        )}

        {order.is_replay && (
          <div className="mt-1.5 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-[11px] font-medium text-white">
            ⏱ {t("replay.banner", { index: order.version, behind: order.events_behind_live })} —{" "}
            {t("replay.readOnlyHint")}
          </div>
        )}
      </div>

      {/* Main Scrollable Order Body */}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {/* Security Shield Summary */}
        {order.security_events.length > 0 && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
            <div className="flex items-center gap-1.5 font-bold">
              <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400" />
              {t("chat.priceBlocked")} ({order.security_events.length})
            </div>
            <div className="mt-1 opacity-90">
              Latest blocked: &ldquo;{order.security_events[order.security_events.length - 1].raw_clause}&rdquo;
            </div>
          </div>
        )}

        {/* Needs Review Triage Cards */}
        {order.pending_reviews.map((rev) => {
          const prop = rev.proposal || {};
          const attrs = (prop.attributes as Record<string, string>) || {};
          const rf = (prop.replace_from as Record<string, string>) || {};
          const isAddOrSwap = rev.reason === "add_or_swap";

          return (
            <div
              key={rev.event_id}
              className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-700 dark:bg-amber-950/40"
            >
              <div className="flex items-center justify-between font-bold text-amber-800 dark:text-amber-300">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="h-4 w-4" /> {t("status.needs_review")} ({rev.reason})
                </span>
              </div>
              <p className="mt-1 text-slate-700 dark:text-slate-200">&ldquo;{rev.raw_clause}&rdquo;</p>

              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {isAddOrSwap && (
                  <>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() =>
                        onResolveReview(rev.event_id, "add", {
                          product_slug: prop.product_slug,
                          color: attrs.color,
                          size: attrs.size,
                          quantity: prop.quantity ?? 1,
                        })
                      }
                      className="rounded-lg bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                    >
                      + Add {String(prop.quantity ?? 1)} {attrs.color}
                    </button>
                    <button
                      type="button"
                      disabled={readOnly}
                      onClick={() =>
                        onResolveReview(rev.event_id, "replace", {
                          quantity: prop.quantity ?? 1,
                          from: {
                            product_slug: prop.product_slug,
                            color: rf.color,
                            size: rf.size,
                          },
                          to: {
                            product_slug: prop.product_slug,
                            color: attrs.color,
                            size: attrs.size,
                          },
                        })
                      }
                      className="rounded-lg bg-indigo-600 px-2.5 py-1 font-semibold text-white hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
                    >
                      Swap {rf.color} → {attrs.color}
                    </button>
                  </>
                )}

                {rev.suggested_clarification_bn && (
                  <button
                    type="button"
                    disabled={readOnly}
                    onClick={() =>
                      onSendQuickClarify(
                        replyLang === "en"
                          ? rev.suggested_clarification_en || rev.suggested_clarification_bn || ""
                          : rev.suggested_clarification_bn || ""
                      )
                    }
                    className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100 dark:bg-slate-900 dark:text-amber-200 cursor-pointer"
                  >
                    💬 Send Clarify Question
                  </button>
                )}

                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => onResolveReview(rev.event_id, "dismiss", {})}
                  className="rounded-lg px-2 py-1 text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          );
        })}

        {/* Post-Lock Change Gate Cards */}
        {order.post_lock_changes.map((pl) => (
          <div
            key={pl.event_id}
            className="rounded-xl border border-amber-400 bg-amber-50 p-3 text-xs dark:border-amber-700 dark:bg-amber-950/50"
          >
            <div className="flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
              <Lock className="h-4 w-4" /> {t("order.postLockTitle")}
            </div>
            <p className="mt-1 text-slate-700 dark:text-slate-200">&ldquo;{pl.raw_clause}&rdquo;</p>
            <div className="mt-2.5 flex gap-2">
              <button
                type="button"
                disabled={readOnly}
                onClick={() => onDecidePostLock(pl.event_id, "approve")}
                className="rounded-lg bg-emerald-600 px-3 py-1 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
              >
                {t("order.approveAndApply")}
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => onDecidePostLock(pl.event_id, "reject")}
                className="rounded-lg bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-700 disabled:opacity-40 cursor-pointer"
              >
                {t("order.declineAndReply")}
              </button>
            </div>
          </div>
        ))}

        {/* Cancellation Request Card */}
        {order.status === "cancel_requested" && (
          <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs dark:border-rose-800 dark:bg-rose-950/50">
            <div className="flex items-center gap-1.5 font-bold text-rose-800 dark:text-rose-200">
              <XCircle className="h-4 w-4" /> {t("order.cancelRequestTitle")}
            </div>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                disabled={readOnly}
                onClick={() => onDecideCancel("confirm")}
                className="rounded-lg bg-rose-600 px-3 py-1 font-semibold text-white hover:bg-rose-700 cursor-pointer"
              >
                {t("order.confirmCancel")}
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => onDecideCancel("reject")}
                className="rounded-lg border px-3 py-1 font-semibold hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
              >
                {t("order.keepOrder")}
              </button>
            </div>
          </div>
        )}

        {/* Line Items */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
              {t("order.items")} ({formatNumber(order.items.reduce((a, b) => a + b.quantity, 0))})
            </span>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => setShowAddPicker((s) => !s)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline disabled:opacity-40 dark:text-indigo-400 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" /> {t("order.addItem")}
            </button>
          </div>

          {showAddPicker && (
            <div
              className="mb-2.5 flex gap-1.5 rounded-xl border p-2"
              style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-subtle)" }}
            >
              <select
                value={selectedSku}
                onChange={(e) => setSelectedSku(e.target.value)}
                className="flex-1 rounded-lg border px-2 py-1 text-xs outline-none"
                style={{
                  borderColor: "var(--border-color)",
                  backgroundColor: "var(--bg-surface)",
                }}
              >
                <option value="">Select product variant...</option>
                {allVariants.map((v) => (
                  <option key={v.sku} value={v.sku}>
                    {v.product_name} ({v.color}, {v.size}) — ৳{v.price_bdt} [{v.stock_qty} left]
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedSku}
                onClick={async () => {
                  await onManualEdit({ op: "add_item", sku: selectedSku, quantity: 1 });
                  setSelectedSku("");
                  setShowAddPicker(false);
                }}
                className="rounded-lg bg-indigo-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
              >
                Add
              </button>
            </div>
          )}

          <div className="space-y-2">
            {order.items.length === 0 && (
              <div
                className="rounded-xl border border-dashed p-5 text-center text-xs text-slate-400"
                style={{ borderColor: "var(--border-color)" }}
              >
                No items yet — type a Banglish, Bangla, or English message on the left.
              </div>
            )}

            {order.items.map((item) => {
              const linkedToHoveredMsg =
                hoveredMessageId !== null && item.source_message_ids.includes(hoveredMessageId);
              const diff = order.item_diffs[item.sku];

              return (
                <div
                  key={item.sku}
                  onMouseEnter={() => onHoverItemMessageIds(item.source_message_ids)}
                  onMouseLeave={() => onHoverItemMessageIds([])}
                  className={`rounded-xl border p-3 transition ${
                    linkedToHoveredMsg
                      ? "border-indigo-500 ring-2 ring-indigo-500/30"
                      : ""
                  } ${diff ? "animate-diff-flash" : ""}`}
                  style={{
                    borderColor: linkedToHoveredMsg ? undefined : "var(--border-color)",
                    backgroundColor: "var(--bg-canvas)",
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                        <span>{lang === "bn" ? item.product_name_bn : item.product_name}</span>
                        {diff?.type === "added" && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                            +{diff.delta_qty} Added
                          </span>
                        )}
                        {diff?.type === "qty_changed" && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                            {diff.from_qty} → {diff.to_qty}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="capitalize">{item.color}</span>
                        <span>· Size {item.size}</span>
                        <span className="font-mono-tabular">{formatBDT(item.unit_price_bdt)} ea</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                            item.stock_status === "out_of_stock"
                              ? "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                              : item.stock_status === "low_stock"
                                ? "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300"
                                : "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                          }`}
                        >
                          {t("order.inStockLeft", { count: formatNumber(item.stock_qty) })}
                        </span>
                      </div>
                    </div>

                    <div className="text-right">
                      <div className="font-mono-tabular text-sm font-bold">
                        {formatBDT(item.line_total_bdt)}
                      </div>
                      <div className="mt-1 inline-flex items-center gap-1 rounded-lg border p-0.5"
                        style={{ borderColor: "var(--border-color)" }}
                      >
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() =>
                            onManualEdit({
                              op: "set_quantity",
                              sku: item.sku,
                              quantity: item.quantity - 1,
                            })
                          }
                          className="rounded p-0.5 hover:bg-slate-200 disabled:opacity-40 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="font-mono-tabular min-w-[20px] text-center text-xs font-bold">
                          {formatNumber(item.quantity)}
                        </span>
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() =>
                            onManualEdit({
                              op: "set_quantity",
                              sku: item.sku,
                              quantity: item.quantity + 1,
                            })
                          }
                          className="rounded p-0.5 hover:bg-slate-200 disabled:opacity-40 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>

                  {item.stock_status === "out_of_stock" && (
                    <div className="mt-2 flex items-center justify-between rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                      <span>
                        {t("order.outOfStockWarning", {
                          available: item.stock_qty,
                          requested: item.quantity,
                        })}
                      </span>
                      <button
                        type="button"
                        disabled={readOnly}
                        onClick={() =>
                          onManualEdit({
                            op: "set_quantity",
                            sku: item.sku,
                            quantity: item.stock_qty,
                          })
                        }
                        className="font-bold underline cursor-pointer"
                      >
                        Cap to {item.stock_qty}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Promo Pills */}
        {catalog && catalog.promos.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-500">
              <Tag className="h-3 w-3" /> Promos:
            </span>
            {catalog.promos.map((pr) => {
              const applied = order.pricing.promo_code === pr.code;
              return (
                <button
                  key={pr.code}
                  type="button"
                  disabled={readOnly}
                  onClick={() =>
                    onManualEdit({ op: "set_promo", promo_code: applied ? "" : pr.code })
                  }
                  className={`rounded-full border px-2.5 py-0.5 font-mono-tabular text-[11px] font-semibold transition cursor-pointer ${
                    applied
                      ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                      : "border-slate-300 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                  title={pr.description}
                >
                  {applied ? "✓ " : "+ "}
                  {pr.code}
                </button>
              );
            })}
          </div>
        )}

        {/* Delivery & Customer Info */}
        <div
          className="space-y-2 rounded-xl border p-3 text-xs"
          style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-canvas)" }}
        >
          <div className="font-bold uppercase tracking-wider text-slate-500">
            {t("order.deliveryCustomer")}
          </div>

          {/* Address */}
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-500" />
              {editingAddress ? (
                <div className="flex gap-1">
                  <input
                    value={addressDraft}
                    onChange={(e) => setAddressDraft(e.target.value)}
                    className="rounded border px-2 py-0.5 text-xs"
                    style={{ borderColor: "var(--border-color)" }}
                    placeholder="Mirpur 10, Road 4, House 12"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await onManualEdit({ op: "set_address", address: addressDraft });
                      setEditingAddress(false);
                    }}
                    className="rounded bg-indigo-600 px-2 py-0.5 font-semibold text-white cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              ) : (
                <span>
                  {order.address || "Not provided yet"}
                  {order.address_partial && (
                    <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                      Partial
                    </span>
                  )}
                </span>
              )}
            </div>
            {!editingAddress && !readOnly && (
              <button
                type="button"
                onClick={() => {
                  setAddressDraft(order.address || "");
                  setEditingAddress(true);
                }}
                className="text-indigo-500 hover:underline cursor-pointer"
              >
                {t("order.edit")}
              </button>
            )}
          </div>

          {/* Phone */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Phone className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
              {editingPhone ? (
                <div className="flex gap-1">
                  <input
                    value={phoneDraft}
                    onChange={(e) => setPhoneDraft(e.target.value)}
                    className="rounded border px-2 py-0.5 font-mono-tabular text-xs"
                    style={{ borderColor: "var(--border-color)" }}
                    placeholder="01711223344"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      await onManualEdit({ op: "set_phone", phone: phoneDraft });
                      setEditingPhone(false);
                    }}
                    className="rounded bg-indigo-600 px-2 py-0.5 font-semibold text-white cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              ) : (
                <span className="font-mono-tabular">
                  {order.phone || <span className="text-amber-600">{t("order.missingPhone")}</span>}
                </span>
              )}
            </div>
            {!editingPhone && !readOnly && (
              <button
                type="button"
                onClick={() => {
                  setPhoneDraft(order.phone || "");
                  setEditingPhone(true);
                }}
                className="text-indigo-500 hover:underline cursor-pointer"
              >
                {order.phone ? t("order.edit") : t("order.askPhone")}
              </button>
            )}
          </div>

          {/* Delivery Zone Selector */}
          <div className="grid grid-cols-3 gap-1 pt-1">
            {(["dhaka_inside", "sub_dhaka", "dhaka_outside"] as const).map((zone) => {
              const active = order.pricing.delivery_zone === zone;
              const fee = catalog?.delivery_fees[zone] ?? (zone === "dhaka_inside" ? 60 : zone === "sub_dhaka" ? 100 : 120);
              return (
                <button
                  key={zone}
                  type="button"
                  disabled={readOnly}
                  onClick={() => onManualEdit({ op: "set_delivery_zone", delivery_zone: zone })}
                  className={`rounded-lg border px-2 py-1 text-center text-[11px] font-semibold transition cursor-pointer ${
                    active
                      ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                      : "hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                  style={active ? undefined : { borderColor: "var(--border-color)" }}
                >
                  <div>{t(`order.zones.${zone}`)}</div>
                  <div className="font-mono-tabular text-[10px] opacity-80">{formatBDT(fee)}</div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Pricing & Summary Action Footer */}
      <div
        className="border-t p-4"
        style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-surface)" }}
      >
        <div className="space-y-1 text-xs">
          <div className="flex justify-between text-slate-500">
            <span>{t("order.subtotal")}</span>
            <span className="font-mono-tabular">{formatBDT(order.pricing.subtotal_bdt)}</span>
          </div>
          {order.pricing.discount_bdt > 0 && (
            <div className="flex justify-between font-medium text-emerald-600 dark:text-emerald-400">
              <span>
                {t("order.discount")}{" "}
                {order.pricing.promo_code ? `(${order.pricing.promo_code})` : ""}
              </span>
              <span className="font-mono-tabular">-{formatBDT(order.pricing.discount_bdt)}</span>
            </div>
          )}
          <div className="flex justify-between text-slate-500">
            <span>
              {t("order.deliveryCharge")} ({t(`order.zones.${order.pricing.delivery_zone}`)})
            </span>
            <span className="font-mono-tabular">{formatBDT(order.pricing.delivery_fee_bdt)}</span>
          </div>
          <div
            className="flex justify-between border-t pt-2 text-base font-bold"
            style={{ borderColor: "var(--border-color)" }}
          >
            <span>{t("order.total")}</span>
            <span className="font-mono-tabular">{formatBDT(order.pricing.total_bdt)}</span>
          </div>
        </div>

        {/* Customer Reply Language Selector + Send Verified Summary */}
        <div className="mt-3 space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500">{t("language.replyLanguage")}:</span>
            <div
              className="flex rounded-lg border p-0.5 font-semibold"
              style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-subtle)" }}
            >
              {(["banglish", "bn", "en"] as const).map((rl) => (
                <button
                  key={rl}
                  type="button"
                  onClick={() => onChangeReplyLang(rl)}
                  className={`rounded-md px-2 py-0.5 transition cursor-pointer ${
                    replyLang === rl ? "bg-indigo-600 text-white" : "text-slate-500"
                  }`}
                >
                  {t(`language.options.${rl}`)}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            disabled={readOnly || order.items.length === 0 || order.status === "cancelled"}
            onClick={() => onSendSummary(replyLang)}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
          >
            {order.status === "confirmed_locked" ? (
              <>
                <CheckCircle2 className="h-4 w-4" /> {t("status.confirmed_locked")}
              </>
            ) : (
              <>
                <Send className="h-4 w-4" /> {t("order.sendVerifiedSummary")}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
