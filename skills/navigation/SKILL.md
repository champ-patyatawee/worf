---
name: navigation
description: Customizable sidebar navigation — single-source-of-truth nav tabs, persisted icon order with pointer-event drag-and-drop reordering, and keyboard shortcuts
license: MIT
compatibility: opencode
metadata:
  audience: developers
---

## What I do
- Build and maintain the **customizable navigation system** — the sidebar icon tabs, their user-configurable order, and the keyboard shortcuts that jump between pages
- Maintain the single source of truth for nav tabs (`src/data/navOrder.ts`) and default shortcuts (`src/data/navigationShortcuts.ts`)
- Implement the persisted **icon order store** and the **shortcut store** (custom pub/sub, no external state library)
- Implement **drag-and-drop reordering** with the app's established **pointer-event drag system** — never native HTML5 DnD (broken in Tauri's WKWebView)

## When to use me
Use when adding, removing, or reordering sidebar navigation tabs; building the icon-order settings UI; wiring navigation keyboard shortcuts; or implementing ANY drag-and-drop reorder in this app (sidebar icons, notes/folders, kanban cards). Invoke this skill whenever `src/data/navOrder.ts`, `src/stores/navOrderStore.ts`, `src/data/navigationShortcuts.ts`, `src/stores/navigationShortcutStore.ts`, `src/types/navigation.ts`, `src/components/layout/IconSidebar.tsx`, or the settings page `src/pages/settings/NavigationShortcuts.tsx` are involved.

## Architecture

### Key Files

| File | Role |
|---|---|
| `src/data/navOrder.ts` | **Single source of truth.** `NAV_TABS` (id, label, lucide icon, path), `DEFAULT_NAV_ORDER`, `getDefaultNavOrder()` |
| `src/stores/navOrderStore.ts` | Pub/sub store: order persisted to `localStorage("nav-order")`, `moveTab(id, beforeId)`, `resetToDefaults()` |
| `src/types/navigation.ts` | `NavigationShortcut` type; the `id` union lists every shortcut-able tab |
| `src/data/navigationShortcuts.ts` | `DEFAULT_NAV_SHORTCUTS`, `getDefaultNavShortcuts()`, `formatShortcut()`, `shortcutFromEvent()`, `shortcutsMatch()` |
| `src/stores/navigationShortcutStore.ts` | Pub/sub store: shortcuts persisted to `localStorage("nav-shortcuts")`, merges stored values with defaults |
| `src/components/layout/IconSidebar.tsx` | Left 64px sidebar; sorts `NAV_TABS` by store order; Terminal + Settings stay pinned (not in `NAV_TABS`) |
| `src/pages/settings/NavigationShortcuts.tsx` | Settings UI: keyboard shortcut rows + "Icon Order" draggable list |

### `navOrder.ts` — single source of truth
```typescript
export interface NavTabMeta { id: string; label: string; icon: ComponentType<{ className?: string }>; path: string; }

export const NAV_TABS: NavTabMeta[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, path: "/" },
  { id: "notes",     label: "Notes",     icon: StickyNote,      path: "/notes" },
  { id: "projects",  label: "Projects",  icon: Columns3,        path: "/project" },
  { id: "okr",       label: "OKRs",      icon: Target,          path: "/okr" },
  { id: "calendar",  label: "Calendar",  icon: CalendarDays,    path: "/calendar" },
  { id: "ai-chat",   label: "AI Chat",   icon: Bot,             path: "/ai-chat" },
];
export const DEFAULT_NAV_ORDER = NAV_TABS.map((t) => t.id);
export function getDefaultNavOrder(): string[] { return [...DEFAULT_NAV_ORDER]; }
```
Icons are **lucide-react only** (see `skills/icon-conventions`). Terminal and Settings are intentionally **not** in `NAV_TABS` — they stay pinned at the bottom of the sidebar.

### `navOrderStore.ts` — persisted order with validation + merge
```typescript
const VALID_IDS = new Set(NAV_TABS.map((t) => t.id));
let order: string[] = loadFromStorage();

function loadFromStorage(): string[] {
  // 1. try/catch around JSON.parse — corrupt storage must never crash the app
  // 2. if Array: keep only string ids that are VALID_IDS and not already seen (dedupe)
  // 3. append every NAV_TABS id not yet present  ← NEW TABS NEVER DISAPPEAR
  // 4. fall back to getDefaultNavOrder() on any failure
}

export const navOrderStore = {
  subscribe(l) { /* add/remove from Set<Listener>, return unsubscribe */ },
  get order() { return order; },
  moveTab(id: string, beforeId: string | null) {
    if (!VALID_IDS.has(id)) return;
    const rest = order.filter((x) => x !== id);
    const idx = beforeId === null ? -1 : rest.indexOf(beforeId);
    order = idx === -1 ? [...rest, id] : [...rest.slice(0, idx), id, ...rest.slice(idx)];
    save(); emit();
  },
  resetToDefaults() { order = getDefaultNavOrder(); save(); emit(); },
};
```

