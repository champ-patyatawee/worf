---
name: workspace-context
description: Context Sources toggles in AI Chat settings — injects notes, OKR data, and web content into AI system prompts
license: MIT
compatibility: opencode
metadata:
  audience: developers
---

## What I do
- Build and maintain the **Context Sources** feature in the AI Chat settings panel
- Add checkboxes for **Notes**, **OKRs**, and **Web Search** that the user can toggle on/off
- When a user sends a message, gather enabled context sources and inject them as system messages before the AI responds
- Reuse existing backend commands (`search_notes`, `list_objectives`, `fetch_urls`) — no new Rust commands needed
- Keep errors in context gathering non-blocking (caught and logged, never crash the chat)

## When to use me
Use when working on the AI Chat context system — adding new context sources, modifying the settings panel, changing context-gathering logic in `sendMessage()`, or fixing how workspace data is injected into the LLM prompt. Invoke this skill whenever files under `src/pages/chat/ChatSessionPage.tsx` (context source checkboxes), `src/stores/chatSessionStore.ts` (`sendMessage()` context gathering), or the `search_notes`/`list_objectives`/`fetch_urls` Rust commands are involved.

## Architecture

### Overview

```
┌─────────────────────────────────────────────────────────────────┐
│  Settings Panel (ChatSessionPage.tsx)                            │
│  ┌─────────────────────────────────────┐                        │
│  │ Context Sources                     │                        │
│  │ ☑ Notes                             │                        │
│  │ ☑ OKRs                              │  ← user toggles these  │
│  │ ☐ Web Search                        │                        │
│  └─────────────────────────────────────┘                        │
│         │                                                       │
│         ▼ contextSources state                                  │
│  ┌─────────────────────────────────────┐                        │
│  │ sendMessage(sessionId, content,     │                        │
│  │   providerId?, contextSources?)     │                        │
│  │                                     │                        │
│  │  if webSearch → invoke("fetch_urls")│                        │
│  │  if notes     → invoke("search_notes")                       │
│  │  if okrs      → invoke("list_objectives")                    │
│  │                                     │                        │
│  │  → Build workspaceContext string    │                        │
│  │  → Inject as system message         │                        │
│  └──────────┬──────────────────────────┘                        │
│             ▼                                                   │
│  ┌─────────────────────────────────────┐                        │
│  │ LLM API (OpenAI-compatible)         │                        │
│  │  [system] You are a helpful...      │                        │
│  │  [system] [URL context block]       │                        │
│  │  [system] [Notes + OKRs context]    │                        │
│  │  [user]   User's message            │                        │
│  └─────────────────────────────────────┘                        │
└─────────────────────────────────────────────────────────────────┘
```

### Key Files

| File | Role |
|------|------|
| `src/pages/chat/ChatSessionPage.tsx` | Settings panel with 3 checkboxes; `contextSources` state passed to `handleSendMessage()` |
| `src/stores/chatSessionStore.ts` | `sendMessage()` method accepts `contextSources`, conditionally invokes backend commands, builds system message context |
| `src/stores/notesActionEngine.ts` | Note/folder action resolvers, execution, and system prompt |

### Context Sources (3 checkboxes)

| Source | Default | Backend Command | What It Does |
|--------|---------|-----------------|--------------|
| **Notes** | ON | `invoke("search_notes", { query })` | Searches notes via SQLite `LIKE`, takes top 3 results, injects as "Relevant Notes" context |
| **OKRs** | ON | `invoke("list_objectives", { quarter, year })` | Fetches current quarter objectives (auto-detected), injects as "Current OKRs" context |
| **Web Search** | OFF | `invoke("fetch_urls", { urls })` | Detects URLs in the message via regex, fetches each URL's HTML content, injects as context block |

### State Shape

```typescript
// In ChatSessionPage.tsx
const [contextSources, setContextSources] = useState({
  notes: true,
  okrs: true,
  webSearch: false,
});

// Passed to sendMessage
await chatSessionStore.sendMessage(sessionId, content, selectedModel, contextSources);

// sendMessage() signature
async sendMessage(
  sessionId: string,
  content: string,
  providerId?: string,
  contextSources?: { notes?: boolean; okrs?: boolean; webSearch?: boolean }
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

The checkboxes are rendered in the settings panel (gear icon) inside `ChatSessionPage.tsx`:

```tsx
{/* ── Context Sources ── */}
<div>
  <label className="block text-xs font-medium mb-2" style={{ color: "var(--color-text-secondary)" }}>
    Context Sources
  </label>
  <div className="space-y-2">
    <label className="flex items-center gap-2 cursor-pointer">
      <input type="checkbox" checked={contextSources.notes}
        onChange={(e) => setContextSources(prev => ({ ...prev, notes: e.target.checked }))} />
      <span className="text-xs font-medium">Notes</span>
    </label>
    <label className="flex items-center gap-2 cursor-pointer">
      <input type="checkbox" checked={contextSources.okrs}
        onChange={(e) => setContextSources(prev => ({ ...prev, okrs: e.target.checked }))} />
      <span className="text-xs font-medium">OKRs</span>
    </label>
    <label className="flex items-center gap-2 cursor-pointer">
      <input type="checkbox" checked={contextSources.webSearch}
        onChange={(e) => setContextSources(prev => ({ ...prev, webSearch: e.target.checked }))} />
      <span className="text-xs font-medium">Web Search</span>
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

To add a 4th checkbox (e.g., "Tasks" or "Calendar"):

### 1. Add a new state field in `ChatSessionPage.tsx`

```typescript
const [contextSources, setContextSources] = useState({
  notes: true,
  okrs: true,
  webSearch: false,
  tasks: false,   // ← new source, default OFF
});
```

### 2. Add a checkbox in the settings panel

```tsx
<label className="flex items-center gap-2 cursor-pointer">
  <input type="checkbox" checked={contextSources.tasks}
    onChange={(e) => setContextSources(prev => ({ ...prev, tasks: e.target.checked }))} />
  <span className="text-xs font-medium">Tasks</span>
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
| `src/stores/chatSessionStore.ts` | System prompt split into three functions: `getReadCapabilitiesPrompt()`, `getOkrActionPrompt()`, and `getNoteActionPrompt()` |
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

The system prompt was split into three focused functions to keep each concern isolated:

1. **`getReadCapabilitiesPrompt()`** — Describes what the AI can read from workspace context (notes, OKRs, web search results). Always included in the system prompt.
2. **`getOkrActionPrompt()`** — Describes OKR write actions (`create_objective`, `update_key_result`, etc.). Included only when OKRs are available.
3. **`getNoteActionPrompt()`** — Describes note/folder write actions (`create_note`, `update_note`, `delete_note`, `move_note`, `create_folder`, `rename_folder`, `delete_folder`). Included only when notes are available.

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
