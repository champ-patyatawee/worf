import { invoke } from "@tauri-apps/api/core";
import { getReadCapabilitiesPrompt, getOkrActionPrompt } from "./okrActionEngine";
import { getNoteActionPrompt } from "./notesActionEngine";
import { getProjectActionPrompt } from "./projectActionEngine";
import { buildContentParts } from "../utils/imageInput";

export interface ChatSession {
  id: string;
  title?: string;
  model_id?: string;
  prompt_template_id?: string;
  created_at: string;
  updated_at: string;
}

export interface FetchResult {
  url: string;
  title: string;
  content: string;
  error?: string;
}

export interface UrlContext {
  id: string;
  message_id: string;
  url: string;
  title: string;
  content: string;
  created_at: string;
}

export interface ChatMessage {
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  url_contexts?: FetchResult[];
  images?: string[];
}

// ── URL helpers ──

const URL_REGEX = /https?:\/\/[^\s<>"'\]\)`]+/g;

export function extractUrls(text: string): string[] {
  const matches = text.match(URL_REGEX);
  if (!matches) return [];
  // Deduplicate
  const unique = [...new Set(matches)];
  // Strip trailing punctuation from each URL
  return unique.map((url) => url.replace(/[.,;:!?)]+$/, ""));
}

// Check if a URL has already been fetched in existing messages
function hasUrlInHistory(url: string, msgs: ChatMessage[]): boolean {
  return msgs.some((m) =>
    m.url_contexts?.some((ctx) => ctx.url === url)
  );
}

function formatContextBlock(results: FetchResult[]): string {
  const parts = results
    .filter((r) => !r.error)
    .map(
      (r, i) =>
        `--- Page ${i + 1} ---\nURL: ${r.url}\nTitle: ${r.title}\nContent:\n${r.content}`
    );

  if (parts.length === 0) return "";

  return (
    `The user has shared the following webpages. Use this content to answer their questions accurately. Cite sources using [1], [2], etc. at relevant points.\n\n` +
    parts.join("\n\n")
  );
}

// Strip hallucinated placeholder tokens (e.g. "🔍🔍🔍" fake search indicators) from AI output.
const PLACEHOLDER_RE = /(?:🔍|⏳|💭|🧠|🤔){1,}/g;
const PLACEHOLDER_ONLY_LINE_RE = /^\s*(?:🔍|⏳|💭|🧠|🤔)[\s🔍⏳💭🧠🤔]*\s*(?:$|\n)/gm;

export function cleanAiContent(content: string): string {
  if (!content) return content;
  let out = content;
  // Remove standalone placeholder-only lines (leading run, middle, trailing run)
  out = out.replace(PLACEHOLDER_ONLY_LINE_RE, "");
  // Remove placeholder runs embedded within text (e.g. "…ครับ 🔍🔍🔍")
  out = out.replace(PLACEHOLDER_RE, "");
  return out.trim();
}

// Always-on output rules appended to the system prompt regardless of template.
function getOutputStyleFooter(): string {
  return (
    `\n\n## Output Rules\n` +
    `- Always respond in the same language as the user's message.\n` +
    `- Never output placeholder emoji sequences (🔍, ⏳, 💭, etc.) or simulate searching/thinking — answer directly.\n` +
    `- When web page content was provided, cite sources with [1], [2] etc.; otherwise answer from your own knowledge.\n` +
    `- Do not invent data from the user's workspace (notes, OKRs, projects). If the data is not in your context, say you don't have it.`
  );
}

// ── Module-level store — no Zustand dependency ──
type Listener = () => void;
const listeners = new Set<Listener>();

let sessions: ChatSession[] = [];
let activeSessionId: string | null = null;
let messages: ChatMessage[] = [];
let isLoading = false;
let sendingSessions: Record<string, boolean> = {};
let isFetchingUrl = false;
let hasMore = false;
let isLoadingMore = false;
let error: string | null = null;

// Track executed actions to prevent re-trigger after page switch
const executedActions: Set<string> = new Set();

function emit() { listeners.forEach((l) => l()); }

function subscribe(l: Listener) { listeners.add(l); return () => { listeners.delete(l); }; }
function getSnapshot() { return {}; }

