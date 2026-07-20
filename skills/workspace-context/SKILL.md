---
name: workspace-context
description: Context Sources toggles in AI Chat settings — injects notes, OKR data, and web content into AI system prompts
license: MIT
compatibility: opencode
metadata:
  audience: developers
---

## What I do
- Build and maintain the **Context Sources** feature in the AI Chat settings panel (4 tools: Notes, OKRs, Web Search, Projects)
- Implement **action engines** for 3 categories: OKR actions, Note & Folder actions, and Project (board/task/sprint) actions
- Add checkboxes for **Notes**, **OKRs**, **Web Search**, and **Projects** that the user can toggle on/off — persisted to SQLite via `toolsStore.ts`
- When a user sends a message, gather enabled context sources and inject them as system messages before the AI responds
- Reuse existing backend commands (`search_notes`, `list_objectives`, `fetch_urls`, `list_boards`) — no new Rust commands needed
- Keep errors in context gathering non-blocking (caught and logged, never crash the chat)
- Execute structured `[action]` blocks proposed by the AI — show **thinking collapsibles** during streaming, render **confirm/cancel cards** after streaming completes, resolve IDs flexibly (names or UUIDs), and invoke backend commands on confirm

## When to use me
Use when working on the AI Chat context system — adding new context sources, modifying the settings panel, changing context-gathering logic in `sendMessage()`, or fixing how workspace data is injected into the LLM prompt. Also use when working on any of the three action engines (OKR, Note/Folder, or Project actions), ID resolution logic, UI features like thinking collapsibles or confirm/cancel cards, or tool checkbox persistence. Invoke this skill whenever files under `src/pages/chat/ChatSessionPage.tsx` (context source checkboxes), `src/stores/chatSessionStore.ts` (`sendMessage()` context gathering), `src/stores/toolsStore.ts` (tool persistence), `src/stores/okrActionEngine.ts`, `src/stores/notesActionEngine.ts`, `src/stores/projectActionEngine.ts`, `src/components/chat/AIMessage.tsx`, `src/components/chat/OkrActionCard.tsx`, or the `search_notes`/`list_objectives`/`fetch_urls`/`list_boards` Rust commands are involved.

## Architecture

### Overview

```
┌───────────────────────────────────────────────────────────────────────┐
│  Settings Panel (ChatSessionPage.tsx) ← toolsStore.ts (SQLite sync)  │
│  ┌─────────────────────────────────────┐                              │
│  │ Context Sources                     │                              │
│  │ ☑ Notes                             │                              │
│  │ ☑ OKRs                              │  ← user toggles these      │
│  │ ☐ Web Search                        │  → persisted via toolsStore │
│  │ ☐ Projects                          │                              │
│  └─────────────────────────────────────┘                              │
│         │                                                             │
│         ▼ contextSources state                                        │
│  ┌─────────────────────────────────────────┐                          │
│  │ sendMessage(sessionId, content,         │                          │
│  │   providerId?, contextSources?)         │                          │
│  │                                         │                          │
│  │  if webSearch → invoke("fetch_urls")    │                          │
│  │  if notes     → invoke("search_notes")  │                          │
│  │  if okrs      → invoke("list_objectives")                          │
│  │  if projects  → invoke("list_boards")   │                          │
│  │                                         │                          │
│  │  → Build workspaceContext string        │                          │
│  │  → Inject as system message             │                          │
│  └────────────┬────────────────────────────┘                          │
│               ▼                                                       │
│  ┌─────────────────────────────────────────┐                          │
│  │ LLM API (OpenAI-compatible)             │                          │
│  │  [system] getReadCapabilitiesPrompt()   │                          │
│  │  [system] getOkrActionPrompt() (if OKRs)│                          │
│  │  [system] getNoteActionPrompt() (notes) │                          │
│  │  [system] getProjectActionPrompt() (proj)│                         │
│  │  [system] [URL context block]           │                          │
│  │  [system] [Notes + OKRs + Projects ctx] │                          │
│  │  [user]   User's message + [action]...  │                          │
│  └─────────────────────────────────────────┘                          │
│               │                                                       │
│               ▼                                                       │
│  ┌─────────────────────────────────────────┐                          │
│  │ AIMessage.tsx renders response          │                          │
│  │  1. Strip [action] blocks from display  │                          │
│  │  2. Show thinking collapsible (raw JSON)│                          │
│  │  3. Render OkrActionCard per action     │                          │
│  │  4. User clicks Confirm / Cancel        │                          │
│  │     → executeAction() → invoke()        │                          │
│  └─────────────────────────────────────────┘                          │
└───────────────────────────────────────────────────────────────────────┘
```

### Key Files

