import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

// ── Mock Tauri invoke (hoisted by Vitest before imports) ──
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import { chatSessionStore } from "../stores/chatSessionStore";
import { ChatSessionPage } from "../pages/chat/ChatSessionPage";

// ═══════════════════════════════════════════════════════════════════════════════
// Mock Data
// ═══════════════════════════════════════════════════════════════════════════════

const mockNotes = [
  { id: "1", title: "Q2 Strategy", slug: "q2-strategy", snippet: "Q2 strategy focuses on user engagement...", tags: "strategy,q2" },
  { id: "2", title: "Sprint Review", slug: "sprint-review", snippet: "Completed 8 of 12 tasks this sprint...", tags: "sprint" },
];

const mockObjectives = [
  { id: "o1", title: "Improve user engagement", quarter: "2026-Q2", year: 2026, progress: 0.45 },
  { id: "o2", title: "Reduce churn", quarter: "2026-Q2", year: 2026, progress: 0.3 },
];

const mockProvider = {
  id: "p1", name: "Test Provider", api_url: "https://api.test.com/v1",
  api_key: "test-key", model: "test-model", is_active: true,
};

const mockSession = { id: "session-1", title: "Test Session" };

// ═══════════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════════

/** Creates a mock streaming HTTP response (duck-typed, no ReadableStream needed) */
function createStreamResponse() {
  let calls = 0;
  const encoder = new TextEncoder();
  return {
    ok: true,
    body: {
      getReader() {
        return {
          read() {
            if (calls === 0) {
              calls++;
              return Promise.resolve({
                done: false,
                value: encoder.encode(
                  'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: [DONE]\n\n'
                ),
              });
            }
            return Promise.resolve({ done: true, value: undefined });
          },
        };
      },
    },
  };
}

/** Mock scrollIntoView (not available in jsdom) */
const scrollIntoViewMock = vi.fn();

/** Default invoke handler — covers all calls during sendMessage lifecycle */
function defaultInvoke(cmd: string, args?: any) {
  switch (cmd) {
    case "search_notes":
      return Promise.resolve(mockNotes);
    case "list_objectives":
      return Promise.resolve(mockObjectives);
    case "fetch_urls":
      return Promise.resolve([]);
    case "create_chat_message":
      return Promise.resolve({
        id: `msg-${Date.now()}`,
        chat_id: args?.chatId,
        role: args?.role,
        content: args?.content,
        created_at: new Date().toISOString(),
      });
    case "list_providers":
      return Promise.resolve([mockProvider]);
    case "list_chat_sessions":
      return Promise.resolve([mockSession]);
    case "get_chat_messages":
      return Promise.resolve([]);
    case "list_prompt_templates":
      return Promise.resolve([]);
    case "save_url_contexts":
      return Promise.resolve(undefined);
    case "get_url_contexts":
      return Promise.resolve([]);
    default:
      return Promise.resolve(undefined);
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// Setup / Teardown
// ═══════════════════════════════════════════════════════════════════════════════

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  // Mock scrollIntoView (not available in jsdom)
  window.HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;
  scrollIntoViewMock.mockClear();
  // Reset chat session store internal state
  chatSessionStore.setActiveSession(null);
  // Wire up default invoke mock
  vi.mocked(invoke).mockImplementation(defaultInvoke);
  // Mock global fetch for the LLM streaming call
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(createStreamResponse()));
});

afterEach(() => {
  cleanup();
});

// ═══════════════════════════════════════════════════════════════════════════════
// Tests
// ═══════════════════════════════════════════════════════════════════════════════

