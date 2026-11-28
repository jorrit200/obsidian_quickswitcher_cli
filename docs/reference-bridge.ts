// Runs inside Obsidian via `obsidian eval`. __ACTION__ is "query" or "choose", __ARG__ the query string or result index.
const BRIDGE = String.raw`
(async () => {
  const ACTION = __ACTION__;
  const ARG = __ARG__;
  const state = (window.__vicinaeQsp ??= { modal: null, values: [] });

  if (ACTION === "choose") {
    const v = state.values[ARG];
    if (!state.modal || !v) return JSON.stringify({ error: "stale result, search again" });
    state.modal.onChooseSuggestion(v, new KeyboardEvent("keydown", { key: "Enter" }));
    return JSON.stringify({ ok: true });
  }

  // Capture a Quick Switcher++ modal without showing it.
  if (!state.modal) {
    const M = app.internalPlugins.getPluginById("switcher").instance.QuickSwitcherModal;
    const origOpen = M.prototype.open;
    M.prototype.open = function () { state.modal = this; };
    try {
      await app.commands.executeCommandById("darlal-switcher-plus:switcher-plus:open");
    } finally {
      M.prototype.open = origOpen;
    }
    if (!state.modal) return JSON.stringify({ error: "Quick Switcher++ not available" });
    state.modal.exMode.onOpen();
  }

  const modal = state.modal;
  modal.inputEl.value = ARG;
  modal.updateSuggestions();
  modal.exMode.debouncedGetSuggestions?.run?.();
  // With no matches the core switcher leaves a null "create new note" placeholder in the list.
  state.values = (modal.chooser.values || []).filter(Boolean).slice(0, 50);

  const text = (el, sel) => el.querySelector(sel)?.textContent?.trim() ?? "";
  const results = state.values.map((v, i) => {
    const el = document.createElement("div");
    try { modal.renderSuggestion(v, el); } catch (e) {}
    return {
      index: i,
      type: v.type,
      title: text(el, ".suggestion-title") || el.textContent.trim() || v.file?.basename || "",
      note: text(el, ".suggestion-note"),
      path: v.file?.path ?? "",
      level: v.item?.level ?? null,
    };
  });
  return JSON.stringify({ results });
})()
`;

export function bridgeCode(action: "query" | "choose", arg: string | number): string {
  // Function replacers so "$&" etc. in the query aren't treated as replacement patterns.
  return BRIDGE.replace("__ACTION__", () => JSON.stringify(action)).replace("__ARG__", () => JSON.stringify(arg));
}