| File | Role |
|------|------|
| `src/stores/toolsStore.ts` | Tool checkbox persistence — reads/writes the 4 tool states to SQLite `settings` table via `invoke("get_setting")`/`invoke("set_setting")` |
| `src/pages/chat/ChatSessionPage.tsx` | Settings panel with 4 checkboxes; `contextSources` state passed to `handleSendMessage()`; loads/saves to `toolsStore` |
| `src/stores/chatSessionStore.ts` | `sendMessage()` method accepts `contextSources`, conditionally invokes backend commands, builds system message context; houses the 4 system prompt functions |
| `src/stores/okrActionEngine.ts` | Core engine: parses/strips all `[action]` blocks, dispatches execution for OKR + Note + Project actions; houses `getOkrActionPrompt()`, `getReadCapabilitiesPrompt()`, `getProjectActionPrompt()` |
| `src/stores/notesActionEngine.ts` | Note/folder ID resolvers, note action execution, `getNoteActionPrompt()` |
| `src/stores/projectActionEngine.ts` | Board/task/sprint ID resolvers, project action execution, `getProjectActionPrompt()` |

### Tools Overview

| Tool | Default | What It Does |
|------|---------|-------------|
| ☑ Notes | ON | 3 most recent notes with ID, title, folder, tags, content |
| ☑ OKRs | ON | Objectives with key results (IDs, progress, values, confidence) |
| ☐ Web Search | OFF | Detects URLs, fetches HTML, injects as context |
| ☐ Projects | OFF | Boards with tasks grouped by status, sprint, due dates |

### State Shape

```typescript
// In toolsStore.ts (persisted to SQLite settings table)
interface ToolsState {
  notes: boolean;    // default: true
  okrs: boolean;     // default: true
  webSearch: boolean; // default: false
  projects: boolean;  // default: false
}

// toolsStore reads/writes via:
//   invoke("get_setting", { key: "tools" }) → ToolsState
//   invoke("set_setting", { key: "tools", value: JSON.stringify(state) })

// In ChatSessionPage.tsx — loaded from toolsStore on mount
const [contextSources, setContextSources] = useState<ToolsState>({
  notes: true,
  okrs: true,
  webSearch: false,
  projects: false,
});

// Passed to sendMessage
await chatSessionStore.sendMessage(sessionId, content, selectedModel, contextSources);

// sendMessage() signature
async sendMessage(
  sessionId: string,
  content: string,
  providerId?: string,
  contextSources?: ToolsState
)
```

## Data Flow

### What happens when the user sends a message with context sources enabled

```
User types message + clicks Send
        │
        ▼
handleSendMessage(content) in ChatSessionPage.tsx
        │
        ▼
chatSessionStore.sendMessage(sessionId, content, providerId, contextSources)
        │
        ├── WEB SEARCH (if enabled or undefined)
        │     │
        │     ├── extractUrls(content) → URL_REGEX: /https?:\/\/[^\s<>"'\]`]+/g
        │     ├── filter out URLs already in message history
        │     ├── invoke("fetch_urls", { urls: newUrls })
        │     │     └── Rust: reqwest GET → HTML parsing → title + description + body
        │     └── Store result in fetchedContexts[]
        │
        ├── NOTES (if enabled)
        │     │
        │     ├── invoke("search_notes", { query: content })
        │     │     └── Rust: SQLite LIKE search on title + content
        │     ├── Take top 3 results
        │     └── Format as "## Relevant Notes\n- title (tags: ...)\n  snippet"
        │
        ├── OKRs (if enabled)
        │     │
        │     ├── Auto-detect current quarter: new Date() → Q1/Q2/Q3/Q4 + year
        │     ├── invoke("list_objectives", { quarter, year })
        │     └── Format as "## Current OKRs (Qn YYYY)\n- title (X% complete)"
        │
        ├── Build workspaceContext string from all contextParts[]
        │     └── Prefix: "The user has the following workspace data available..."
        │
        ├── Save user message → invoke("create_chat_message")
        │
        ├── Build API messages array:
        │     [system] Main system prompt (from template or default)
        │     [system] URL context block (if URLs were fetched)
        │     [system] Workspace context (notes + OKRs)
        │     [user]   User's message
        │     ... history messages ...
        │
        └── SSE stream AI response directly from frontend
