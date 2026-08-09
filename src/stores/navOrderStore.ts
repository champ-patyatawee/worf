import { NAV_TABS, getDefaultNavOrder } from "../data/navOrder";

type Listener = () => void;
const listeners = new Set<Listener>();

const VALID_IDS = new Set(NAV_TABS.map((t) => t.id));

let order: string[] = loadFromStorage();

function loadFromStorage(): string[] {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem("nav-order") : null;
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const result: string[] = [];
        const seen = new Set<string>();
        for (const id of parsed) {
          if (typeof id === "string" && VALID_IDS.has(id) && !seen.has(id)) {
            result.push(id);
            seen.add(id);
          }
        }
        for (const tab of NAV_TABS) {
          if (!seen.has(tab.id)) {
            result.push(tab.id);
            seen.add(tab.id);
          }
        }
        return result;
      }
    }
  } catch {
    // ignore parse errors
  }
  return getDefaultNavOrder();
}

function save() {
  localStorage.setItem("nav-order", JSON.stringify(order));
}

function emit() { listeners.forEach((l) => l()); }

export const navOrderStore = {
  subscribe(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; },

  get order() { return order; },

  moveTab(id: string, beforeId: string | null) {
    if (!VALID_IDS.has(id)) return;
    const rest = order.filter((x) => x !== id);
    if (beforeId === null) {
      order = [...rest, id];
    } else {
      const idx = rest.indexOf(beforeId);
      if (idx === -1) {
        order = [...rest, id];
      } else {
        order = [...rest.slice(0, idx), id, ...rest.slice(idx)];
      }
    }
    save();
    emit();
  },

  resetToDefaults() {
    order = getDefaultNavOrder();
    save();
    emit();
  },
};