describe("Context Sources", () => {

  // ────────────────────────────────────────────────────────────────────────────
  // Test 1: UI rendering of context source checkboxes
  // ────────────────────────────────────────────────────────────────────────────

  describe("UI: Settings panel checkboxes", () => {
    it("renders Notes, OKRs, and Web Search checkboxes in settings panel with correct defaults", async () => {
      render(
        <MemoryRouter initialEntries={["/ai-chat/test-session"]}>
          <Routes>
            <Route path="/ai-chat/:sessionId" element={<ChatSessionPage />} />
          </Routes>
        </MemoryRouter>
      );

      // Wait for the component to finish initial data fetches and render
      await waitFor(() => {
        expect(screen.getByText("AI Chat")).toBeTruthy();
      });

      // Click the settings button (first button — settings icon in the header, send button is at the bottom)
      const buttons = screen.getAllByRole("button");
      const settingsButton = buttons.find((btn) => btn.querySelector(".lucide-settings2"))!;
      fireEvent.click(settingsButton);

      // Verify all three context source options are rendered
      expect(await screen.findByText("Notes")).toBeTruthy();
      expect(screen.getByText("OKRs")).toBeTruthy();
      expect(screen.getByText("Web Search")).toBeTruthy();

      // Verify default checked state
      const notesCheckbox = screen.getByLabelText("Notes") as HTMLInputElement;
      const okrsCheckbox = screen.getByLabelText("OKRs") as HTMLInputElement;
      const webSearchCheckbox = screen.getByLabelText("Web Search") as HTMLInputElement;

      expect(notesCheckbox.checked).toBe(true);
      expect(okrsCheckbox.checked).toBe(true);
      expect(webSearchCheckbox.checked).toBe(false);
    });
  });

  // ────────────────────────────────────────────────────────────────────────────
  // Test 2: sendMessage calls search_notes when notes enabled
  // ────────────────────────────────────────────────────────────────────────────

  describe("sendMessage context gathering", () => {
    it("calls search_notes when notes enabled, does not call list_objectives or fetch_urls", async () => {
      await chatSessionStore.sendMessage(
        "session-2",
        "test query",
        undefined,
        { notes: true, okrs: false, webSearch: false }
      );

      expect(invoke).toHaveBeenCalledWith("search_notes", { query: "test query" });
      expect(invoke).not.toHaveBeenCalledWith("list_objectives");
      expect(invoke).not.toHaveBeenCalledWith("fetch_urls");
    });

    // ──────────────────────────────────────────────────────────────────────────
    // Test 3: sendMessage calls list_objectives when okrs enabled
    // ──────────────────────────────────────────────────────────────────────────

    it("calls list_objectives when okrs enabled, does not call search_notes or fetch_urls", async () => {
      await chatSessionStore.sendMessage(
        "session-3",
        "test query",
        undefined,
        { notes: false, okrs: true, webSearch: false }
      );

      expect(invoke).toHaveBeenCalledWith("list_objectives", expect.objectContaining({
        quarter: expect.any(String),
        year: expect.any(Number),
      }));
      expect(invoke).not.toHaveBeenCalledWith("search_notes");
      expect(invoke).not.toHaveBeenCalledWith("fetch_urls");
    });

    // ──────────────────────────────────────────────────────────────────────────
    // Test 4: sendMessage skips URL fetch when webSearch is false
    // ──────────────────────────────────────────────────────────────────────────

    it("skips URL fetch when webSearch is false, even with URLs in message", async () => {
      await chatSessionStore.sendMessage(
        "session-4",
        "Check https://example.com",
        undefined,
        { notes: false, okrs: false, webSearch: false }
      );

      expect(invoke).not.toHaveBeenCalledWith("fetch_urls");
    });

    // ──────────────────────────────────────────────────────────────────────────
    // Test 5: sendMessage still fetches URLs when webSearch is true (or undefined)
    // ──────────────────────────────────────────────────────────────────────────

    it("fetches URLs when contextSources is undefined (backward compatibility)", async () => {
      // Override fetch_urls to return a valid result
      vi.mocked(invoke).mockImplementation((cmd: string, args?: any) => {
        if (cmd === "fetch_urls") {
          return Promise.resolve([
            { url: "https://example.com", title: "Example", content: "Example content" },
          ]);
        }
        return defaultInvoke(cmd, args);
      });

      await chatSessionStore.sendMessage(
        "session-5",
        "Check https://example.com",
        undefined,
        undefined // backward compat: no contextSources
      );

      expect(invoke).toHaveBeenCalledWith("fetch_urls", expect.objectContaining({
        urls: expect.arrayContaining(["https://example.com"]),
      }));
    });

    // ──────────────────────────────────────────────────────────────────────────
    // Test 6: Both search_notes and list_objectives when both enabled
    // ──────────────────────────────────────────────────────────────────────────

    it("calls both search_notes and list_objectives when both enabled", async () => {
      await chatSessionStore.sendMessage(
        "session-6",
        "test query",
        undefined,
        { notes: true, okrs: true, webSearch: false }
      );

      expect(invoke).toHaveBeenCalledWith("search_notes", { query: "test query" });
      expect(invoke).toHaveBeenCalledWith("list_objectives", expect.objectContaining({
        quarter: expect.any(String),
        year: expect.any(Number),
      }));
    });
  });
});