```

### Settings Panel UI

The checkboxes are rendered in the settings panel (gear icon) inside `ChatSessionPage.tsx`. State is synced with `toolsStore` (persisted to SQLite):

```tsx
{/* ── Context Sources ── */}
<div>
  <label className="block text-xs font-medium mb-2" style={{ color: "var(--color-text-secondary)" }}>
    Context Sources
  </label>
  <div className="space-y-2">
    <label className="flex items-center gap-2 cursor-pointer">
      <input type="checkbox" checked={contextSources.notes}
        onChange={(e) => {
          const next = { ...contextSources, notes: e.target.checked };
          setContextSources(next);
          toolsStore.saveTools(next);
        }} />
      <span className="text-xs font-medium">Notes</span>
    </label>
    <label className="flex items-center gap-2 cursor-pointer">
      <input type="checkbox" checked={contextSources.okrs}
        onChange={(e) => {
          const next = { ...contextSources, okrs: e.target.checked };
          setContextSources(next);
          toolsStore.saveTools(next);
        }} />
      <span className="text-xs font-medium">OKRs</span>
    </label>
    <label className="flex items-center gap-2 cursor-pointer">
      <input type="checkbox" checked={contextSources.webSearch}
        onChange={(e) => {
          const next = { ...contextSources, webSearch: e.target.checked };
          setContextSources(next);
          toolsStore.saveTools(next);
        }} />
      <span className="text-xs font-medium">Web Search</span>
    </label>
    <label className="flex items-center gap-2 cursor-pointer">
      <input type="checkbox" checked={contextSources.projects}
        onChange={(e) => {
          const next = { ...contextSources, projects: e.target.checked };
          setContextSources(next);
          toolsStore.saveTools(next);
        }} />
      <span className="text-xs font-medium">Projects</span>
    </label>
  </div>
  <p className="text-[10px] mt-1.5" style={{ color: "var(--color-text-tertiary)" }}>
    Selected sources are gathered as context for each AI response
  </p>
</div>
```

### Context Injection in `sendMessage()`

The workspace context is built as a single string from all enabled sources:

```typescript
// Gather workspace context (notes + OKRs)
let workspaceContext = "";
const contextParts: string[] = [];

if (contextSources?.notes) {
  const noteResults = await invoke<any[]>("search_notes", { query: content });
  const topNotes = noteResults.slice(0, 3);
  if (topNotes.length > 0) {
    const excerpts = topNotes.map((n: any) =>
      `- ${n.title}${n.tags ? ` (tags: ${n.tags})` : ""}\n  ${n.snippet || "(no preview available)"}`
    );
    contextParts.push(`## Relevant Notes\n${excerpts.join("\n\n")}`);
  }
}

if (contextSources?.okrs) {
  const now = new Date();
  const quarter = `Q${Math.ceil((now.getMonth() + 1) / 3)}`;
  const year = now.getFullYear();
  const objectives = await invoke<any[]>("list_objectives", { quarter, year });
  if (objectives.length > 0) {
    const lines = objectives.map((o: any) =>
      `- ${o.title} (${Math.round((o.progress || 0) * 100)}% complete)`
    );
    contextParts.push(`## Current OKRs (${quarter} ${year})\n${lines.join("\n")}`);
  }
}

if (contextParts.length > 0) {
  workspaceContext =
    "The user has the following workspace data available. Use it to provide accurate, context-aware answers. When referencing notes or OKRs, mention them by name.\n\n" +
    contextParts.join("\n\n");
}
```

Then injected as a separate system message in the API call:

```typescript
const apiMessages: { role: string; content: string }[] = [
  { role: "system", content: systemPrompt },
];

// Inject URL contexts as system message
const contextBlock = formatContextBlock(fetchedContexts);
if (contextBlock) {
  apiMessages.push({ role: "system", content: contextBlock });
}

// Inject workspace context (notes + OKRs)
if (workspaceContext) {
  apiMessages.push({ role: "system", content: workspaceContext });
}
```

## Adding a New Context Source

To add a new checkbox (e.g., "Calendar"):

### 1. Update the `ToolsState` interface in `toolsStore.ts` and the default state

```typescript
// In toolsStore.ts
interface ToolsState {
  notes: boolean;
  okrs: boolean;
  webSearch: boolean;
  projects: boolean;
  calendar: boolean;  // ← new source
}

const defaultTools: ToolsState = {
  notes: true,
  okrs: true,
  webSearch: false,
  projects: false,
  calendar: false,    // ← default OFF
};
```

### 2. Add a new state field in `ChatSessionPage.tsx` and load from `toolsStore`

```typescript
const [contextSources, setContextSources] = useState<ToolsState>({
  notes: true,
  okrs: true,
  webSearch: false,
  projects: false,
  calendar: false,   // ← new source
});

// On mount, load persisted state from toolsStore
useEffect(() => {
  toolsStore.loadTools().then(state => {
    if (state) setContextSources(state);
  });
}, []);
```

### 3. Add a checkbox in the settings panel

```tsx
<label className="flex items-center gap-2 cursor-pointer">
  <input type="checkbox" checked={contextSources.calendar}
    onChange={(e) => {
      const next = { ...contextSources, calendar: e.target.checked };
      setContextSources(next);
      toolsStore.saveTools(next);  // ← persist to SQLite
    }} />
  <span className="text-xs font-medium">Calendar</span>
