import { Target, Pencil, Trash2, Loader2, Check, X } from "lucide-react";

interface OkrActionCardProps {
  type: string;
  label: string;
  data: Record<string, any>;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
  status: "pending" | "executing" | "done" | "error";
  errorMessage?: string;
}

function getIcon(type: string) {
  if (type.startsWith("create")) return Target;
  if (type.startsWith("update")) return Pencil;
  if (type.startsWith("delete")) return Trash2;
  return Target;
}

export function OkrActionCard({
  type,
  label,
  onConfirm,
  onCancel,
  status,
  errorMessage,
}: OkrActionCardProps) {
  const Icon = getIcon(type);

  const bgColor =
    status === "done"
      ? "rgba(74, 222, 128, 0.1)"
      : status === "error"
        ? "rgba(251, 113, 133, 0.1)"
        : "var(--color-bg-tertiary)";

  const borderColor =
    status === "done"
      ? "#22C55E"
      : status === "error"
        ? "#FB7185"
        : "var(--color-border-primary)";

  return (
    <div
      className="mt-3 p-3 rounded-[var(--radius-md)] border-2"
      style={{ backgroundColor: bgColor, borderColor }}
    >
      {/* Header */}
      <div className="flex items-center gap-2 mb-2">
        <Icon className="w-4 h-4" style={{ color: "var(--color-accent-primary)" }} />
        <span className="text-xs font-semibold" style={{ color: "var(--color-text-secondary)" }}>
          Proposed Action
        </span>
        <span
          className="ml-auto text-[10px] font-bold px-1.5 py-0.5 rounded-full border"
          style={{
            color: "var(--color-text-tertiary)",
            borderColor: "var(--color-border-primary)",
            backgroundColor: "var(--color-bg-primary)",
          }}
        >
          {type}
        </span>
      </div>

      {/* Label */}
      <p className="text-sm font-bold mb-2" style={{ color: "var(--color-text-primary)" }}>
        {label}
      </p>

      {/* Status-specific content */}
      {status === "pending" && (
        <div className="flex items-center gap-2">
          <button
            onClick={onConfirm}
            className="btn-brutal flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[var(--radius-md)] border-2"
            style={{
              backgroundColor: "var(--color-accent-primary)",
              borderColor: "var(--color-accent-primary)",
              color: "#FFFFFF",
            }}
          >
            <Check className="w-3.5 h-3.5" />
            Confirm
          </button>
          <button
            onClick={onCancel}
            className="btn-brutal flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[var(--radius-md)] border-2"
            style={{
              backgroundColor: "var(--color-bg-secondary)",
              borderColor: "var(--color-border-primary)",
              color: "var(--color-text-secondary)",
            }}
          >
            <X className="w-3.5 h-3.5" />
            Cancel
          </button>
        </div>
      )}

      {status === "executing" && (
        <div className="flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin" style={{ color: "var(--color-accent-primary)" }} />
          <span className="text-xs font-medium" style={{ color: "var(--color-text-secondary)" }}>
            Executing...
          </span>
        </div>
      )}

      {status === "done" && (
        <div className="flex items-center gap-2">
          <Check className="w-4 h-4" style={{ color: "#22C55E" }} />
          <span className="text-xs font-bold" style={{ color: "#22C55E" }}>
            {label}
          </span>
        </div>
      )}

      {status === "error" && (
        <div>
          <div className="flex items-center gap-2 mb-2">
            <X className="w-4 h-4" style={{ color: "#FB7185" }} />
            <span className="text-xs font-medium" style={{ color: "#FB7185" }}>
              {errorMessage || "An error occurred"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onConfirm}
              className="btn-brutal flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[var(--radius-md)] border-2"
              style={{
                backgroundColor: "var(--color-accent-primary)",
                borderColor: "var(--color-accent-primary)",
                color: "#FFFFFF",
              }}
            >
              <Loader2 className="w-3.5 h-3.5" />
              Retry
            </button>
            <button
              onClick={onCancel}
              className="btn-brutal flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-[var(--radius-md)] border-2"
              style={{
                backgroundColor: "var(--color-bg-secondary)",
                borderColor: "var(--color-border-primary)",
                color: "var(--color-text-secondary)",
              }}
            >
              <X className="w-3.5 h-3.5" />
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
