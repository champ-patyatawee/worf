---
name: calendar
description: Global cross-board calendar page — month grid of tasks with due dates, and the deep-link-to-edit-modal pattern for opening a task from anywhere
license: MIT
compatibility: opencode
metadata:
  audience: developers
---

## What I do
- Build and maintain the **global Calendar page** (`/calendar`) — a month view of tasks with due dates across **all** kanban boards/sprints at once
- Extend the shared calendar components (`CalendarHeader`, `MonthGrid`, `CalendarTaskPill`) with backward-compatible optional props
- Implement the **deep-link-to-edit-modal pattern** — navigating from a calendar task straight into the project page with the task's edit modal already open
- Query tasks by date range through the existing Rust command `list_tasks_by_date_range` (no new backend work needed)

## When to use me
Use when working on the Calendar feature — the `/calendar` page, calendar components under `src/components/calendar/`, cross-board date-range task queries, day-cell interaction/selection, or any flow that deep-links into a project page to open a specific task's edit modal. Invoke this skill whenever `src/pages/Calendar.tsx`, `src/components/calendar/*`, the `list_tasks_by_date_range` command, or the `openTaskId` router-state mechanism are involved.

## Architecture

### Route & Nav Wiring
- Route registered in `src/App.tsx`: `<Route path="/calendar" element={<Calendar />} />`
- Sidebar tab in `src/data/navOrder.ts` (`NAV_TABS`): id `"calendar"`, label `Calendar`, icon `CalendarDays` from lucide-react, path `/calendar`
- Active-state detection in `src/components/layout/IconSidebar.tsx`: `if (path.startsWith("/calendar")) return "calendar";`

### Frontend Components

```
src/
├── pages/
│   └── Calendar.tsx                    # /calendar page — loads month tasks + boards, renders grid + day detail panel
└── components/calendar/
    ├── CalendarHeader.tsx              # Prev / Next / Today controls + current month/year heading
    ├── MonthGrid.tsx                   # 7-col month grid, groups tasks by due_date, clickable day cells
    ├── CalendarTaskPill.tsx            # Priority-tinted task pill inside a day cell
    └── index.ts                        # Re-exports (CalendarHeader, CalendarTaskPill, …)
```

### `Calendar.tsx` (page)
- **Data loading** (per displayed month): computes `YYYY-MM-01` … `YYYY-MM-<lastDay>` and calls:
  ```typescript
  const monthTasks = await invoke<Task[]>("list_tasks_by_date_range", {
    startDate, endDate, boardId: null,   // null = ALL boards
  });
  ```
- Also loads `list_boards` once to build a `boardNames` map (`board.id → board.name`) for the day detail panel.
- **Month state**: `currentDate` (Date), `selectedDate` (ISO `YYYY-MM-DD` string). `handlePrevMonth`/`handleNextMonth` use `new Date(y, m ± 1, 1)`; `handleToday` resets both.
- **Day detail panel** (bottom strip): shows `Tasks for <formatted date>`; each row is a button with priority color dot, truncated title, board name, and an `Overdue` flag (`task.due_date < todayStr` → `var(--color-error)` + `AlertCircle` icon). Clicking a row navigates to the project page (deep link, see below).

### Backend Command (`src-tauri/src/commands/tasks.rs`)
```rust
#[tauri::command]
pub fn list_tasks_by_date_range(
    state: State<AppState>,
    start_date: String,
    end_date: String,
    board_id: Option<String>,
) -> Result<Vec<Task>, String>
```
- `board_id: Some(id)` → filters `WHERE due_date >= ?1 AND due_date <= ?2 AND board_id = ?3`
- `board_id: None` → **all boards** (`WHERE due_date >= ?1 AND due_date <= ?2`)
- Order: `ORDER BY due_date ASC, position ASC`

## Deep-Link-to-Edit-Modal Pattern

This is the key reusable flow: jump from a calendar task straight into the project board with that task's edit modal already open.

### Source side (`Calendar.tsx`)
```typescript
const handleTaskClick = (task: Task) => {
  navigate(`/project/${task.board_id}`, { state: { openTaskId: task.id } });
};
```
Pass the target task id through **router state** (`location.state`), not the URL. The URL stays clean and bookmarkable.

### Target side (`src/pages/ProjectPage.tsx`)
```typescript
const pendingTaskIdRef = useRef<string | null>(null);

// location.state survives the async board reload, so this runs once tasks arrive.
useEffect(() => {
  const pendingId =
    (location.state as { openTaskId?: string } | null)?.openTaskId ||
    pendingTaskIdRef.current;
  if (!pendingId || tasks.length === 0) return;
  if (pendingTaskIdRef.current === pendingId) return; // already handled
  const task = tasks.find((t) => t.id === pendingId);
  if (task) {
    pendingTaskIdRef.current = pendingId;
    openEditModal(task);                       // setEditingTask(task); setIsModalOpen(true);
    navigate(location.pathname, { replace: true, state: null }); // clear the state
  }
}, [tasks, location, navigate]);
```

