import type { NavigationShortcut } from "../types/navigation";
import { getDefaultNavShortcuts, shortcutsMatch, shortcutFromEvent } from "../data/navigationShortcuts";

type Listener = () => void;
const listeners = new Set<Listener>();

let shortcuts: NavigationShortcut[] = loadFromStorage();

function loadFromStorage(): NavigationShortcut[] {
  const defaults = getDefaultNavShortcuts();
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem("nav-shortcuts") : null;
    if (raw) {
      const parsed = JSON.parse(raw) as NavigationShortcut[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        // Merge stored shortcuts with defaults so newly added shortcuts appear
        const byId = new Map(parsed.map((s) => [s.id, s]));
        for (const def of defaults) {
          if (!byId.has(def.id)) byId.set(def.id, def);
        }
        return defaults.map((d) => byId.get(d.id)!).concat(
          parsed.filter((s) => !defaults.some((d) => d.id === s.id))
        );
      }
    }
  } catch {
    // ignore parse errors
  }
  return defaults;
}

function save() {
  localStorage.setItem("nav-shortcuts", JSON.stringify(shortcuts));
}

function emit() { listeners.forEach(l => l()); }

export const navigationShortcutStore = {
  subscribe(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; },

  get shortcuts() { return shortcuts; },

  updateShortcut(id: string, updates: Partial<NavigationShortcut>) {
    shortcuts = shortcuts.map(s => s.id === id ? { ...s, ...updates } : s);
    save();
    emit();
  },

  resetToDefaults() {
    shortcuts = getDefaultNavShortcuts();
    save();
    emit();
  },

  matchShortcut(e: KeyboardEvent): NavigationShortcut | undefined {
    return shortcuts.find(s => s.key && shortcutsMatch(s, shortcutFromEvent(e)));
  },
};
