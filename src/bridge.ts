// JavaScript evaluated inside Obsidian (via `obsidian eval`), ported from docs/reference-bridge.ts.
//
// One payload handles both actions, so `open` re-runs the query and chooses result n in the same eval
// (stateless: no "result n of the last query" kept in Obsidian between calls).
// The payload always returns a JSON string: { results } | { result } | { error, ... }.

export const QSP_PLUGIN_ID = "darlal-switcher-plus";

const BRIDGE = String.raw`
(async () => {
  const ACTION = __ACTION__;
  const QUERY = __QUERY__;
  const INDEX = __INDEX__;
  const LIMIT = __LIMIT__;
  const PLUGIN_ID = __PLUGIN_ID__;
  const SWITCHER = __SWITCHER__;

  const state = (window.__obsidianQuickswitcherCli ??= { plugin: null, modal: null, creating: null, core: null });
  const CoreModal = app.internalPlugins.getPluginById("switcher")?.instance?.QuickSwitcherModal;
  if (!CoreModal) throw new Error("core Quick Switcher modal not found");

  let modal;
  if (SWITCHER === "core") {
    // The core switcher's modal works hidden without opening it, even with the core plugin disabled.
    // Recreated when the class changes (Obsidian reloaded the plugin).
    if (state.core?.constructor !== CoreModal) {
      state.core = new CoreModal(app, app.internalPlugins.getPluginById("switcher").instance.options ?? {});
    }
    modal = state.core;
  } else {
    // Hard requirement: Quick Switcher++ installed and enabled (plugins[] only holds enabled plugins).
    const plugin = app.plugins.plugins[PLUGIN_ID];
    if (!plugin) return JSON.stringify({ error: "QSP_NOT_INSTALLED", installed: !!app.plugins.manifests?.[PLUGIN_ID] });

    if (state.plugin !== plugin) {
      // First call, or the plugin was reloaded: the cached modal belongs to an old instance.
      state.plugin = plugin;
      state.modal = null;
      state.creating = null;
    }

    // Capture a Quick Switcher++ modal without showing it, once; reuse it across calls.
    if (!state.modal) {
      state.creating ??= (async () => {
        let captured = null;
        const origOpen = CoreModal.prototype.open;
        CoreModal.prototype.open = function () { captured = this; };
        try {
          await app.commands.executeCommandById(PLUGIN_ID + ":switcher-plus:open");
        } finally {
          CoreModal.prototype.open = origOpen;
        }
        if (!captured) throw new Error("could not create a Quick Switcher++ modal");
        captured.exMode.onOpen();
        return captured;
      })();
      try {
        state.modal = await state.creating;
      } finally {
        state.creating = null;
      }
    }
    modal = state.modal;
  }

  modal.inputEl.value = QUERY;
  const before = modal.chooser.values;
  try {
    modal.updateSuggestions();
    // QS++ headings mode debounces its suggestions (250 ms); flush it.
    modal.exMode?.debouncedGetSuggestions?.run?.();
  } catch (e) {
    // QS++ can throw while rendering a suggestion into the (hidden) list, after the values were set, e.g.
    // for a recent file outside the vault whose parent is null. Only rethrow if no new values were set,
    // so a previous query's values are never returned.
    if (modal.chooser.values === before) throw e;
  }
  // With no matches the core switcher leaves a null "create new note" placeholder: not a result.
  const values = (modal.chooser.values || []).filter(Boolean);

  const text = (el, sel) => el.querySelector(sel)?.textContent?.trim() ?? "";
  const describe = (v, i) => {
    const el = document.createElement("div");
    try { modal.renderSuggestion(v, el); } catch (e) {}
    const path = v.file?.path ?? "";
    let title = text(el, ".suggestion-title") || el.textContent.trim() || v.file?.basename || "";
    let note = text(el, ".suggestion-note");
    // The core switcher titles a nested file "Folder/name"; QS++ shows "name" with note "Folder/". Match QS++.
    const slash = path.lastIndexOf("/");
    if (SWITCHER === "core" && !note && slash > 0 && title === path.replace(/\.[^./]+$/, "")) {
      note = path.slice(0, slash + 1);
      title = title.slice(slash + 1);
    }
    return {
      index: i,
      type: String(v.type ?? ""),
      title,
      note,
      path,
      level: typeof v.item?.level === "number" ? v.item.level : null,
    };
  };

  if (ACTION === "open") {
    const v = values[INDEX];
    if (!v) return JSON.stringify({ error: "INDEX_OUT_OF_RANGE", index: INDEX, count: values.length });
    const result = describe(v, INDEX);
    await modal.onChooseSuggestion(v, new KeyboardEvent("keydown", { key: "Enter" }));
    return JSON.stringify({ result });
  }

  return JSON.stringify({ results: values.slice(0, LIMIT).map(describe) });
})()
`;

/** "plus": Quick Switcher++ (default). "core": Obsidian's built-in Quick Switcher. */
export type SwitcherKind = "plus" | "core";

export type BridgeRequest = { switcher?: SwitcherKind } & (
  | { action: "query"; query: string; limit: number }
  | { action: "open"; query: string; index: number }
);

/** Build the code for one request. Values are inserted only as JSON literals, in a single pass. */
export function bridgeCode(req: BridgeRequest): string {
  const values: Record<string, unknown> = {
    ACTION: req.action,
    QUERY: req.query,
    INDEX: req.action === "open" ? req.index : 0,
    LIMIT: req.action === "query" ? req.limit : 0,
    PLUGIN_ID: QSP_PLUGIN_ID,
    SWITCHER: req.switcher ?? "plus",
  };
  // One regex pass with a function replacer: "$&" in the query isn't expanded, and a query containing
  // "__INDEX__" can't be mistaken for a later placeholder.
  return BRIDGE.replace(/__(ACTION|QUERY|INDEX|LIMIT|PLUGIN_ID|SWITCHER)__/g, (_m, key: string) => JSON.stringify(values[key]));
}
