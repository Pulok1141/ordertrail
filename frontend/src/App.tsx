import React, { useCallback, useEffect, useState } from "react";
import {
  Search,
  Moon,
  Sun,
  Terminal,
  Plus,
  ShieldAlert,
  AlertTriangle,
  Lock,
  MessageSquare,
  ShoppingBag,
  Inbox,
  CheckCircle2,
  RotateCcw,
} from "lucide-react";
import {
  api,
  type AiConfig,
  type AiProviderName,
  type AnalyticsOverview,
  type CatalogResponse,
  type ConversationSummary,
  type ConversationThread,
  type OrderSnapshot,
} from "./lib/api";
import { useI18n, type ReplyLang } from "./lib/i18n";
import { LanguageSwitcher } from "./components/LanguageSwitcher";
import { ChatPane } from "./components/ChatPane";
import { OrderPane } from "./components/OrderPane";
import { CommandPalette } from "./components/CommandPalette";
import { AiInspectorDrawer } from "./components/AiInspectorDrawer";

export const App: React.FC = () => {
  const { t, toggleLang, formatBDT } = useI18n();

  const [dark, setDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem("ordertrail_theme") === "dark";
    } catch {
      return false;
    }
  });
  const [mobileTab, setMobileTab] = useState<"inbox" | "chat" | "order">("chat");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState("");
  const [newCustomerLang, setNewCustomerLang] = useState<ReplyLang>("banglish");

  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsOverview | null>(null);
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [thread, setThread] = useState<ConversationThread | null>(null);
  const [order, setOrder] = useState<OrderSnapshot | null>(null);
  const [replayMessageId, setReplayMessageId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; showUndo?: boolean } | null>(null);

  // Bidirectional Chat <-> Cart Hover Linkage
  const [hoveredMessageId, setHoveredMessageId] = useState<string | null>(null);
  const [hoveredItemMsgIds, setHoveredItemMsgIds] = useState<string[]>([]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("ordertrail_theme", dark ? "dark" : "light");
    } catch {
      // ignore
    }
  }, [dark]);

  const showToast = useCallback((text: string, showUndo = false) => {
    setToast({ text, showUndo });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(id);
  }, [toast]);

  const refreshConversations = useCallback(async () => {
    const [convRes, analyticsRes] = await Promise.all([
      api.listConversations(statusFilter, searchQuery),
      api.getAnalytics(),
    ]);
    setConversations(convRes.conversations);
    setAnalytics(analyticsRes);
    return convRes.conversations;
  }, [statusFilter, searchQuery]);

  const loadConversation = useCallback(async (convId: string, specificOrderId?: string) => {
    setReplayMessageId(null);
    const threadData = await api.getMessages(convId);
    setThread(threadData);
    const oid = specificOrderId || threadData.conversation.active_order_id;
    if (oid) {
      const snap = await api.getOrder(oid);
      setOrder(snap);
    }
  }, []);

  // Initial load
  useEffect(() => {
    (async () => {
      try {
        const [catRes, aiCfgRes, convs] = await Promise.all([
          api.getCatalog(),
          api.getAiConfig(),
          refreshConversations(),
        ]);
        setCatalog(catRes);
        setAiConfig(aiCfgRes);
        if (convs.length > 0 && !selectedConvId) {
          setSelectedConvId(convs[0].id);
          await loadConversation(convs[0].id);
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? `Cannot reach OrderTrail API (${err.message}). Start backend on port 8000.`
            : "Cannot reach OrderTrail API."
        );
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh inbox when filter/search changes
  useEffect(() => {
    refreshConversations().catch(() => {});
  }, [refreshConversations]);

  // Global Power-Seller Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((p) => !p);
        return;
      }
      if (e.altKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        toggleLang();
        return;
      }
      if (inInput) return;

      if (e.key.toLowerCase() === "i") {
        setInspectorOpen((o) => !o);
      } else if (e.key === "[" && order && order.timeline.length > 0) {
        const idx = order.timeline.findIndex((s) => s.event_id === order.current_event_id);
        if (idx > 0) {
          api
            .replayOrder(order.order_id, { upto_event_id: order.timeline[idx - 1].event_id })
            .then(setOrder);
        }
      } else if (e.key === "]" && order && order.timeline.length > 0) {
        const idx = order.timeline.findIndex((s) => s.event_id === order.current_event_id);
        if (idx >= 0 && idx < order.timeline.length - 1) {
          const next = order.timeline[idx + 1];
          if (next.version === order.total_events) {
            api.getOrder(order.order_id).then((snap) => {
              setOrder(snap);
              setReplayMessageId(null);
            });
          } else {
            api.replayOrder(order.order_id, { upto_event_id: next.event_id }).then(setOrder);
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleLang, order]);

  const handleSelectConversation = async (id: string) => {
    setSelectedConvId(id);
    setMobileTab("chat");
    await loadConversation(id);
  };

  const handleSendMessage = async (sender: "customer" | "seller", body: string) => {
    if (!selectedConvId) return;
    setSending(true);
    try {
      const res = await api.sendMessage(selectedConvId, sender, body);
      setReplayMessageId(null);
      setOrder(res.order);
      await loadConversation(selectedConvId, res.order.order_id);
      await refreshConversations();
      if (res.order.status === "confirmed_locked" && sender === "customer") {
        showToast(t("toast.orderLocked"));
      }
    } finally {
      setSending(false);
    }
  };

  const handleResolveReview = async (
    eventId: number,
    resolution: "add" | "replace" | "set_address" | "dismiss",
    data: Record<string, unknown>
  ) => {
    if (!order || !selectedConvId) return;
    const res = await api.resolveReview(order.order_id, eventId, resolution, data);
    setOrder(res.order);
    await refreshConversations();
    showToast(t("toast.savedAsEval", { id: res.eval_case_number }), true);
  };

  const handleManualEdit = async (payload: Record<string, unknown>) => {
    if (!order) return;
    const res = await api.manualEdit(order.order_id, payload);
    setOrder(res.order);
    await refreshConversations();
    showToast(t("toast.savedAsEval", { id: res.eval_case_number }), true);
  };

  const handleUndo = async () => {
    if (!order) return;
    const res = await api.undoOrder(order.order_id);
    setOrder(res.order);
    await refreshConversations();
    showToast("Undone cleanly via compensating event");
  };

  const handleSendSummary = async (rl: ReplyLang) => {
    if (!order || !selectedConvId) return;
    const res = await api.sendSummary(order.order_id, rl);
    setOrder(res.order);
    await loadConversation(selectedConvId, order.order_id);
    await refreshConversations();
  };

  const handleChangeReplyLang = async (rl: ReplyLang) => {
    if (!selectedConvId || !thread) return;
    await api.updateLanguage(selectedConvId, rl);
    setThread({
      ...thread,
      conversation: { ...thread.conversation, preferred_lang: rl },
    });
  };

  const handleCreateConversation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustomerName.trim()) return;
    const created = await api.createConversation(newCustomerName.trim(), newCustomerLang);
    setNewCustomerName("");
    setNewChatOpen(false);
    await refreshConversations();
    await handleSelectConversation(created.id);
  };

  const handleStartNewOrder = async () => {
    if (!selectedConvId) return;
    const res = await api.startNewOrder(selectedConvId);
    setOrder(res.order);
    await loadConversation(selectedConvId, res.order.order_id);
    await refreshConversations();
    showToast(`Started fresh order #${res.order.order_number}`);
  };

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      {/* Top Global Bar */}
      <header
        className="flex h-13 shrink-0 items-center justify-between gap-2 border-b px-3 lg:px-4"
        style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-surface)" }}
      >
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 font-bold text-white shadow-xs">
              OT
            </div>
            <div className="leading-tight">
              <div className="text-sm font-extrabold tracking-tight">{t("app.name")}</div>
              <div className="hidden text-[10px] font-medium text-slate-400 sm:block">
                Banglish · বাংলা · English Ledger
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="hidden items-center gap-2 rounded-xl border px-3 py-1.5 text-xs text-slate-400 transition hover:border-indigo-400 md:flex cursor-pointer"
            style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-subtle)" }}
          >
            <Search className="h-3.5 w-3.5" />
            <span>{t("app.searchPlaceholder")}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          {analytics && (
            <button
              type="button"
              onClick={() => setInspectorOpen((o) => !o)}
              className="hidden items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition hover:bg-slate-100 dark:hover:bg-slate-800 sm:inline-flex cursor-pointer"
              style={{ borderColor: "var(--border-color)" }}
              title="Toggle AI Inspector (I)"
            >
              <Terminal className="h-3.5 w-3.5 text-indigo-500" />
              <span className="font-mono-tabular">{analytics.ai_provider}</span>
              <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-mono-tabular text-[10px] text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                Eval #{analytics.eval_cases_captured}
              </span>
            </button>
          )}

          {/* 1-Click Bangla / English Switcher */}
          <LanguageSwitcher onSwitchToast={(msg) => showToast(msg)} />

          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className="rounded-lg border p-1.5 transition hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            style={{ borderColor: "var(--border-color)", color: "var(--text-muted)" }}
            title="Toggle theme"
          >
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {errorMsg && (
        <div className="bg-rose-600 px-4 py-2 text-center text-xs font-semibold text-white">
          {errorMsg}
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div
        className="grid grid-cols-3 border-b text-xs font-semibold lg:hidden"
        style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-surface)" }}
      >
        <button
          type="button"
          onClick={() => setMobileTab("inbox")}
          className={`flex items-center justify-center gap-1 py-2 ${
            mobileTab === "inbox" ? "border-b-2 border-indigo-600 text-indigo-600" : "text-slate-500"
          }`}
        >
          <Inbox className="h-3.5 w-3.5" /> {t("inbox.title")}
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("chat")}
          className={`flex items-center justify-center gap-1 py-2 ${
            mobileTab === "chat" ? "border-b-2 border-indigo-600 text-indigo-600" : "text-slate-500"
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5" /> Chat
        </button>
        <button
          type="button"
          onClick={() => setMobileTab("order")}
          className={`flex items-center justify-center gap-1 py-2 ${
            mobileTab === "order" ? "border-b-2 border-indigo-600 text-indigo-600" : "text-slate-500"
          }`}
        >
          <ShoppingBag className="h-3.5 w-3.5" />{" "}
          {order ? formatBDT(order.pricing.total_bdt) : "Order"}
        </button>
      </div>

      {/* 3-Pane Adaptive Cockpit */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Rail: Inbox & Smart Triage */}
        <aside
          className={`${
            mobileTab === "inbox" ? "flex w-full" : "hidden"
          } shrink-0 flex-col border-r lg:flex lg:w-72`}
          style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-surface)" }}
        >
          <div className="border-b p-3" style={{ borderColor: "var(--border-color)" }}>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                {t("inbox.title")}
              </span>
              <button
                type="button"
                onClick={() => setNewChatOpen(true)}
                className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-indigo-700 cursor-pointer"
              >
                <Plus className="h-3 w-3" /> New
              </button>
            </div>

            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("app.searchPlaceholder")}
              className="mb-2 w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none focus:border-indigo-500"
              style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-canvas)" }}
            />

            <div className="flex flex-wrap gap-1">
              {[
                { key: "all", label: t("inbox.tabs.all") },
                { key: "needs_review", label: t("inbox.tabs.needsReview") },
                { key: "awaiting_confirmation", label: t("inbox.tabs.awaitingOk") },
                { key: "confirmed_locked", label: t("inbox.tabs.locked") },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setStatusFilter(tab.key)}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    statusFilter === tab.key
                      ? "bg-indigo-600 text-white"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 divide-y overflow-y-auto" style={{ borderColor: "var(--border-color)" }}>
            {conversations.map((c) => {
              const active = c.id === selectedConvId;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => handleSelectConversation(c.id)}
                  className={`w-full p-3 text-left transition cursor-pointer ${
                    active
                      ? "bg-indigo-50/90 dark:bg-indigo-950/50"
                      : "hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-bold">{c.customer_name}</span>
                    <span className="font-mono-tabular shrink-0 text-xs font-bold">
                      {formatBDT(c.total_bdt)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-500">
                    <span className="font-mono-tabular">#{c.order_number}</span>
                    <span className="inline-flex items-center gap-1">
                      {c.pending_reviews_count > 0 && (
                        <AlertTriangle className="h-3 w-3 text-amber-500" />
                      )}
                      {c.security_blocks_count > 0 && (
                        <ShieldAlert className="h-3 w-3 text-rose-500" />
                      )}
                      {c.status === "confirmed_locked" && (
                        <Lock className="h-3 w-3 text-emerald-500" />
                      )}
                      {t(`status.${c.status}`)}
                    </span>
                  </div>
                  <div className="mt-1 truncate text-xs text-slate-400">
                    {c.last_message || c.address || "Empty thread"}
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Center Stage: Live Chat Thread */}
        <main
          className={`${
            mobileTab === "chat" ? "flex w-full" : "hidden"
          } min-w-0 flex-1 flex-col lg:flex`}
        >
          <ChatPane
            thread={thread}
            order={order}
            highlightedMessageIds={hoveredItemMsgIds}
            replayMessageId={replayMessageId}
            sending={sending}
            onHoverMessage={setHoveredMessageId}
            onSelectReplayMessage={async (msgId) => {
              if (!order) return;
              setReplayMessageId(msgId);
              const snap = await api.replayOrder(order.order_id, { upto_message_id: msgId });
              setOrder(snap);
              setMobileTab("order");
            }}
            onSendMessage={handleSendMessage}
            onSelectOrderId={async (oid) => {
              if (!selectedConvId) return;
              setReplayMessageId(null);
              const snap = await api.getOrder(oid);
              setOrder(snap);
            }}
            onStartNewOrder={handleStartNewOrder}
          />
        </main>

        {/* Right Stage: Live Order Sheet & Time-Travel Replay */}
        <section
          className={`${
            mobileTab === "order" ? "flex w-full" : "hidden"
          } shrink-0 flex-col lg:flex lg:w-[420px] xl:w-[440px]`}
        >
          <OrderPane
            order={order}
            catalog={catalog}
            replyLang={thread?.conversation.preferred_lang || "banglish"}
            hoveredMessageId={hoveredMessageId}
            onChangeReplyLang={handleChangeReplyLang}
            onHoverItemMessageIds={setHoveredItemMsgIds}
            onSelectReplayEvent={async (eventId) => {
              if (!order) return;
              const snap = await api.replayOrder(order.order_id, { upto_event_id: eventId });
              setOrder(snap);
            }}
            onBackToLive={async () => {
              if (!order) return;
              setReplayMessageId(null);
              const snap = await api.getOrder(order.order_id);
              setOrder(snap);
            }}
            onResolveReview={handleResolveReview}
            onManualEdit={handleManualEdit}
            onUndo={handleUndo}
            onSendSummary={handleSendSummary}
            onDecidePostLock={async (eventId, decision) => {
              if (!order) return;
              const res = await api.decidePostLock(order.order_id, eventId, decision);
              setOrder(res.order);
              await refreshConversations();
            }}
            onDecideCancel={async (decision) => {
              if (!order) return;
              const res = await api.decideCancel(order.order_id, decision);
              setOrder(res.order);
              await refreshConversations();
            }}
            onSendQuickClarify={(text) => handleSendMessage("seller", text)}
          />
        </section>
      </div>

      {/* Active Learning & Status Toast */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 flex items-center gap-3 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-2xl dark:bg-indigo-600">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          <span>{toast.text}</span>
          {toast.showUndo && (
            <button
              type="button"
              onClick={handleUndo}
              className="inline-flex items-center gap-1 rounded-md bg-white/15 px-2 py-0.5 font-bold hover:bg-white/25 cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" /> {t("order.undo")}
            </button>
          )}
        </div>
      )}

      {/* Command Palette & AI Inspector */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        conversations={conversations}
        onSelectConversation={handleSelectConversation}
        onToggleTheme={() => setDark((d) => !d)}
        onToggleInspector={() => setInspectorOpen((o) => !o)}
        onOpenNewChat={() => setNewChatOpen(true)}
      />

      <AiInspectorDrawer
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
        order={order}
        analytics={analytics}
        aiConfig={aiConfig}
        onUpdateAiConfig={async (provider: AiProviderName, model?: string) => {
          const updated = await api.updateAiConfig(provider, model);
          setAiConfig(updated);
          await refreshConversations();
          showToast(`AI model set to ${updated.provider} (${updated.model})`);
        }}
      />

      {/* New Customer Modal */}
      {newChatOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          onClick={() => setNewChatOpen(false)}
        >
          <form
            onSubmit={handleCreateConversation}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-3 rounded-2xl border p-5 shadow-2xl"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-color)" }}
          >
            <h3 className="text-base font-bold">New Customer Chat</h3>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                Customer Name (Synthetic)
              </label>
              <input
                autoFocus
                required
                value={newCustomerName}
                onChange={(e) => setNewCustomerName(e.target.value)}
                placeholder="e.g. Tariqul Islam / তানভীর"
                className="w-full rounded-xl border px-3 py-2 text-sm outline-none focus:border-indigo-500"
                style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-canvas)" }}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-500">
                {t("language.replyLanguage")}
              </label>
              <select
                value={newCustomerLang}
                onChange={(e) => setNewCustomerLang(e.target.value as ReplyLang)}
                className="w-full rounded-xl border px-3 py-2 text-sm outline-none"
                style={{ borderColor: "var(--border-color)", backgroundColor: "var(--bg-canvas)" }}
              >
                <option value="banglish">Banglish</option>
                <option value="bn">বাংলা (Bangla)</option>
                <option value="en">English</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewChatOpen(false)}
                className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-500 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer"
              >
                Create Chat
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
