import { invoke } from "@tauri-apps/api/core";

export interface ToolsState {
  notes: boolean;
  okrs: boolean;
  webSearch: boolean;
  projects: boolean;
}

const KEYS: Record<keyof ToolsState, string> = {
  notes: "tool_notes",
  okrs: "tool_okrs",
  webSearch: "tool_web_search",
  projects: "tool_projects",
};

const DEFAULTS: ToolsState = {
  notes: true,
  okrs: true,
  webSearch: false,
  projects: false,
};

type Listener = () => void;
const listeners = new Set<Listener>();

let state: ToolsState = { ...DEFAULTS };
let loaded = false;

function emit() { listeners.forEach((l) => l()); }
function subscribe(l: Listener) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
function getSnapshot() { return state; }

export const toolsStore = {
  subscribe,
  getSnapshot,

  get state() { return state; },
  get loaded() { return loaded; },

  async load() {
    try {
      const [notes, okrs, webSearch, projects] = await Promise.all([
        invoke<string | null>("get_setting", { key: KEYS.notes }),
        invoke<string | null>("get_setting", { key: KEYS.okrs }),
        invoke<string | null>("get_setting", { key: KEYS.webSearch }),
        invoke<string | null>("get_setting", { key: KEYS.projects }),
      ]);
      state = {
        notes: notes !== null ? notes === "true" : DEFAULTS.notes,
        okrs: okrs !== null ? okrs === "true" : DEFAULTS.okrs,
        webSearch: webSearch !== null ? webSearch === "true" : DEFAULTS.webSearch,
        projects: projects !== null ? projects === "true" : DEFAULTS.projects,
      };
    } catch (e) {
      console.warn("Failed to load tool settings, using defaults:", e);
      state = { ...DEFAULTS };
    }
    loaded = true;
    emit();
  },

  async setTool(tool: keyof ToolsState, value: boolean) {
    state = { ...state, [tool]: value };
    emit();
    try {
      await invoke("set_setting", { key: KEYS[tool], value: String(value) });
    } catch (e: any) {
      console.warn(`Failed to save tool setting "${tool}":`, e.message);
    }
  },

  async setTools(tools: Partial<ToolsState>) {
    state = { ...state, ...tools };
    emit();
    try {
      await Promise.all(
        Object.entries(tools).map(([tool, value]) =>
          invoke("set_setting", {
            key: KEYS[tool as keyof ToolsState],
            value: String(value),
          })
        )
      );
    } catch (e: any) {
      console.warn("Failed to save tool settings:", e.message);
    }
  },
};