### `IconSidebar.tsx` — consuming the order
```typescript
const orderIdx = new Map(navOrderStore.order.map((id, i) => [id, i]));
const orderedTabs = [...NAV_TABS].sort((a, b) =>
  (orderIdx.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (orderIdx.get(b.id) ?? Number.MAX_SAFE_INTEGER));
// unknown ids sort to the END (MAX_SAFE_INTEGER) — stale storage can't break rendering
```
Subscribe in a `useEffect` and `forceUpdate` on change (pub/sub pattern — no Zustand/Redux). Active tab detection: `path.startsWith("/notes") → "notes"`, `path.startsWith("/project") || path.startsWith("/projects") → "projects"`, `path.startsWith("/calendar") → "calendar"`, etc.

## Drag-and-Drop Reordering (pointer-event system)

**CRITICAL: Native HTML5 drag-and-drop does NOT work in Tauri's WKWebView.** `e.dataTransfer.getData()` returns an **empty string** on `drop`, so the reorder silently never happens. The app's established pattern is a **pointer-event drag system** (same as `NoteSidebar` and `KanbanTaskCard`). Always use it.

### The pattern (from `NavigationShortcuts.tsx` "Icon Order" card)
```typescript
const dragState = { dragId: null as string | null, isDragging: false };  // module-level

const handlePointerDown = (e: React.PointerEvent, tabId: string) => {
  if (e.button !== 0) return;
  if ((e.target as HTMLElement).closest("button, input, textarea")) return; // don't hijack clicks
  dragState.dragId = tabId;
  dragState.isDragging = true;
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);  // required
};

const handleGlobalPointerMove = (e: PointerEvent) => {
  if (!dragState.isDragging) return;
  const el = document.elementFromPoint(e.clientX, e.clientY);
  if (!el) return;
  const row = (el as HTMLElement).closest("[data-nav-order-id]") as HTMLElement | null;
  const targetId = row ? row.getAttribute("data-nav-order-id") : null;
  overIdRef.current = targetId;          // ref + state both updated
  setOverId(targetId);                   // state drives visual feedback
};

const handleGlobalPointerUp = () => {
  if (!dragState.isDragging) return;
  const dragId = dragState.dragId;
  dragState.dragId = null; dragState.isDragging = false;
  const targetId = overIdRef.current;
  overIdRef.current = null; setOverId(null);
  if (dragId && targetId && targetId !== dragId) navOrderStore.moveTab(dragId, targetId);
};

useEffect(() => {
  document.addEventListener("pointermove", handleGlobalPointerMove);
  document.addEventListener("pointerup", handleGlobalPointerUp);
  return () => {
    document.removeEventListener("pointermove", handleGlobalPointerMove);
    document.removeEventListener("pointerup", handleGlobalPointerUp);
    dragState.dragId = null; dragState.isDragging = false;  // cleanup on unmount
  };
}, [...]);
```

### Row markup + visual feedback
```tsx
<div
  key={tab.id}
  data-nav-order-id={tab.id}                       // drop-target hook for closest()
  onPointerDown={(e) => handlePointerDown(e, tab.id)}
  className="flex items-center gap-3 px-4 py-3 cursor-grab select-none"
  style={{
    backgroundColor: isOver ? "var(--color-accent-subtle)" : undefined,
    boxShadow: isOver ? "inset 0 3px 0 0 var(--color-accent-primary)" : undefined,  // top-bar cue
  }}
>
  <GripVertical className="w-4 h-4" />   {/* drag handle icon (decorative; whole row is draggable) */}
  ...
</div>
```

### Why this works where HTML5 DnD fails
- `setPointerCapture` routes all pointer events for the gesture to the dragged element.
- Global `pointermove`/`pointerup` listeners on `document` track the gesture app-wide.
- `document.elementFromPoint(x, y)` + `closest("[data-nav-order-id]")` finds the drop target under the cursor without relying on the drag payload.
- A module-level `dragState` survives React re-renders mid-gesture.