</label>
```

### 3. Add gathering logic in `sendMessage()` in `chatSessionStore.ts`

```typescript
if (contextSources?.tasks) {
  try {
    const tasks = await invoke<any[]>("list_tasks", { /* filters */ });
    if (tasks.length > 0) {
      const lines = tasks.map((t: any) => `- ${t.title} (${t.status})`);
      contextParts.push(`## Current Tasks\n${lines.join("\n")}`);
    }
  } catch (e: any) {
    console.warn("Failed to fetch tasks:", e.message);
  }
}
```

### 4. Follow the same error-handling pattern

Every context source gathering block should:
- Be wrapped in `try/catch`
- Log errors with `console.warn` (never throw)
- Push a markdown section header + formatted data to `contextParts` if data is found
- Be non-blocking — a failure in one source should not prevent other sources from being gathered

## Backend Commands Used

| Command | File | Signature | Description |
|---------|------|-----------|-------------|
| `search_notes` | `commands/notes.rs` | `(query: String) → Vec<SearchResult>` | SQLite `LIKE` search on note title + content, limited to 20 results |
| `list_objectives` | `commands/okrs.rs` | `(quarter: String, year: i32) → Vec<Objective>` | Lists objectives for a given quarter/year with progress |
| `fetch_urls` | `commands/url_fetch.rs` | `(urls: Vec<String>) → Vec<FetchResult>` | Fetches URLs via reqwest, parses HTML, truncates to 5000 chars |
| `list_boards` | `commands/projects.rs` | `() → Vec<Board>` | Lists all kanban boards with tasks grouped by status, sprint info, due dates |

## Tool Persistence (toolsStore.ts)

The 4 context source checkboxes are persisted to SQLite via the `settings` table using `toolsStore.ts`:

### Architecture

```
toolsStore.ts
  │
  ├── loadTools() → invoke("get_setting", { key: "tools" })
  │     └── Returns JSON string → parsed to ToolsState
  │
  └── saveTools(state) → invoke("set_setting", {
  │       key: "tools",
  │       value: JSON.stringify(state)
  │   })
  │
  └── toolsStore.tools$ → Observable<ToolsState>
        └── ChatSessionPage.tsx subscribes on mount