export const chatSessionStore = {
  subscribe, getSnapshot,

  get sessions() { return sessions; },
  get activeSessionId() { return activeSessionId; },
  get messages() { return messages; },
  get isLoading() { return isLoading; },
  get isSending() { return Object.values(sendingSessions).some(v => v); },
  isSessionSending(sessionId: string): boolean {
    return !!sendingSessions[sessionId];
  },
  get isFetchingUrl() { return isFetchingUrl; },
  get hasMore() { return hasMore; },
  get isLoadingMore() { return isLoadingMore; },
  get error() { return error; },

  get isActionExecuted() {
    return (messageId: string, actionIndex: number) => executedActions.has(`${messageId}-${actionIndex}`);
  },
  markActionExecuted(messageId: string, actionIndex: number) {
    executedActions.add(`${messageId}-${actionIndex}`);
  },

  async fetchSessions() {
    isLoading = true; emit();
    try {
      sessions = await invoke<ChatSession[]>("list_chat_sessions");
    } catch (e: any) { error = e.message; }
    isLoading = false; emit();
  },

  async createSession(data?: { title?: string; model_id?: string; prompt_template_id?: string }) {
    const session = await invoke<ChatSession>("create_chat_session", {
      title: data?.title || null,
      modelId: data?.model_id || null,
      promptTemplateId: data?.prompt_template_id || null,
    });
    sessions = [session, ...sessions];
    activeSessionId = session.id;
    messages = [];
    emit();
    return session;
  },

  async updateSession(id: string, data: { title?: string; model_id?: string; prompt_template_id?: string }) {
    const updated = await invoke<ChatSession>("update_chat_session", {
      id, title: data.title || null, modelId: data.model_id || null, promptTemplateId: data.prompt_template_id || null,
    });
    sessions = sessions.map((s) => (s.id === id ? updated : s));
    emit();
  },

  async deleteSession(id: string) {
    await invoke("delete_chat_session", { id });
    sessions = sessions.filter((s) => s.id !== id);
    if (activeSessionId === id) { activeSessionId = null; messages = []; }
    emit();
  },

  setActiveSession(id: string | null) {
    activeSessionId = id;
    messages = [];
    emit();
  },

  async fetchMessages(sessionId: string) {
    const msgs = await invoke<ChatMessage[]>("get_chat_messages", { chatId: sessionId, before: null, limit: 11 });
    // Enrich messages with URL contexts
    for (const msg of msgs) {
      try {
        const contexts = await invoke<UrlContext[]>("get_url_contexts", { messageId: msg.id });
        if (contexts.length > 0) {
          msg.url_contexts = contexts.map((c) => ({
            url: c.url,
            title: c.title,
            content: c.content,
          }));
        }
      } catch { /* ignore — contexts may not exist for older messages */ }
      try {
        const imgs = await invoke<string[]>("get_message_images", { messageId: msg.id });
        if (imgs.length > 0) msg.images = imgs;
      } catch { /* ignore — images may not exist for older messages */ }
    }
    hasMore = msgs.length > 10;
    messages = msgs.slice(-10); // keep 10 newest (chronological order, so last 10)
    emit();
  },

  async fetchMoreMessages(sessionId: string, before: string) {
    isLoadingMore = true; emit();
    const msgs = await invoke<ChatMessage[]>("get_chat_messages", { chatId: sessionId, before, limit: 20 });
    for (const msg of msgs) {
      try {
        const contexts = await invoke<UrlContext[]>("get_url_contexts", { messageId: msg.id });
        if (contexts.length > 0) {
          msg.url_contexts = contexts.map((c) => ({
            url: c.url,
            title: c.title,
            content: c.content,
          }));
        }
      } catch { /* ignore */ }
      try {
        const imgs = await invoke<string[]>("get_message_images", { messageId: msg.id });
        if (imgs.length > 0) msg.images = imgs;
      } catch { /* ignore */ }
    }
    messages = [...msgs, ...messages];
    hasMore = msgs.length > 0;
    isLoadingMore = false; emit();
  },

  async sendMessage(
    sessionId: string,
    content: string,
    providerId?: string,
    contextSources?: { notes?: boolean; okrs?: boolean; webSearch?: boolean; projects?: boolean },
    images?: string[]
  ) {
    sendingSessions[sessionId] = true; error = null; emit();

    // ── Step 1: Detect URLs in message ──
    let fetchedContexts: FetchResult[] = [];

    if (contextSources?.webSearch !== false) {  // default: enabled (existing behavior)
      const urls = extractUrls(content);
      const newUrls = urls.filter((url) => !hasUrlInHistory(url, messages));

      if (newUrls.length > 0) {
        isFetchingUrl = true; emit();
        try {
          const results = await invoke<FetchResult[]>("fetch_urls", { urls: newUrls });
          fetchedContexts = results;
          // Show error for failed URLs but don't block
          const failed = results.filter((r) => r.error);
          if (failed.length > 0) {
            console.warn("Failed to fetch some URLs:", failed.map((f) => `${f.url}: ${f.error}`));
          }
        } catch (e: any) {
          console.warn("URL fetch failed:", e.message);
          // Non-blocking — continue without context
        }
        isFetchingUrl = false; emit();
      }
    }

    // ── Gather workspace context (notes + OKRs) ──
    let workspaceContext = "";
    const contextParts: string[] = [];

    if (contextSources?.notes) {
      try {
        // Fetch most recent notes and folders for context enrichment
        const [allNotes, folders] = await Promise.all([
          invoke<any[]>("list_notes", {}),
          invoke<any[]>("list_folders"),
        ]);
        const folderMap = Object.fromEntries(
          (folders || []).map((f: any) => [f.id, f.name])
        );
        const topNotes = allNotes.slice(0, 3);
        if (topNotes.length > 0) {
          const excerpts = topNotes.map((n: any) => {
            const folderName = n.folder_id ? folderMap[n.folder_id] || null : null;
            let line = `- ${n.title} [ID: ${n.id}]`;
            if (folderName) line += ` (folder: ${folderName})`;
            if (n.tags) line += ` (tags: ${n.tags})`;
            line += `\n  ${(n.content || "").substring(0, 200)}`;
            return line;
          });
          contextParts.push(`## Recent Notes\n${excerpts.join("\n\n")}`);
        }
      } catch (e: any) {
        console.warn("Failed to fetch notes:", e.message);
      }
    }

    if (contextSources?.okrs) {
      try {
        const now = new Date();
        const quarter = `Q${Math.ceil((now.getMonth() + 1) / 3)}`;
        const year = now.getFullYear();
        const objectives = await invoke<any[]>("list_objectives", { quarter, year });

        if (objectives.length > 0) {
          // Fetch full objective details including key results (in parallel)
          const objectiveDetails = await Promise.all(
            objectives.map((o: any) =>
              invoke<any>("get_objective", { id: o.id }).catch(() => null)
            )
          );

          const lines = objectiveDetails.filter(Boolean).map((obj: any) => {
            const o = obj.objective || obj;
            const krs = obj.key_results || [];
            let line = `- ${o.title} (ID: ${o.id}, ${Math.round((o.progress || 0) * 100)}% complete)`;

            if (krs.length > 0) {
              const krLines = krs.map(
                (kr: any) =>
                  `  - KR [ID: ${kr.id}]: ${kr.title} (${kr.current_value ?? 0}/${kr.target_value} ${kr.unit || ""}, confidence: ${kr.confidence ?? "?"}/10)`
              );
              line += `\n${krLines.join("\n")}`;
            } else {
              line += `\n  (no key results yet)`;
            }

            return line;
          });

          contextParts.push(`## Current OKRs (${quarter} ${year})\n${lines.join("\n")}`);
        }
      } catch (e: any) {
        console.warn("Failed to fetch OKRs:", e.message);
      }
    }

    // ── Projects context ──
    if (contextSources?.projects) {
      try {
        const boards = await invoke<any[]>("list_boards");
        // Fetch all sprints for name resolution
        const allSprints: Record<string, string> = {};
        try {
          for (const b of boards) {
            const sprints = await invoke<any[]>("list_sprints", { boardId: b.id }).catch(() => []);
            for (const s of sprints) {
              allSprints[s.id] = s.name;
            }
          }
        } catch {}

        const boardDetails = await Promise.all(
          boards.map((b: any) =>
            invoke<any>("get_board", { idOrSlug: b.id }).catch(() => null)
          )
        );

        const projLines = boardDetails.filter(Boolean).map((b: any) => {
          const tasks = b.tasks || [];
          const lines: string[] = [];
          lines.push(`- ${b.name} (ID: ${b.id})`);

          if (tasks.length === 0) {
            lines.push(`  (empty project)`);
          } else {
            // Group by status
            const statusOrder = ["todo", "in_progress", "done"];
            for (const status of statusOrder) {
              const statusTasks = tasks.filter((t: any) => t.status === status);
              if (statusTasks.length === 0) continue;
              const label = status === "todo" ? "To Do" : status === "in_progress" ? "In Progress" : "Done";
              lines.push(`  [${label}]`);
              for (const t of statusTasks) {
                let taskLine = `    - ${t.title}`;
                if (t.priority && t.priority !== "medium") taskLine += ` (${t.priority})`;
                if (t.due_date) taskLine += ` · due ${t.due_date}`;
                if (t.sprint_id) {
                  const sprintName = allSprints[t.sprint_id] || t.sprint_id;
                  taskLine += ` · sprint: ${sprintName}`;
                } else {
                  taskLine += ` · backlog`;
                }
                lines.push(taskLine);
              }
            }
          }
          return lines.join("\n");
        });

        if (projLines.length > 0) {
          contextParts.push(`## Projects Overview\n${projLines.join("\n")}`);
        }

        // Tasks due in next 7 days
        const today = new Date().toISOString().split("T")[0];
        const nextWeek = new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0];
        try {
          const dueTasks = await invoke<any[]>("list_tasks_by_date_range", {
            startDate: today,
            endDate: nextWeek,
          });
          if (dueTasks.length > 0) {
            const dueLines = dueTasks.map((t: any) =>
              `- ${t.title} · due ${t.due_date} · ${t.priority} priority`
            );
            contextParts.push(`## Tasks Due Soon (next 7 days)\n${dueLines.join("\n")}`);
          }
        } catch {
          // list_tasks_by_date_range may not exist yet
        }
      } catch (e: any) {
        console.warn("Failed to fetch projects:", e.message);
      }
    }

    if (contextParts.length > 0) {
      workspaceContext =
        "The user has the following workspace data available. Use it to provide accurate, context-aware answers. When referencing notes or OKRs, mention them by name.\n\n" +
        contextParts.join("\n\n");
    }

    // Optimistic user message (with URL contexts if any)
    const optId = `opt-${Date.now()}`;
    const optMsg: ChatMessage = {
      id: optId,
      chat_id: sessionId,
      role: "user",
      content,
      created_at: new Date().toISOString(),
      url_contexts: fetchedContexts.length > 0 ? fetchedContexts : undefined,
      images: images && images.length > 0 ? images : undefined,
    };
    messages = [...messages, optMsg];
    emit();

    try {
      // Save user message to backend
      const userMsg = await invoke<ChatMessage>("create_chat_message", { chatId: sessionId, role: "user", content });

      // Save attached images if any
      if (images && images.length > 0) {
        try {
          await invoke("save_message_images", { messageId: userMsg.id, images });
        } catch (e: any) {
          console.warn("Failed to save message images:", e.message);
        }
      }

      // Save URL contexts if any
      if (fetchedContexts.length > 0) {
        await invoke("save_url_contexts", { messageId: userMsg.id, contexts: fetchedContexts });
      }

      // Get AI response — call LLM directly from frontend
      const provider = await getProvider(providerId);
      if (!provider) throw new Error("No AI provider configured. Go to Settings > AI Provider.");

      // Build messages array with system prompt
      const sessionData = await invoke<any[]>("list_chat_sessions");
      const currentSession = sessionData.find((s: any) => s.id === sessionId);

      // Get prompt template if set
      let systemPrompt = "You are a helpful AI assistant.";
      if (currentSession?.prompt_template_id) {
        const templates = await invoke<any[]>("list_prompt_templates");
        const tpl = templates.find((t: any) => t.id === currentSession.prompt_template_id);
        if (tpl) systemPrompt = tpl.content;
      }
      systemPrompt += getReadCapabilitiesPrompt();
      if (contextSources?.okrs) systemPrompt += getOkrActionPrompt();
      if (contextSources?.notes) systemPrompt += getNoteActionPrompt();
      if (contextSources?.projects) systemPrompt += getProjectActionPrompt();
      systemPrompt += getOutputStyleFooter();

      const history = await invoke<ChatMessage[]>("get_chat_messages", { chatId: sessionId, before: null, limit: 50 });
      const enrichedHistory = await Promise.all(
        history.map(async (m) => {
          if (m.role !== "user") return m;
          try {
            const imgs = await invoke<string[]>("get_message_images", { messageId: m.id });
            return { ...m, images: imgs.length ? imgs : undefined };
          } catch {
            return m;
          }
        })
      );
      const apiMessages: { role: string; content: string | { type: string; text?: string; image_url?: { url: string } }[] }[] = [
        { role: "system", content: systemPrompt },
      ];

      // Inject URL contexts as system message
      const contextBlock = formatContextBlock(fetchedContexts);
      if (contextBlock) {
        apiMessages.push({ role: "system", content: contextBlock });
      }

      // Inject workspace context (notes + OKRs + Projects)
      if (workspaceContext) {
        apiMessages.push({ role: "system", content: workspaceContext });
      }

      // Current user message with optional images
      const currentUserMessage = { role: "user", content: buildContentParts(content, images) };

      // Add history — also inject URL contexts and images from history (oldest → newest, before the current message)
      for (const m of enrichedHistory) {
        if (m.id === userMsg.id) continue;
        if (m.role === "assistant") {
          apiMessages.push({ role: m.role, content: cleanAiContent(m.content) });
          continue;
        }
        let userText = m.content;
        if (m.url_contexts && m.url_contexts.length > 0) {
          const histContextBlock = formatContextBlock(m.url_contexts);
          if (histContextBlock) {
            userText = `[Previously shared webpage context]\n${histContextBlock}\n\nUser message: ${m.content}`;
          }
        }
        apiMessages.push({ role: "user", content: buildContentParts(userText, m.images) });
      }

      // Current user message goes LAST — conversation must be in chronological order
      apiMessages.push(currentUserMessage);

      const response = await fetch(provider.api_url, {
        method: "POST",
        headers: { Authorization: `Bearer ${provider.api_key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: provider.model, messages: apiMessages, stream: true }),
      });

      if (!response.ok) throw new Error(`AI API error: ${response.status}`);

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let fullContent = "";

      // Replace optimistic with real user message (attach URL contexts)
      const enrichedUserMsg: ChatMessage = {
        ...userMsg,
        url_contexts: fetchedContexts.length > 0 ? fetchedContexts : undefined,
        images: images && images.length > 0 ? images : undefined,
      };
      messages = messages.map((m) => (m.id === optId ? enrichedUserMsg : m));
      emit();

      // Stream assistant message
      const streamMsgId = `stream-${Date.now()}`;
      messages = [...messages, { id: streamMsgId, chat_id: sessionId, role: "assistant", content: "", created_at: new Date().toISOString() }];
      emit();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value);
        const lines = text.split("\n");
        for (const line of lines) {
          if (line.startsWith("data: ") && line !== "data: [DONE]") {
            try {
              const parsed = JSON.parse(line.slice(6));
              const chunk = parsed.choices?.[0]?.delta?.content || "";
              fullContent += chunk;
              messages = messages.map((m) => (m.id === streamMsgId ? { ...m, content: cleanAiContent(fullContent) } : m));
              emit();
            } catch {}
          }
        }
      }

      // Save assistant message
      if (fullContent) {
        const assistantMsg = await invoke<ChatMessage>("create_chat_message", { chatId: sessionId, role: "assistant", content: cleanAiContent(fullContent) });
        messages = messages.map((m) => (m.id === streamMsgId ? assistantMsg : m));
      }

      // Refresh sessions to get auto-generated title
      await chatSessionStore.fetchSessions();

    } catch (e: any) {
      error = e.message;
      delete sendingSessions[sessionId];
      messages = messages.filter((m) => !m.id.startsWith("opt-") && !m.id.startsWith("stream-"));
    }
    delete sendingSessions[sessionId]; emit();
  },
};

async function getProvider(providerId?: string): Promise<{ api_url: string; api_key: string; model: string } | null> {
  try {
    const providers = await invoke<any[]>("list_providers");
    let p = providerId ? providers.find((pr) => pr.id === providerId) : null;
    if (!p) p = providers.find((pr) => pr.is_default && pr.is_active) ?? providers.find((pr) => pr.is_active);
    if (!p) return null;
    let url = p.api_url;
    if (!url.includes("/chat/completions")) url = url.replace(/\/?$/, "/chat/completions");
    return { api_url: url, api_key: p.api_key, model: p.model };
  } catch { return null; }
}
