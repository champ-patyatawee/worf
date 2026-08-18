import { useState, useRef, useCallback, useLayoutEffect } from "react";
import { Send, Loader2, ImagePlus, X } from "lucide-react";
import { processImageFile, getImageFilesFromDataTransfer } from "../../utils/imageInput";

export function ChatMessageInput({
  onSend,
  isSending,
  placeholder = "Type a message...",
  toolBar,
}: {
  onSend: (content: string, images?: string[]) => void;
  isSending: boolean;
  placeholder?: string;
  toolBar?: React.ReactNode;
}) {
  const [value, setValue] = useState("");
  const [attachedImages, setAttachedImages] = useState<string[]>([]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const sendBtnRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleSend = useCallback(() => {
    const trimmed = value.trim();
    if ((!trimmed && attachedImages.length === 0) || isSending) return;
    onSend(trimmed, attachedImages.length > 0 ? attachedImages : undefined);
    setValue("");
    setAttachedImages([]);
  }, [value, isSending, onSend, attachedImages]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const base = sendBtnRef.current?.offsetHeight ?? 40;
    el.style.minHeight = `${base}px`;
    el.style.height = `${base}px`;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, base), 120)}px`;
  }, [value]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleSend(); }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;
    const urls = await Promise.all(files.map((f) => processImageFile(f)));
    setAttachedImages((prev) => [...prev, ...urls]);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const files = getImageFilesFromDataTransfer(e.clipboardData?.files || null);
    if (files.length > 0) {
      e.preventDefault();
      Promise.all(files.map((f) => processImageFile(f))).then((urls) =>
        setAttachedImages((prev) => [...prev, ...urls])
      );
    }
  };

  return (
    <div className="flex-shrink-0 border-t-2 px-4 py-3" style={{ backgroundColor: "var(--color-bg-primary)", borderColor: "var(--color-border-primary)" }}>
      {attachedImages.length > 0 && (
        <div className="flex flex-wrap gap-2 mb-2">
          {attachedImages.map((url, i) => (
            <div key={i} className="relative">
              <img src={url} alt={`Attached ${i + 1}`} className="h-16 w-16 object-cover rounded-[var(--radius-md)] border-2"
                style={{ borderColor: "var(--color-border-primary)" }} />
              <button
                onClick={() => setAttachedImages((prev) => prev.filter((_, j) => j !== i))}
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full flex items-center justify-center"
                style={{ backgroundColor: "white", color: "var(--color-text-primary)", boxShadow: "var(--shadow-sm)" }}
                aria-label="Remove image"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="relative flex items-center w-full gap-2">
        {/* Left side: tool icons */}
        <div className="flex items-center gap-1 flex-shrink-0">
          {toolBar}
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            className="w-10 h-10 flex items-center justify-center rounded-[var(--radius-md)] border-2 transition-colors hover:bg-[var(--color-bg-hover)] disabled:opacity-40 flex-shrink-0"
            style={{ color: "var(--color-text-tertiary)", borderColor: "transparent" }}
            aria-label="Attach image"
          >
            <ImagePlus className="w-4 h-4" />
          </button>
        </div>

        {/* Textarea */}
        <textarea ref={inputRef} rows={1} value={value} onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown} onPaste={handlePaste} placeholder={placeholder}
          className="flex-1 min-w-0 resize-none rounded-[var(--radius-md)] border-2 px-3 py-2 text-sm outline-none"
          style={{ backgroundColor: "var(--color-bg-secondary)", borderColor: "var(--color-border-primary)", color: "var(--color-text-primary)", minHeight: 40, maxHeight: 120 }} />

        {/* Send button */}
        <button ref={sendBtnRef} onClick={handleSend} disabled={(!value.trim() && attachedImages.length === 0) || isSending}
          className="flex items-center justify-center w-10 h-10 rounded-[var(--radius-md)] border-2 flex-shrink-0"
          style={{ backgroundColor: value.trim() || attachedImages.length > 0 ? "var(--color-accent-primary)" : "var(--color-bg-tertiary)", color: value.trim() || attachedImages.length > 0 ? "white" : "var(--color-text-tertiary)", borderColor: "var(--color-border-primary)" }}>
          {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
        </button>
      </div>
      <input type="file" accept="image/*" multiple ref={fileInputRef} onChange={handleFileChange} style={{ display: "none" }} />
    </div>
  );
}
