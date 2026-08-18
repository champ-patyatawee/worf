import { Bot, Check, Copy, User } from "lucide-react";
import type { ChatMessage } from "../../stores/chatSessionStore";
import { chatSessionStore } from "../../stores/chatSessionStore";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { UrlSourceCard } from "./UrlSourceCard";
import { OkrActionCard } from "./OkrActionCard";
import { useState } from "react";
import { parseActions, stripActionBlocks, executeAction } from "../../stores/okrActionEngine";
import type { OkrAction } from "../../stores/okrActionEngine";
import { cleanAiContent } from "../../stores/chatSessionStore";

function extractActionBlock(content: string): string {
  const idx = content.indexOf("[action]");
  if (idx === -1) return "";
  return content.slice(idx).trim();
}

export function AIMessage({ message, isStreaming }: { message: ChatMessage; isStreaming?: boolean }) {
  const isUser = message.role === "user";

  // Parse action blocks before useState hooks so the lazy initializer can reference them
  const displayContent = !isUser ? cleanAiContent(stripActionBlocks(message.content)) : message.content;
  const actions: OkrAction[] = !isUser ? parseActions(message.content) : [];
  const actionBlockRaw = !isUser ? extractActionBlock(message.content) : "";
  const hasActions = actions.length > 0;

  const [copied, setCopied] = useState(false);
  const [actionStatuses, setActionStatuses] = useState<Record<number, "pending" | "executing" | "done" | "error">>(() => {
    const initial: Record<number, "pending" | "executing" | "done" | "error"> = {};
    actions.forEach((_, i) => {
      if (chatSessionStore.isActionExecuted(message.id, i)) {
        initial[i] = "done";
      }
    });
    return initial;
  });
  const [actionErrors, setActionErrors] = useState<Record<number, string>>({});
  const [cancelledActions, setCancelledActions] = useState<Set<number>>(new Set());

  const visibleActions = actions.filter((_, i) => !cancelledActions.has(i));

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard write failed silently
    }
  };

  return (
    <div className={`flex gap-3 px-4 py-3 group ${isUser ? "" : "bg-[var(--color-bg-tertiary)]"}`}>
      <div className={`w-8 h-8 rounded-full border-2 flex items-center justify-center flex-shrink-0 mt-0.5 ${isUser ? "border-[var(--color-accent-primary)] bg-[var(--color-accent-subtle)]" : "border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)]"}`}>
        {isUser ? <User className="w-4 h-4" style={{ color: "var(--color-accent-primary)" }} /> : <Bot className="w-4 h-4" style={{ color: "var(--color-text-secondary)" }} />}
      </div>
      <div className="flex-1 min-w-0 overflow-hidden">
        <div className="flex items-center gap-2 text-xs font-bold mb-1" style={{ color: isUser ? "var(--color-accent-primary)" : "var(--color-text-secondary)" }}>
          <span>{isUser ? "You" : "AI"}</span>
          {isStreaming && <span className="animate-pulse" style={{ color: "var(--color-accent-primary)" }}>...</span>}
          {!isUser && !isStreaming && (
            <button
              onClick={handleCopy}
              className="ml-auto opacity-0 group-hover:opacity-100 transition-opacity p-1 rounded border border-[var(--color-border-primary)] bg-[var(--color-bg-secondary)] hover:bg-[var(--color-bg-tertiary)]"
              aria-label={copied ? "Copied" : "Copy message"}
            >
              {copied ? (
                <Check className="w-3.5 h-3.5" style={{ color: "var(--color-accent-primary)" }} />
              ) : (
                <Copy className="w-3.5 h-3.5" style={{ color: "var(--color-text-secondary)" }} />
              )}
            </button>
          )}
        </div>
        <div className="prose prose-sm max-w-none" style={{ color: "var(--color-text-primary)" }}>
          {isUser ? (
            <p style={{ whiteSpace: "pre-wrap" }}>{message.content}</p>
          ) : (
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{displayContent}</ReactMarkdown>
          )}
        </div>
        {isUser && message.images && message.images.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-2">
            {message.images.map((src, idx) => (
              <img key={idx} src={src} alt={`Attached ${idx + 1}`}
                className="h-24 w-24 object-cover rounded-[var(--radius-md)] border-2"
                style={{ borderColor: "var(--color-border-primary)" }} />
            ))}
          </div>
        )}
        {/* Agent thinking collapsible */}
        {actionBlockRaw && (
          <details open={isStreaming} className="mt-2 group">
            <summary
              className="text-[11px] font-semibold cursor-pointer select-none hover:opacity-80 transition-opacity"
              style={{ color: "var(--color-text-tertiary)" }}
            >
              {isStreaming ? "Agent thinking..." : "Agent reasoning" + (hasActions ? ` · ${actions.length} action${actions.length > 1 ? "s" : ""}` : "")}
            </summary>
            <pre
              className="text-[11px] mt-1.5 p-2.5 rounded-[var(--radius-sm)] border-2 whitespace-pre-wrap overflow-x-auto"
              style={{
                backgroundColor: "var(--color-bg-tertiary)",
                borderColor: "var(--color-border-secondary)",
                color: "var(--color-text-secondary)",
              }}
            >
              {actionBlockRaw}
            </pre>
          </details>
        )}
        {/* URL source cards */}
        {message.url_contexts && message.url_contexts.length > 0 && (
          <UrlSourceCard sources={message.url_contexts} />
        )}
        {/* OKR Action Cards */}
        {visibleActions.length > 0 && !isStreaming && (
          <div className="space-y-2 mt-1">
            {visibleActions.map((action, i) => {
              const originalIndex = actions.indexOf(action);
              return (
                <OkrActionCard
                  key={originalIndex}
                  type={action.type}
                  label={action.label}
                  data={action.data}
                  status={actionStatuses[originalIndex] || "pending"}
                  errorMessage={actionErrors[originalIndex]}
                  onConfirm={async () => {
                    // Prevent re-execution of already-completed actions
                    if (chatSessionStore.isActionExecuted(message.id, originalIndex)) {
                      setActionStatuses(prev => ({ ...prev, [originalIndex]: "done" }));
                      return;
                    }
                    setActionStatuses(prev => ({ ...prev, [originalIndex]: "executing" }));
                    setActionErrors(prev => { const next = { ...prev }; delete next[originalIndex]; return next; });
                    const result = await executeAction(action);
                    if (result.success) {
                      setActionStatuses(prev => ({ ...prev, [originalIndex]: "done" }));
                      chatSessionStore.markActionExecuted(message.id, originalIndex);
                    } else {
                      setActionStatuses(prev => ({ ...prev, [originalIndex]: "error" }));
                      setActionErrors(prev => ({ ...prev, [originalIndex]: result.message }));
                    }
                  }}
                  onCancel={() => {
                    setCancelledActions(prev => new Set([...prev, originalIndex]));
                  }}
                />
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