```

### Key Behavior

1. **Load on mount** — `ChatSessionPage.tsx` calls `toolsStore.loadTools()` on mount to restore previous selections
2. **Save on change** — Every checkbox `onChange` handler calls `toolsStore.saveTools(next)` with the full state object
3. **Reactive** — `toolsStore.tools$` is an observable; components can subscribe to react to tool state changes
4. **Graceful fallback** — If the SQLite `settings` table doesn't exist or the key is missing, `loadTools()` returns the default state (notes+okrs ON, webSearch+projects OFF)
5. **No migration needed** — The store simply reads/writes a JSON blob; adding new tools just means adding a field to the interface

## Important Gotchas

1. **`contextSources` defaults differ by caller.** When `contextSources` is `undefined` (e.g., old callers that don't pass it), `webSearch` defaults to enabled (`undefined !== false` is `true`) for backward compatibility, but `notes` and `okrs` default to disabled (`undefined` is falsy). The UI component always passes the full object with explicit booleans.

2. **Notes search uses SQLite `LIKE`.** `search_notes` performs a `LIKE '%query%'` on title + content. This can be slow for large note collections and may return irrelevant results. The store takes only the top 3 results.

3. **OKRs are always pulled for the *current* quarter.** The quarter is auto-detected with `Math.ceil((now.getMonth() + 1) / 3)` and the current year. If the user wants a different quarter, the code would need modification or a UI control.

4. **Web Search is opt-in, not always-on.** Unlike the previous behavior where URL fetching was automatic and always-on, it is now controlled by the `webSearch` checkbox (default: OFF in the UI). Existing sessions without the `contextSources` parameter retain the old always-on behavior via the `undefined !== false` fallback.

5. **Errors in context gathering are non-blocking.** Every `invoke()` call is wrapped in `try/catch` with `console.warn`. A failure to search notes will not prevent URL fetching or the AI response. Failures in ONE source do not affect other sources.

6. **Context is injected as a SEPARATE system message.** Workspace context (notes + OKRs) is pushed as its own `{ role: "system", content: workspaceContext }` entry in the API messages array, not appended to the main system prompt. This keeps the prompt template clean and makes it easy to see what context was injected.

7. **The `webSearch` default in the UI is `false`.** The UI state initializes `webSearch: false`. If a user has never opened settings, web URLs will NOT be fetched automatically. This is a deliberate change from the previous behavior.

8. **Expanding context sources only adds more tokens.** Each context source adds content to the system messages, increasing the token count. Notes snippets include title, tags, and a content preview snippet. OKRs include title and completion percentage. Be mindful of LLM context window limits.

9. **Note snippets are truncated server-side.** `search_notes` returns a `snippet` field (first 100 chars of content). The full note content is NOT injected — only the snippet and title.

10. **All `contextSources` related state is local to `ChatSessionPage.tsx`.** It is NOT persisted across sessions or page reloads. If persistence is needed later, it would need to be saved/restored from the backend or `localStorage`.

11. **Note IDs in action blocks can be titles, slugs, or UUIDs.** The note action resolver uses `get_note(id_or_slug)` which handles all three forms. If that lookup fails, it falls back to fuzzy-matching against the full note list from `list_notes`. Folder names are resolved similarly via `list_folders`. If a note or folder can't be found, the resolver returns a descriptive error rather than silently failing.

12. **`toolsStore` persists to the `settings` table with key `"tools"`.** The value is a JSON string of the `ToolsState` object. All 4 fields must be present. If a field is missing (e.g., after adding a new tool), it defaults to `false`.

13. **The action prompt functions are split into 4 separate functions:** `getReadCapabilitiesPrompt()` (always included), `getOkrActionPrompt()` (included when OKRs are available), `getNoteActionPrompt()` (included when notes are available), and `getProjectActionPrompt()` (included when projects are available). This modular architecture keeps each prompt concern isolated.

14. **All 3 action types can coexist in a single AI response.** OKR, Note, and Project action blocks can appear in the same message. Each gets its own confirmation card, and all route through `okrActionEngine.executeAction()` which dispatches to the appropriate engine.

15. **`executedActions` Set in the store prevents re-triggering after page switches.** Once an action card is confirmed, its `action.id` is added to an `executedActions` Set. If the user navigates away and comes back, the card shows its final state (✅ Done / ❌ Error) instead of allowing re-execution.

16. **Thinking collapsibles show raw `[action]` JSON during streaming.** As the AI streams tokens, `AIMessage.tsx` detects `[action]` blocks and wraps them in a `<details>` element labeled "Show thinking..." that auto-collapses once streaming completes. Users can expand it to see the raw JSON the AI generated.

17. **Sprint IDs are resolved by name or UUID.** `resolveSprintId()` searches all boards' sprints and matches by UUID, exact name, or normalized name (case-insensitive, trimmed). If no match is found, it returns an error with the list of available sprints.

18. **Sprint creation auto-defaults dates.** When `create_sprint` is called without explicit `startDate`/`endDate`, the engine defaults to `startDate: today`, `endDate: today + 14 days`. This matches the standard 2-week sprint cadence.

19. **Task status values are strictly `"todo"`, `"in_progress"`, or `"done"`.** The backend validates against these three enum values. The `move_task` action uses these exact status values. Any other value (e.g., `"backlog"`, `"in review"`) will be rejected by the backend.

20. **Projects context shows only tasks due within the next 7 days.** When the Projects context source is enabled, the context injection filters tasks to those with `dueDate` within the next 7 days. This limits token usage and keeps the AI focused on upcoming work.

---

## OKR Actions (Read-Write)

### Description

The AI can now not only read OKRs but also propose creating, updating, and deleting objectives and key results. The AI generates structured `[action]` blocks in its response. The frontend parses these and shows confirmation cards to the user.

### How It Works

1. System prompt tells the AI it can manage OKRs using `[action]` blocks
2. AI generates response with action blocks at the end
3. When the message is rendered, `AIMessage.tsx`:
   - Parses `[action]` blocks using `okrActionEngine.parseActions()`
   - Strips them from the markdown display using `okrActionEngine.stripActionBlocks()`
   - Renders `OkrActionCard` for each parsed action
4. User sees the card → clicks Confirm or Cancel
5. Confirm → `okrActionEngine.executeAction()` calls the appropriate `invoke()` command
6. Card updates to show ✅ Done or ❌ Error

### Supported Actions

| Action Type | Invoke Command | Description |
|-------------|---------------|-------------|
| `create_objective` | `create_objective` | Create new OKR objective |
| `update_objective` | `update_objective` | Update objective fields |
| `delete_objective` | `delete_objective` | Delete an objective |
| `create_key_result` | `create_key_result` | Add key result to objective |
| `update_key_result` | `update_key_result` | Update KR progress/confidence |
| `delete_key_result` | `delete_key_result` | Remove a key result |

### Key Files

| File | Purpose |
|------|---------|
| `src/stores/okrActionEngine.ts` | Parse action blocks, strip from content, execute via invoke |
| `src/stores/chatSessionStore.ts` | System prompt split into four functions: `getReadCapabilitiesPrompt()`, `getOkrActionPrompt()`, `getNoteActionPrompt()`, and `getProjectActionPrompt()` |
| `src/components/chat/AIMessage.tsx` | Renders action cards after AI messages |
| `src/components/chat/OkrActionCard.tsx` | Confirmation card UI (pending/executing/done/error states) |

### Data Flow

```
User sends: "Create an OKR for Q3"
  │
  ▼
