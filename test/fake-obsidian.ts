// A tiny fake of the Obsidian runtime surface the bridge uses, to run the real bridge payload in node:vm.
import vm from "node:vm";

export type FakeSuggestion = { type: string; title: string; note?: string; path?: string; level?: number } | null;

export type FakeOptions = {
  /** "enabled" (default), "disabled" (installed, not enabled) or "missing". */
  plugin?: "enabled" | "disabled" | "missing";
  /** Suggestions for a given input value. Default: none (the core switcher's [null] placeholder). */
  suggest?: (input: string) => FakeSuggestion[];
  /** Make renderSuggestion throw for this title (like QS++ does for a file whose parent is null). */
  renderThrowsFor?: string;
};

/** The core switcher's settings, as `app.internalPlugins.getPluginById("switcher").instance.options`. */
export const CORE_OPTIONS = { showExistingOnly: false, showAttachments: true, showAllFileTypes: false };

export class FakeObsidian {
  readonly inputs: string[] = [];
  readonly chosen: { title: string; key: string }[] = [];
  commandRuns = 0;
  openCalls = 0;
  /** Options passed to each directly constructed core modal (not QS++ modals). */
  readonly coreConstructed: unknown[] = [];
  plugin: object | null;
  manifests: Record<string, object>;
  readonly context: vm.Context;
  private readonly suggest: (input: string) => FakeSuggestion[];
  readonly origOpen: () => void;

  constructor(opts: FakeOptions = {}) {
    const state = opts.plugin ?? "enabled";
    this.plugin = state === "enabled" ? {} : null;
    this.manifests = state === "missing" ? {} : { "darlal-switcher-plus": { version: "6.2.0" } };
    this.suggest = opts.suggest ?? (() => [null]);
    const fake = this;

    // The core switcher's modal: no QS++ extras.
    class QuickSwitcherModal {
      inputEl = { value: "" };
      chooser: { values: FakeSuggestion[] } = { values: [] };
      constructor(_app?: unknown, options?: unknown) {
        if (new.target === QuickSwitcherModal) fake.coreConstructed.push(options);
      }
      open() {
        fake.openCalls++;
      }
      updateSuggestions() {
        fake.inputs.push(this.inputEl.value);
        // Shape like real suggestions: file/item objects; title/note are only read by renderSuggestion.
        this.chooser.values = fake.suggest(this.inputEl.value).map(
          (s) =>
            s && {
              ...s,
              file: s.path ? { path: s.path, basename: s.path.replace(/^.*\//, "").replace(/\.md$/, "") } : undefined,
              item: s.level != null ? { level: s.level } : undefined,
            },
        );
        // Like Obsidian's chooser: render every suggestion after setting the values.
        for (const v of this.chooser.values) if (v) this.renderSuggestion(v, new FakeElement());
      }
      renderSuggestion(v: NonNullable<FakeSuggestion>, el: FakeElement) {
        if (v.title === opts.renderThrowsFor) throw new TypeError("Cannot read properties of null (reading 'isRoot')");
        el.parts[".suggestion-title"] = v.title;
        if (v.note) el.parts[".suggestion-note"] = v.note;
        el.textContent = v.title + (v.note ?? "");
      }
      onChooseSuggestion(v: NonNullable<FakeSuggestion>, evt: { key: string }) {
        fake.chosen.push({ title: v.title, key: evt.key });
      }
    }
    this.origOpen = QuickSwitcherModal.prototype.open;

    // QS++ extends the core modal and adds its session state.
    class SwitcherPlusModal extends QuickSwitcherModal {
      exMode = {
        onOpen() {},
        debouncedGetSuggestions: { run() {} },
      };
    }

    class FakeElement {
      textContent = "";
      parts: Record<string, string> = {};
      querySelector(sel: string) {
        return sel in this.parts ? { textContent: this.parts[sel] } : null;
      }
    }

    const app = {
      plugins: {
        get plugins() {
          return fake.plugin ? { "darlal-switcher-plus": fake.plugin } : {};
        },
        get manifests() {
          return fake.manifests;
        },
      },
      internalPlugins: {
        getPluginById: (id: string) => (id === "switcher" ? { instance: { QuickSwitcherModal, options: CORE_OPTIONS } } : null),
      },
      commands: {
        executeCommandById: async (id: string) => {
          if (id !== "darlal-switcher-plus:switcher-plus:open" || !fake.plugin) return false;
          fake.commandRuns++;
          new SwitcherPlusModal({}, {}).open();
          return true;
        },
      },
    };

    const sandbox: Record<string, unknown> = {
      app,
      document: { createElement: () => new FakeElement() },
      KeyboardEvent: class {
        type: string;
        key: string;
        constructor(type: string, init: { key: string }) {
          this.type = type;
          this.key = init.key;
        }
      },
      JSON,
    };
    sandbox.window = sandbox;
    this.context = vm.createContext(sandbox);
    this.Modal = QuickSwitcherModal;
  }

  readonly Modal: { prototype: { open: () => void } };

  /** Evaluate code like `obsidian eval` and return the value (what follows "=> "). */
  async eval(code: string): Promise<string> {
    const value = await vm.runInContext(code, this.context);
    return String(value);
  }
}

/** Some realistic suggestions, for a query containing "proj". */
export function projectSuggestions(input: string): FakeSuggestion[] {
  if (!input.toLowerCase().includes("proj")) return [null];
  return [
    { type: "file", title: "Projects", note: "Templates/", path: "Templates/Projects.md" },
    null,
    { type: "headingsList", title: "project status", path: "Main.md", level: 1 },
    { type: "file", title: "todo", note: "Projects/", path: "Projects/todo.md" },
  ];
}