**Why it works:**
1. `location.state` survives the async `get_board` reload, so the effect can wait for `tasks` to populate.
2. The `pendingTaskIdRef` guard makes the modal open **exactly once** — the effect re-runs whenever `tasks` changes (e.g. after an optimistic move), and the guard skips subsequent runs.
3. `navigate(location.pathname, { replace: true, state: null })` wipes the state so a manual reload / future navigation doesn't re-open the modal.

### Reusing this pattern elsewhere
Any component that can open a modal after an async fetch can use it: ref guard + effect keyed on the loaded data + `location.state` (or a module-level value) as the pending payload, then clear state after handling.

## Extending the Shared Calendar Components

Both components were extended with **optional, backward-compatible** props so the dashboard/kanban usages keep working unchanged.

### `MonthGrid` — new optional props
```typescript
export function MonthGrid({
  year, month, tasks,
  onTaskClick,      // optional: (task: Task) => void — overrides pill default nav
  onDaySelect,      // optional: (dateStr: string) => void — enables clickable day cells
  selectedDate,     // optional: string | null — ISO date to highlight
}: { year: number; month: number; tasks: Task[]; boards: { id: string; name: string }[];
    onTaskClick?: (task: Task) => void;
    onDaySelect?: (dateStr: string) => void;
    selectedDate?: string | null; })
```
- Day cells get `cursor-pointer` only when `onDaySelect` is provided.
- Day-cell background: `today || selectedDate === dateStr` → `var(--color-accent-subtle)` (soft tint — NOT solid accent). The **day-number circle** is what stays solid accent for today (`var(--color-accent-primary)` bg, white text).
- Cells show up to **2** `CalendarTaskPill`s plus a `+N` overflow count.

### `CalendarTaskPill` — optional `onClick`
```typescript
export function CalendarTaskPill({ task, onClick }: { task: Task; onClick?: (task: Task) => void })
// onClick ? onClick(task) : navigate(`/project/${task.board_id}`)   ← default nav preserved
```
- Priority tinting: `high` red, `medium` amber, `low` gray (bg at ~15% alpha, text at full saturation).
- Title truncated at ~15 chars.

## Data Flow

```
Open /calendar → Calendar mounts →
  invoke("list_tasks_by_date_range", { startDate, endDate, boardId: null }) → Task[]
  invoke("list_boards") → Board[]  (for name lookup)
  → MonthGrid groups tasks by due_date (YYYY-MM-DD) →
    day cells render ≤2 CalendarTaskPills + "+N"
Click a day → onDaySelect(dateStr) → setSelectedDate → detail panel lists that day's tasks
Click a task → navigate(`/project/${board_id}`, { state: { openTaskId } })
  → ProjectPage loads board → effect finds task → openEditModal(task) → clears state
```

## Commands

```bash
# Calendar page tests
npx vitest run src/test/calendar.spec.tsx

# All frontend tests
npm test
```

`src/test/calendar.spec.tsx` mocks `@tauri-apps/api/core` with `vi.mock`, then asserts `invoke` was called with `list_tasks_by_date_range` + `expect.objectContaining({ startDate, endDate, boardId: null })` — the `boardId: null` assertion guards the "all boards" behavior.

## Important Gotchas

1. **`boardId` must be `null`, not omitted.** The Rust command's `Option<String>` maps `None` → all boards. Tests assert the literal `boardId: null` arg — dropping it silently narrows the query to nothing (or errors).

2. **Don't modify the existing dashboard calendar usage.** `MonthGrid`/`CalendarTaskPill` extensions are all optional props; the dashboard's `CalendarWidget` and any other consumers must keep working without them.

3. **`due_date` is a plain `YYYY-MM-DD` string.** Grouping compares the string directly (`task.due_date` as map key). Overdue check `task.due_date < todayStr` is safe because ISO dates compare lexicographically.

4. **Timezone caution with `toISOString()`.** `dateToISO` in `Calendar.tsx` uses `new Date().toISOString().split("T")[0]`, which is **UTC**. For users in negative-UTC offsets, a late-evening local date can render as the previous day. Prefer local formatting (`getFullYear`/`getMonth`/`getDate` padded) when exact local dates matter.

5. **Removing a per-project calendar tab leaves stale test mocks.** When deleting a calendar component, also delete its `vi.mock("../components/kanban/CalendarView", ...)` from `src/test/projects-page.spec.tsx` — otherwise the suite errors on the missing module.

6. **Selected-date styling nuance.** Today and the selected date share the soft `--color-accent-subtle` tint; only the day-number circle is solid accent. Don't "fix" this to a solid accent background — it's intentional.

7. **Cancel pattern for the month fetch.** The page uses a `cancelled` flag in the effect cleanup so a fast month-switch doesn't let a stale response overwrite the current one.