sendMessage() → AI generates:
  "I'll create that OKR. [action]{...}[/action]"
  │
  ▼
Message saved to DB (raw content with action blocks)
  │
  ▼
AIMessage.tsx renders:
  1. stripActionBlocks(content) → clean markdown
  2. parseActions(content) → OkrActionCard[]
  │
  ▼
User clicks Confirm
  → okrActionEngine.executeAction(action)
    → invoke("create_objective", data)
    → Card shows ✅ Done
```

### Action Block Format

```json
[action]
{
  "type": "create_objective",
  "label": "Create objective: Improve test coverage (Q3 2026)",
  "data": {
    "title": "Improve test coverage",
    "description": "Increase test coverage across all modules",
    "quarter": "Q3",
    "year": 2026
  }
}
[/action]
```

### Important Gotchas

1. **Actions are parsed at render time, not at stream time** — the raw `[action]` blocks are stored in the message content
2. **Multiple action blocks can be in one response** — each gets its own card
3. **Actions are transient** — once confirmed or cancelled, the state is local to the component
4. **On page refresh, old action blocks in message history will show as new cards** (user can cancel them)
5. **The system prompt is modified** to tell the AI about available actions — this may affect how the AI responds
6. **All invoke calls use camelCase parameter names** (matching existing Rust backend conventions)
7. **No backend changes were needed** — all existing Rust commands are reused
8. **Action parsing is done with a simple regex** — malformed JSON inside `[action]` blocks is silently skipped

---

## Note & Folder Actions (Read-Write)

### Description

The AI can create, update, delete, and reorganize notes and folders using structured `[action]` blocks. The frontend parses these blocks and shows confirmation cards (same pattern as OKR Actions). Note/folder IDs can be titles or slugs — the resolver handles resolution via `get_note` (which accepts `id_or_slug`) or fuzzy-matches against all notes via `list_notes`.

### Supported Actions

| Action Type | Invoke Command | Description |
|-------------|---------------|-------------|
| `create_note` | `create_note` | Create a new note |
| `update_note` | `update_note` | Update note title, content, or tags |
| `delete_note` | `delete_note` | Delete a note |
| `move_note` | `move_note` | Move note to a folder |
| `create_folder` | `create_folder` | Create a new folder |
| `rename_folder` | `rename_folder` | Rename a folder |
| `delete_folder` | `delete_folder` | Delete a folder |

### Key Files

| File | Purpose |
|------|---------|
| `src/stores/notesActionEngine.ts` | Note/folder action resolvers, execution, and system prompt |
| `src/stores/chatSessionStore.ts` | System prompt includes `getNoteActionPrompt()` alongside `getReadCapabilitiesPrompt()` and `getOkrActionPrompt()` |
| `src/components/chat/AIMessage.tsx` | Renders action cards (both OKR and Note actions) after AI messages |
| `src/components/chat/OkrActionCard.tsx` | Reused confirmation card UI (pending/executing/done/error states) for note actions as well |

### System Prompt Architecture

The system prompt is split into four focused functions to keep each concern isolated:

1. **`getReadCapabilitiesPrompt()`** — Describes what the AI can read from workspace context (notes, OKRs, projects board data, web search results). Always included in the system prompt.
2. **`getOkrActionPrompt()`** — Describes OKR write actions (`create_objective`, `update_key_result`, etc.). Included only when OKRs are available.
3. **`getNoteActionPrompt()`** — Describes note/folder write actions (`create_note`, `update_note`, `delete_note`, `move_note`, `create_folder`, `rename_folder`, `delete_folder`). Included only when notes are available.
4. **`getProjectActionPrompt()`** — Describes project write actions (`create_board`, `delete_board`, `create_task`, `update_task`, `move_task`, `delete_task`, `create_sprint`, `start_sprint`, `complete_sprint`). Included only when projects are available.

This architecture keeps the prompts modular — each action set can be independently added or removed from the system prompt depending on what data sources are enabled.

### Data Flow

```
User sends: "Create a note about the new API design"
  │
  ▼
sendMessage() → AI generates:
  "I'll create that note. [action]{...}[/action]"
  │
  ▼
Message saved to DB (raw content with action blocks)
  │
  ▼
AIMessage.tsx renders:
  1. stripActionBlocks(content) → clean markdown
  2. parseActions(content) → ActionCard[] (both OKR and Note actions)
  │
  ▼
User clicks Confirm
  → notesActionEngine.executeAction(action)
    → invoke("create_note", data)
    → Card shows ✅ Done