## Navigation Shortcuts

### Adding a shortcut-able tab (full checklist)
1. Add the tab to `NAV_TABS` in `navOrder.ts` (icon + path).
2. Add its id to the `NavigationShortcut["id"]` union in `src/types/navigation.ts`.
3. Add a `DEFAULT_NAV_SHORTCUTS` entry in `navigationShortcuts.ts` — **renumber the keys** when inserting in the middle (e.g. calendar took `4`, pushing ai-chat/terminal/settings to `5/6/7`).
4. Add the id → icon entry to the settings page `ICON_MAP`.
5. Add the `path.startsWith(...)` branch in `IconSidebar.activeTab()`.
6. Register the route in `App.tsx`.
7. No store migration needed — both stores merge in missing defaults automatically (see below).

### Shortcut store merge pattern (the important part)
`navigationShortcutStore.loadFromStorage()` **merges stored JSON with `getDefaultNavShortcuts()`** so newly added shortcuts appear for existing users without them hitting "Reset to Defaults":
```typescript
const byId = new Map(parsed.map((s) => [s.id, s]));
for (const def of defaults) if (!byId.has(def.id)) byId.set(def.id, def);
return defaults.map((d) => byId.get(d.id)!).concat(
  parsed.filter((s) => !defaults.some((d) => d.id === s.id))
);
```
User-customized values (stored) win; brand-new default ids are appended; stale ids from storage survive at the end.

## Data Flow

```
User drags icon row → pointerdown sets dragState + setPointerCapture
  → global pointermove → elementFromPoint → closest([data-nav-order-id]) → overId highlight
  → pointerup → navOrderStore.moveTab(dragId, targetId) → save() to localStorage("nav-order") → emit()
  → IconSidebar re-sorts NAV_TABS by new order → re-renders sidebar

User records shortcut → navigationShortcutStore.updateShortcut(id, updates) → save() to "nav-shortcuts"
  → matchShortcut(event) on keydown navigates to shortcut.path
```

## Commands

```bash
# Settings page / store tests
npx vitest run src/test/settings.spec.tsx        # (or whichever spec covers NavigationShortcuts)

# All frontend tests
npm test
```
localStorage keys used: `nav-shortcuts`, `nav-order` (frontend-only persistence, no backend).

## Workflow — adding a new sidebar tab end-to-end
1. Add the tab entry to `NAV_TABS` (`navOrder.ts`).
2. Add the route to `App.tsx`.
3. Add the active-tab branch to `IconSidebar.activeTab()`.
4. Add the shortcut id to the `types/navigation.ts` union, a default in `navigationShortcuts.ts` (renumber keys), and the `ICON_MAP` entry in the settings page.
5. Verify an existing localStorage user still sees the tab: `navOrderStore` appends missing ids automatically — no reset needed.
6. Add the lucide icon to `skills/icon-conventions` documentation if it's new.

## Important Gotchas

1. **Never use HTML5 drag-and-drop.** In Tauri's WKWebView, `dataTransfer.getData()` is empty on drop, so reorders no-op silently (no error, no effect). Use the pointer-event system above — it's already the app-wide standard (`NoteSidebar`, `KanbanTaskCard`, `NavigationShortcuts`). Do not introduce dnd-kit either.

2. **Never return stored JSON verbatim.** `navOrderStore` filters unknown/duplicate ids and appends missing `NAV_TABS` ids; `navigationShortcutStore` merges stored shortcuts with defaults. Without this, newly added tabs/shortcuts never appear for existing users and corrupt/unknown ids can break rendering.

3. **`setPointerCapture` is required.** Without it, pointer events can escape the dragged element mid-gesture and the global handlers stop receiving updates.

4. **`overId` needs a ref, not just state.** `handleGlobalPointerUp` runs outside React's render cycle; reading state there can be stale. Keep a mirrored `overIdRef` and update both in `handleGlobalPointerMove`.

5. **Guard the pointerdown.** Bail when the event target is inside a `button, input, textarea` so drag doesn't hijack normal clicks on child controls.

6. **Clean up global listeners + dragState on unmount** or a drag that started in a dying component leaks listeners and leaves the app stuck in "dragging" state.

7. **`terminal` shortcut path is `null`** — it's a special toggle action, not a page. Don't try to navigate to it.

8. **Pinned tabs aren't reorderable.** Terminal + Settings are rendered outside the `orderedTabs` list; don't add them to `NAV_TABS` or they become draggable.
