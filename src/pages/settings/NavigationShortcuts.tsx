import { useState, useEffect, useRef, useCallback } from "react";
import { LayoutDashboard, StickyNote, LayoutGrid, Bot, Terminal, Settings, CalendarDays, GripVertical } from "lucide-react";
import { navigationShortcutStore } from "../../stores/navigationShortcutStore";
import { KeyRecorder } from "../../components/common/KeyRecorder";
import type { NavigationShortcut } from "../../types/navigation";
import { NAV_TABS } from "../../data/navOrder";
import { navOrderStore } from "../../stores/navOrderStore";

const ICON_MAP: Record<string, React.ComponentType<any>> = {
  dashboard: LayoutDashboard,
  notes: StickyNote,
  projects: LayoutGrid,
  calendar: CalendarDays,
  "ai-chat": Bot,
  terminal: Terminal,
  settings: Settings,
};

// ── Pointer-event drag state (mirrors NoteSidebar/KanbanTaskCard pattern) ──
const dragState = {
  dragId: null as string | null,
  isDragging: false,
};

export function NavigationShortcuts() {
  const [, forceUpdate] = useState(0);
  const shortcuts = navigationShortcutStore.shortcuts;
  const [overId, setOverId] = useState<string | null>(null);
  const overIdRef = useRef<string | null>(null);
  const setOverIdRef = useRef(setOverId);
  setOverIdRef.current = setOverId;

  useEffect(() => {
    const unsubShortcuts = navigationShortcutStore.subscribe(() => forceUpdate(n => n + 1));
    const unsubNavOrder = navOrderStore.subscribe(() => forceUpdate(n => n + 1));
    return () => {
      unsubShortcuts();
      unsubNavOrder();
    };
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent, tabId: string) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, textarea")) return;
    dragState.dragId = tabId;
    dragState.isDragging = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    (e.currentTarget as HTMLElement).style.cursor = "grabbing";
  }, []);

  const handleGlobalPointerMove = useCallback((e: PointerEvent) => {
    if (!dragState.isDragging) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el) return;
    const row = (el as HTMLElement).closest("[data-nav-order-id]") as HTMLElement | null;
    const targetId = row ? row.getAttribute("data-nav-order-id") : null;
    overIdRef.current = targetId;
    setOverIdRef.current(targetId);
  }, []);

  const handleGlobalPointerUp = useCallback(() => {
    if (!dragState.isDragging) return;
    const dragId = dragState.dragId;
    dragState.dragId = null;
    dragState.isDragging = false;
    const targetId = overIdRef.current;
    overIdRef.current = null;
    setOverIdRef.current(null);
    if (dragId && targetId && targetId !== dragId) {
      navOrderStore.moveTab(dragId, targetId);
    }
  }, []);

  useEffect(() => {
    document.addEventListener("pointermove", handleGlobalPointerMove);
    document.addEventListener("pointerup", handleGlobalPointerUp);
    return () => {
      document.removeEventListener("pointermove", handleGlobalPointerMove);
      document.removeEventListener("pointerup", handleGlobalPointerUp);
      dragState.dragId = null;
      dragState.isDragging = false;
    };
  }, [handleGlobalPointerMove, handleGlobalPointerUp]);

  const orderIdx = new Map(navOrderStore.order.map((id, i) => [id, i]));
  const orderedTabs = [...NAV_TABS].sort((a, b) => {
    const ai = orderIdx.has(a.id) ? orderIdx.get(a.id)! : Number.MAX_SAFE_INTEGER;
    const bi = orderIdx.has(b.id) ? orderIdx.get(b.id)! : Number.MAX_SAFE_INTEGER;
    return ai - bi;
  });

  return (
    <div className="p-6">
      <h1 className="text-lg font-bold mb-1" style={{ color: "var(--color-text-primary)" }}>
        Navigation Shortcuts
      </h1>
      <p className="text-sm mb-6" style={{ color: "var(--color-text-tertiary)" }}>
        Set keyboard shortcuts to quickly switch between pages
      </p>

      <div
        className="rounded-[var(--radius-lg)] border-2 overflow-hidden max-w-xl"
        style={{
          backgroundColor: "var(--color-bg-primary)",
          borderColor: "var(--color-border-primary)",
          boxShadow: "var(--shadow-card)",
        }}
      >
        {shortcuts.map((shortcut) => {
          const Icon = ICON_MAP[shortcut.id];
          return (
            <div
              key={shortcut.id}
              className="flex items-center justify-between px-4 py-3 border-b-2 last:border-b-0"
              style={{ borderColor: "var(--color-border-primary)" }}
            >
              <div className="flex items-center gap-3">
                {Icon && <Icon className="w-4 h-4" style={{ color: "var(--color-text-secondary)" }} />}
                <span className="text-sm font-medium" style={{ color: "var(--color-text-primary)" }}>
                  {shortcut.label}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <KeyRecorder
                  shortcut={shortcut}
                  onRecord={(updates) => navigationShortcutStore.updateShortcut(shortcut.id, updates)}
                />
                <button
                  onClick={() => navigationShortcutStore.updateShortcut(shortcut.id, { key: null, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false })}
                  className="p-1 rounded hover:opacity-70 transition-opacity"
                  style={{ color: "var(--color-text-tertiary)" }}
                  aria-label={`Disable shortcut for ${shortcut.label}`}
                  title="Disable"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <button
        onClick={() => navigationShortcutStore.resetToDefaults()}
        className="mt-4 px-4 py-2 text-sm font-medium rounded-[var(--radius-md)] border-2 transition-all"
        style={{
          backgroundColor: "var(--color-bg-secondary)",
          borderColor: "var(--color-border-primary)",
          color: "var(--color-text-secondary)",
          boxShadow: "var(--shadow-sm)",
        }}
      >
        Reset to Defaults
      </button>

      <div
        className="rounded-[var(--radius-lg)] border-2 overflow-hidden max-w-xl mt-6"
        style={{
          backgroundColor: "var(--color-bg-primary)",
          borderColor: "var(--color-border-primary)",
          boxShadow: "var(--shadow-card)",
        }}
      >
        <div className="px-4 py-3 border-b-2" style={{ borderColor: "var(--color-border-primary)" }}>
          <h2 className="text-sm font-bold" style={{ color: "var(--color-text-primary)" }}>
            Icon Order
          </h2>
          <p className="text-xs mt-1" style={{ color: "var(--color-text-tertiary)" }}>
            Drag to reorder the sidebar navigation icons
          </p>
        </div>
        {orderedTabs.map((tab) => {
          const Icon = tab.icon;
          const isOver = overId === tab.id;
          return (
            <div
              key={tab.id}
              data-nav-order-id={tab.id}
              onPointerDown={(e) => handlePointerDown(e, tab.id)}
              className="flex items-center gap-3 px-4 py-3 border-b-2 last:border-b-0 cursor-grab select-none"
              style={{
                borderColor: "var(--color-border-primary)",
                backgroundColor: isOver ? "var(--color-accent-subtle)" : undefined,
                boxShadow: isOver ? "inset 0 3px 0 0 var(--color-accent-primary)" : undefined,
              }}
            >
              <GripVertical className="w-4 h-4 flex-shrink-0" style={{ color: "var(--color-text-tertiary)" }} />
              <span className="flex" style={{ color: "var(--color-text-secondary)" }}>
                <Icon className="w-4 h-4" />
              </span>
              <span className="text-sm font-medium" style={{ color: "var(--color-text-primary)" }}>
                {tab.label}
              </span>
            </div>
          );
        })}
      </div>

      <button
        onClick={() => navOrderStore.resetToDefaults()}
        className="mt-4 px-4 py-2 text-sm font-medium rounded-[var(--radius-md)] border-2 transition-all"
        style={{
          backgroundColor: "var(--color-bg-secondary)",
          borderColor: "var(--color-border-primary)",
          color: "var(--color-text-secondary)",
          boxShadow: "var(--shadow-sm)",
        }}
      >
        Reset to Defaults
      </button>
    </div>
  );
}
