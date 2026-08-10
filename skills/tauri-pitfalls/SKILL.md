---
name: tauri-pitfalls
description: Cross-cutting pitfalls when building frontend features in the Tauri 2 desktop app — broken HTML5 drag-and-drop, wheel-event scrolling hijack, and localStorage upgrade merges
license: MIT
compatibility: opencode
metadata:
  audience: developers
---

## What I do
- Capture the **platform-specific pitfalls** of building UI in this Tauri 2 desktop app (macOS WKWebView) so they don't get rediscovered the hard way
- Document the **pointer-event drag system** as the only reliable drag-and-drop approach in this app
- Document when NOT to intercept wheel/scroll events, and how to persist user config so it survives feature upgrades

## When to use me
Use **proactively** before implementing any of the following in `src/`:
- Drag-and-drop interactions of any kind (reordering lists, moving cards, dragging files)
- Custom wheel / scroll handling (`onWheel`, `preventDefault` on scroll)
- New localStorage-persisted user settings or config lists

This is a companion skill — for concrete implementations see `skills/navigation` (icon-order reorder), `skills/kanban` (task card drag), `skills/notes` (folder/note reorder), and `skills/calendar` (deep-link pattern).

## Pitfall 1 — HTML5 drag-and-drop is broken in Tauri's WKWebView

**Symptom:** A reorder implemented with `draggable` + `dragstart`/`dragover`/`drop` appears to start (ghost follows the cursor) but the `drop` handler never reorders anything. There is no error — the drag payload is empty.

**Root cause:** In Tauri's embedded WKWebView, `e.dataTransfer.getData()` returns an **empty string** at `drop` time, so any logic that reads the dragged item's id from the payload silently no-ops. (This is also why dnd-kit, which wraps HTML5 DnD for its default sensors, is risky here.)

**Fix — the app's pointer-event drag system** (used by `NoteSidebar`, `KanbanTaskCard`, and `NavigationShortcuts`):

1. Module-level drag state (survives re-renders mid-gesture):
   ```typescript
   const dragState = { dragId: null as string | null, isDragging: false };
   ```
2. `onPointerDown` on the draggable row: set `dragState`, call `(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)`, bail if `e.button !== 0` or the target is inside a `button/input/textarea`.
3. Global `pointermove` listener on `document`: use `document.elementFromPoint(e.clientX, e.clientY)` + `closest("[data-<feature>-id]")` to find the hover target (the id comes from the DOM attribute, **not** from a drag payload). Update a mirrored ref + state for visual feedback.
4. Global `pointerup` listener on `document`: read the last hovered id from the ref, perform the reorder (e.g. `navOrderStore.moveTab(dragId, targetId)`), reset `dragState`.
5. Register both listeners in a `useEffect` with a cleanup that also resets `dragState`.

Rules of thumb:
- Drop targets must carry a data attribute (`data-nav-order-id`, `data-kanban-column`, `data-folder-id`) so `elementFromPoint` + `closest()` can find them.
- Visual feedback: `--color-accent-subtle` background + `inset 0 3px 0 0 var(--color-accent-primary)` top bar on the hovered row.
- `setPointerCapture` is mandatory for reliable global tracking.

**Do NOT** reach for `@dnd-kit` or HTML5 DnD in this app — the pointer-event system is the established standard.

## Pitfall 2 — `onWheel` handlers hijack vertical scrolling

**Symptom:** A horizontally-scrollable container adds `onWheel={(e) => { e.preventDefault(); container.scrollLeft += e.deltaY; }}` to pan the board sideways with the wheel. The side effects: vertical wheel scroll now moves the board **left/right**, and task lists inside columns can no longer be scrolled vertically.

**Root cause:** The handler converts every wheel `deltaY` into horizontal panning and `preventDefault()`s, swallowing the browser's native vertical scroll behavior for nested `overflow-y` containers.

**Fix:** **Remove the `onWheel` handler entirely** (this is exactly what was done for the sprint board in `src/pages/ProjectPage.tsx`):
- Vertical wheel scroll over a column works via the native `overflow-y-auto` on the column task list.
- Horizontal panning still works via the native trackpad horizontal gesture / `shift + wheel` on the container's `overflow-x-scroll`.

Rules of thumb:
- Prefer native `overflow-*` scrolling; never intercept `wheel` unless the UX strictly requires it (e.g. a custom zoom).
- If you must intercept wheel, only `preventDefault()` when there is genuinely nothing to scroll natively, and re-emit the delta to the intended axis.
- Before "fixing" a legacy component with the old handler, check it's actually reachable — `KanbanBoard.tsx` (legacy board with the same buggy handler) was dead code, never imported anywhere. Verify with a global grep for imports before touching it.

## Pitfall 3 — localStorage configs must merge with defaults on upgrade

**Symptom:** After adding a new default entry (a nav tab, a keyboard shortcut, a setting), existing users never see it — even after app restarts — until they hit "Reset to Defaults".

**Root cause:** `loadFromStorage()` returned the stored JSON **as-is**. The stored snapshot predates the new default, so it simply doesn't contain it.

**Fix — merge stored values with defaults at load time** (implemented in both stores):

`src/stores/navOrderStore.ts` — validate + append missing ids:
```typescript
// keep only known string ids, dedupe, then append every NAV_TABS id not present:
for (const tab of NAV_TABS) if (!seen.has(tab.id)) { result.push(tab.id); seen.add(tab.id); }
```

`src/stores/navigationShortcutStore.ts` — stored wins, defaults fill gaps:
```typescript
const byId = new Map(parsed.map((s) => [s.id, s]));
for (const def of defaults) if (!byId.has(def.id)) byId.set(def.id, def);
return defaults.map((d) => byId.get(d.id)!).concat(
  parsed.filter((s) => !defaults.some((d) => d.id === s.id))
);
```

Rules of thumb:
- Always wrap `JSON.parse` in `try/catch` and fall back to defaults — corrupt storage must never crash the app.
- Filter unknown ids (a tab removed in a later release) so stale storage can't break rendering.
- New defaults appear automatically; user-customized values always win.

## Testing

- Tauri IPC in jsdom tests: every test file using `invoke()` must `vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }))` (see `skills/testing`).
- When deleting a component, remove its stale `vi.mock(...)` from any spec (e.g. deleting `CalendarView.tsx` required removing its mock from `projects-page.spec.tsx`).
- Known pre-existing failures to ignore: `project-actions.spec.tsx`, `context-sources.spec.tsx`, `message-list.spec.tsx`, `okr-actions.spec.tsx` (~7 failures on clean main) — do not chase them.

## Commands

```bash
# Run a single spec
npx vitest run src/test/<file>.spec.tsx

# All frontend tests
npm test
```

## Workflow — when adding a new interactive UI feature
1. Does it involve drag-and-drop? → Use the pointer-event system (Pitfall 1).
2. Does it touch scrolling? → Prefer native `overflow-*`; no `onWheel` (Pitfall 2).
3. Does it persist to localStorage? → Merge stored values with new defaults (Pitfall 3).
4. Does it add a nav tab / shortcut? → Follow `skills/navigation`'s end-to-end checklist.
5. Write/extend the Vitest spec with the `invoke` mock; run it before moving on.