```

### Action Block Format

```json
[action]
{
  "type": "create_note",
  "label": "Create note: New API Design",
  "data": {
    "title": "New API Design",
    "content": "We decided to use REST over GraphQL for the new API...",
    "tags": ["api", "architecture"]
  }
}
[/action]
```

### Note/Folder Resolution

Note and folder IDs in action blocks can be provided as titles or slugs. The resolution process:

1. **For notes:** The resolver first tries `get_note(id_or_slug)` which handles both by searching title and slug fields. If that fails, it falls back to fuzzy-matching against all notes returned by `list_notes`.
2. **For folders:** Folder names are resolved similarly via `list_folders` — the name is matched against the folder list.
3. If a note or folder can't be found by the resolver, the action returns a descriptive error explaining what was attempted and what matches (if any) were found nearby.

### Important Gotchas

1. **Actions are parsed at render time, not at stream time** — same pattern as OKR actions
2. **Multiple action blocks can be in one response** — each gets its own card; OKR and Note action blocks can coexist in the same message
3. **Actions are transient** — once confirmed or cancelled, the state is local to the component
4. **On page refresh, old action blocks in message history will show as new cards** (user can cancel them)
5. **Note IDs are resolved flexibly** — titles, slugs, or UUIDs all work via `get_note` and fuzzy fallback
6. **Folder names are resolved by name** — matched against the `list_folders` output
7. **`move_note` requires a valid target folder** — if the folder name can't be resolved, the action returns an error
8. **Action parsing is done with a simple regex** — malformed JSON inside `[action]` blocks is silently skipped

---

## Project Actions (Boards, Tasks & Sprints)

### Description

The AI can now read and manage kanban boards, tasks, and sprints using structured `[action]` blocks. The frontend parses these blocks and shows confirmation cards (same pattern as OKR and Note Actions). Board IDs and task IDs can be names/titles or UUIDs — the resolver handles resolution via `get_board` (which accepts `id_or_slug`) or fuzzy-matches against all boards/tasks.

### Supported Actions

| Action Type | Invoke Command | Description |
|-------------|---------------|-------------|
| `create_board` | `create_board` | Create a new kanban board |
| `delete_board` | `delete_board` | Delete a board |
| `create_task` | `create_task` | Create a task in a board |
| `update_task` | `update_task` | Update task fields |
| `move_task` | `move_task` | Move task between status columns |
| `delete_task` | `delete_task` | Delete a task |
| `create_sprint` | `create_sprint` | Create a sprint for a board |
| `start_sprint` | `start_sprint` | Start a sprint (planning → active) |
| `complete_sprint` | `complete_sprint` | Complete a sprint (unfinished → backlog) |

### Key Files

| File | Purpose |
|------|---------|
| `src/stores/projectActionEngine.ts` | Board/task/sprint resolvers, `executeProjectAction()`, `getProjectActionPrompt()`, and `parseProjectActions()` |
| `src/stores/okrActionEngine.ts` | Extended `executeAction()` with project action cases; imports `executeProjectAction` from `projectActionEngine` |

### Data Flow

```
User sends: "Add a task to my board"
  │
  ▼
sendMessage() → AI generates:
  "I'll create that task. [action]{...}[/action]"
  │
  ▼
Message saved to DB (raw content with action blocks)
  │
  ▼
AIMessage.tsx renders:
  1. stripActionBlocks(content) → clean markdown
  2. parseActions(content) → ActionCard[] (OKR, Note, and Project actions)
  │
  ▼
User clicks Confirm
  → okrActionEngine.executeAction(action)
    → dispatch to executeProjectAction(action.type, action.data, action.label)
      → invoke("create_task", data)
    → Card shows ✅ Done
```

### Important Gotchas

1. **Board names can be used instead of UUIDs** — The resolver first tries `get_board(id_or_slug)` which handles both UUID and slug/title lookup. If that fails, it falls back to fuzzy-matching against all boards from `list_boards`.

2. **Task titles can be used instead of UUIDs** — `resolveTaskId()` searches all boards' tasks (fetched via `get_board` on each board) and matches by UUID, exact title, or normalized title. An optional `boardId` parameter can scope the search to a single board.

3. **Task priority accepts only "low", "medium", or "high"** — Do not use "urgent", "critical", or other values. The backend validates against these three values.

4. **Task status accepts only "todo", "in_progress", or "done"** — These are the three kanban column statuses. The `move_task` action also uses these exact values.

5. **Projects context is OFF by default** — The "Projects" context source checkbox must be enabled in the AI Chat settings (Tools → AI Chat → Context Sources). It is not enabled by default like Notes and OKRs.

6. **Due tasks show next 7 days only** — When the projects context source is enabled, only tasks due within the next 7 days are injected into the AI's context. This limits token usage and keeps the prompt focused on upcoming work.

7. **Actions are parsed at render time, not at stream time** — Same pattern as OKR and Note actions. Raw `[action]` blocks are stored in the message content.

8. **Project action blocks can coexist with OKR and Note action blocks** — All three types are parsed and rendered together in `AIMessage.tsx`, each getting its own confirmation card.

9. **Project actions route through `okrActionEngine.executeAction()`** — The okrActionEngine imports `executeProjectAction` from `projectActionEngine` and dispatches project action types to it, keeping the execution unified in one place.

10. **`start_sprint` and `complete_sprint` take a sprint name or UUID** — The `id` parameter can be a sprint name (fuzzy-matched) or a UUID. There is no separate resolver for sprint IDs currently — it is passed directly to the backend invoke.

---

## ID Resolution

All action blocks accept flexible identifiers — names, titles, slugs, or UUIDs — for notes, folders, boards, tasks, and sprints. The resolvers attempt multiple lookup strategies before returning an error.

### How ID Resolution Works

Every resolver follows a two-phase strategy:

1. **Direct lookup** — Try `get_note(id_or_slug)` or `get_board(id_or_slug)` which match against UUID, title, and slug fields.
2. **Fuzzy fallback** — If direct lookup fails, fetch the full list (`list_notes`, `list_folders`, `list_boards`) and attempt case-insensitive, trimmed matching against names/titles. If multiple close matches are found, return a descriptive error listing available options.

### Resolvers

| Resolver | File | Accepts | Fallback |
|----------|------|---------|----------|
| `resolveNoteId()` | `notesActionEngine.ts` | UUID, title, slug | Fuzzy-match against `list_notes`; returns error with available notes if no match |
| `resolveFolderId()` | `notesActionEngine.ts` | UUID, folder name | Fuzzy-match against `list_folders`; returns error with available folders if no match |
| `resolveBoardId()` | `projectActionEngine.ts` | UUID, board name, slug | Fuzzy-match against `list_boards`; returns error with available boards if no match |
| `resolveTaskId()` | `projectActionEngine.ts` | UUID, task title (optionally scoped to `boardId`) | Searches all tasks across boards via `get_board`; matches by UUID, exact title, or normalized title |
| `resolveSprintId()` | `projectActionEngine.ts` | UUID, sprint name | Searches all boards' sprints; matches by UUID, exact name, or normalized name (case-insensitive, trimmed); returns error with available sprints if no match |

### Error Format

When a resolver cannot find a match, it returns an error object with:

```typescript
{
  error: true,
  message: "Could not find note with id or title 'My Note'",
  available: ["Note A", "Note B", "Note C"]  // list of valid options
}
```

This format allows the AI or the UI to present actionable suggestions to the user.

---

## UI Features

The action system includes several UI features that control how `[action]` blocks are rendered and managed in the chat interface.

### Thinking Collapsible

As the AI streams tokens, `AIMessage.tsx` detects `[action]` blocks in the raw response and wraps them in a `<details>` element labeled **"Show thinking..."**. This gives the user visibility into the structured action data the AI is generating without cluttering the main message display.

- **During streaming:** The collapsible is open by default so the user can watch the AI build the action JSON in real time.
- **After streaming completes:** The collapsible auto-collapses, showing only the rendered confirmation card(s).
- **Content:** Shows the raw `[action]` JSON inside a `<pre><code>` block for inspection.

### Confirm/Cancel Cards

Each parsed `[action]` block renders a dedicated **confirmation card** (`OkrActionCard.tsx`) with four visual states:

| State | Display | Behavior |
|-------|---------|----------|
| **Pending** | Blue/neutral card with Confirm + Cancel buttons | User decides whether to execute |
| **Executing** | Spinner / loading indicator | Action is being dispatched to the backend |
| **Done** | Green card with ✅ checkmark | Action executed successfully |
| **Error** | Red card with ❌ and error message | Action failed; error details shown |

Cards are rendered below the AI message text (which has `[action]` blocks stripped). OKR, Note, and Project action cards all use the same `OkrActionCard` component and can coexist in the same message.

### State Persistence

| Mechanism | Location | Behavior |
|-----------|----------|----------|
| `executedActions` Set | `chatSessionStore.ts` | Prevents re-triggering an action after page navigation; once executed, the card shows ✅ Done / ❌ Error on re-render |
| `toolsStore.tools$` | `toolsStore.ts` | Observable persists tool checkbox state (Notes/OKRs/Web Search/Projects) to SQLite `settings` table across sessions |
| Message content in DB | `chat_message` table | Raw `[action]` blocks are stored in the message content — on page reload, old action blocks render as new cards (user can cancel) |

### Card Lifecycle

```
AI streams response → [action] blocks detected
         │
         ▼
Thinking collapsible renders (open during stream, auto-collapses after)
         │
         ▼
Action cards render below message (pending state)
         │
         ▼
User clicks Confirm → card shows spinner (executing state)
         │
         ▼
Backend responds → card shows ✅ Done or ❌ Error
         │
         ▼
action.id added to executedActions Set
   → survives page navigation, prevents re-execution
```
