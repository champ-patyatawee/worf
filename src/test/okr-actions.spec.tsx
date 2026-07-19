import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";

// ── Mock Tauri invoke (hoisted by Vitest before imports) ──
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import {
  parseActions,
  stripActionBlocks,
  executeAction,
} from "../stores/okrActionEngine";
import { getNoteActionPrompt } from "../stores/notesActionEngine";
import { OkrActionCard } from "../components/chat/OkrActionCard";
import { AIMessage } from "../components/chat/AIMessage";

// ═══════════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════════

/** Default invoke mock that succeeds for known commands */
function defaultInvoke(cmd: string, args?: any) {
  switch (cmd) {
    case "create_objective":
      return Promise.resolve({ id: "new-obj-1" });
    case "delete_key_result":
      return Promise.resolve(null);
    case "get_note":
      return Promise.resolve({ note: { id: args.idOrSlug } });
    case "list_notes":
      return Promise.resolve([]);
    case "list_folders":
      return Promise.resolve([]);
    case "create_note":
      return Promise.resolve({ id: "new-note-id", title: args.title });
    case "update_note":
      return Promise.resolve({ id: args.id, title: args.title });
    case "delete_note":
      return Promise.resolve(null);
    case "move_note":
      return Promise.resolve({ id: args.id });
    case "create_folder":
      return Promise.resolve({ id: "new-folder", name: args.name });
    case "rename_folder":
      return Promise.resolve({ id: args.id, name: args.name });
    case "delete_folder":
      return Promise.resolve(null);
    default:
      return Promise.reject(new Error(`Unknown command: ${cmd}`));
  }
}

afterEach(() => {
  cleanup();
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 1: parseActions() — unit tests
// ═══════════════════════════════════════════════════════════════════════════════

describe("parseActions()", () => {
  it("parses a single action block", () => {
    const content = [
      `I'll create that OKR.`,
      ``,
      `[action]`,
      `{`,
      `  "type": "create_objective",`,
      `  "label": "Create objective",`,
      `  "data": { "title": "Test", "quarter": "Q3", "year": 2026 }`,
      `}`,
      `[/action]`,
    ].join("\n");

    const actions = parseActions(content);
    expect(actions).toHaveLength(1);
    expect(actions[0].type).toBe("create_objective");
    expect(actions[0].label).toBe("Create objective");
    expect(actions[0].data.title).toBe("Test");
    expect(actions[0].data.quarter).toBe("Q3");
    expect(actions[0].data.year).toBe(2026);
  });

  it("parses multiple action blocks", () => {
    const content = [
      `Let me do both.`,
      ``,
      `[action]`,
      `{ "type": "create_objective", "label": "Create obj", "data": { "title": "Obj 1", "quarter": "Q3", "year": 2026 } }`,
      `[/action]`,
      ``,
      `And also this one:`,
      ``,
      `[action]`,
      `{ "type": "create_key_result", "label": "Create KR", "data": { "objectiveId": "o1", "title": "KR 1", "initialValue": 0, "targetValue": 100 } }`,
      `[/action]`,
    ].join("\n");

    const actions = parseActions(content);
    expect(actions).toHaveLength(2);
    expect(actions[0].type).toBe("create_objective");
    expect(actions[1].type).toBe("create_key_result");
  });

  it("returns empty array when no action blocks", () => {
    const content = "Just a regular AI response without any action blocks.";
    const actions = parseActions(content);
    expect(actions).toEqual([]);
  });

  it("handles malformed JSON gracefully by skipping invalid blocks", () => {
    const content = [
      `First valid action:`,
      ``,
      `[action]`,
      `{ "type": "create_objective", "label": "Valid", "data": { "title": "OK" } }`,
      `[/action]`,
      ``,
      `Broken action:`,
      ``,
      `[action]`,
      `{ this is not valid json }`,
      `[/action]`,
      ``,
      `Second valid action:`,
      ``,
      `[action]`,
      `{ "type": "delete_key_result", "label": "Delete KR", "data": { "id": "kr-1" } }`,
      `[/action]`,
    ].join("\n");

    const actions = parseActions(content);
    expect(actions).toHaveLength(2);
    expect(actions[0].type).toBe("create_objective");
    expect(actions[1].type).toBe("delete_key_result");
  });

  it("handles empty content", () => {
    expect(parseActions("")).toEqual([]);
  });

  it("handles content with only whitespace", () => {
    expect(parseActions("   \n  \n  ")).toEqual([]);
  });

  it("skips action blocks with missing required fields", () => {
    const content = [
      `[action]`,
      `{ "type": "create_objective", "label": "Has all fields", "data": { "title": "OK" } }`,
      `[/action]`,
      ``,
      `Missing label:`,
      `[action]`,
      `{ "type": "create_objective", "data": { "title": "Missing label" } }`,
      `[/action]`,
      ``,
      `Missing data:`,
      `[action]`,
      `{ "type": "create_objective", "label": "Missing data" }`,
      `[/action]`,
    ].join("\n");

    const actions = parseActions(content);
    expect(actions).toHaveLength(1);
    expect(actions[0].label).toBe("Has all fields");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 2: stripActionBlocks() — unit tests
// ═══════════════════════════════════════════════════════════════════════════════

describe("stripActionBlocks()", () => {
  it("strips a single action block from content", () => {
    const input = [
      `Here's the plan.`,
      ``,
      `[action]`,
      `{ "type": "create_objective", "label": "Test", "data": {} }`,
      `[/action]`,
    ].join("\n");
    const expected = "Here's the plan.";
    expect(stripActionBlocks(input)).toBe(expected);
  });

  it("strips multiple action blocks", () => {
    const input = [
      `Text`,
      `[action]{ "type": "a", "label": "A", "data": {} }[/action]`,
      `more`,
      `[action]{ "type": "b", "label": "B", "data": {} }[/action]`,
    ].join("\n");
    const result = stripActionBlocks(input);
    // Each [action] block is replaced, leaving the surrounding newlines
    expect(result).toBe("Text\n\nmore");
    expect(result).not.toContain("[action]");
    expect(result).not.toContain("[/action]");
  });

  it("returns content unchanged when no action blocks present", () => {
    const input = "Just a regular message.";
    expect(stripActionBlocks(input)).toBe(input);
  });

  it("removes action blocks even when they span multiple lines", () => {
    const input = [
      `Hello world.`,
      ``,
      `[action]`,
      `{`,
      `  "type": "create_objective",`,
      `  "label": "Multi-line",`,
      `  "data": {}`,
      `}`,
      `[/action]`,
    ].join("\n");
    expect(stripActionBlocks(input)).toBe("Hello world.");
  });

  it("handles empty string", () => {
    expect(stripActionBlocks("")).toBe("");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 3: executeAction() — unit tests
// ═══════════════════════════════════════════════════════════════════════════════

describe("executeAction()", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("executes create_objective and returns success", async () => {
    vi.mocked(invoke).mockResolvedValue({ id: "new-obj-1" });

    const result = await executeAction({
      type: "create_objective",
      label: "Create objective",
      data: { title: "Test", quarter: "Q3", year: 2026 },
    });

    expect(invoke).toHaveBeenCalledWith("create_objective", {
      title: "Test",
      description: null,
      quarter: "Q3",
      year: 2026,
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ id: "new-obj-1" });
  });

  it("executes create_objective with optional description", async () => {
    vi.mocked(invoke).mockResolvedValue({ id: "new-obj-2" });

    const result = await executeAction({
      type: "create_objective",
      label: "Create with desc",
      data: { title: "Test", description: "A description", quarter: "Q3", year: 2026 },
    });

    expect(invoke).toHaveBeenCalledWith("create_objective", {
      title: "Test",
      description: "A description",
      quarter: "Q3",
      year: 2026,
    });
    expect(result.success).toBe(true);
  });

  it("executes update_objective", async () => {
    vi.mocked(invoke).mockResolvedValue({ id: "obj-1" });

    const result = await executeAction({
      type: "update_objective",
      label: "Update objective",
      data: { id: "obj-1", title: "Updated Title" },
    });

    expect(invoke).toHaveBeenCalledWith("update_objective", {
      id: "obj-1",
      title: "Updated Title",
      description: null,
    });
    expect(result.success).toBe(true);
  });

  it("executes delete_objective", async () => {
    vi.mocked(invoke).mockResolvedValue(null);

    const result = await executeAction({
      type: "delete_objective",
      label: "Delete objective",
      data: { id: "obj-1" },
    });

    expect(invoke).toHaveBeenCalledWith("delete_objective", {
      id: "obj-1",
    });
    expect(result.success).toBe(true);
  });

  it("executes create_key_result", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce([{ id: "real-obj-id", title: "o1" }]) // list_objectives
      .mockResolvedValueOnce({ id: "kr-1" }); // create_key_result

    const result = await executeAction({
      type: "create_key_result",
      label: "Create KR",
      data: {
        objectiveId: "o1",
        title: "Revenue",
        initialValue: 0,
        targetValue: 100,
        unit: "%",
        confidence: 8,
      },
    });

    expect(invoke).toHaveBeenCalledWith("create_key_result", {
      objectiveId: "real-obj-id",
      title: "Revenue",
      targetValue: 100,
      unit: "%",
      confidence: 8,
    });
    expect(result.success).toBe(true);
  });

  it("executes update_key_result", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce([{ id: "obj-1", title: "Some Objective" }]) // list_objectives
      .mockResolvedValueOnce({ id: "obj-1", key_results: [{ id: "kr-1", title: "Some KR" }] }) // get_objective
      .mockResolvedValueOnce({ id: "kr-1" }); // update_key_result

    const result = await executeAction({
      type: "update_key_result",
      label: "Update KR",
      data: { id: "kr-1", currentValue: 50, confidence: 7 },
    });

    expect(invoke).toHaveBeenCalledWith("update_key_result", {
      id: "kr-1",
      currentValue: 50,
      confidence: 7,
    });
    expect(result.success).toBe(true);
  });

  it("executes delete_key_result", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce([{ id: "obj-1", title: "Some Objective" }]) // list_objectives
      .mockResolvedValueOnce({ id: "obj-1", key_results: [{ id: "kr-1", title: "Some KR" }] }) // get_objective
      .mockResolvedValueOnce(null); // delete_key_result

    const result = await executeAction({
      type: "delete_key_result",
      label: "Delete KR",
      data: { id: "kr-1" },
    });

    expect(invoke).toHaveBeenCalledWith("delete_key_result", {
      id: "kr-1",
    });
    expect(result.success).toBe(true);
  });

  it("handles invoke failure gracefully", async () => {
    vi.mocked(invoke).mockRejectedValue(new Error("Network error"));

    const result = await executeAction({
      type: "create_objective",
      label: "Failing action",
      data: { title: "Fail", quarter: "Q3", year: 2026 },
    });

    expect(result.success).toBe(false);
    expect(result.message).toBe("Network error");
  });

  it("handles unknown action type", async () => {
    const result = await executeAction({
      type: "unknown_action" as any,
      label: "Unknown",
      data: {},
    });

    expect(result.success).toBe(false);
    expect(result.message).toContain("Unknown action type");
    expect(invoke).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 4: OkrActionCard UI — component tests
// ═══════════════════════════════════════════════════════════════════════════════

describe("OkrActionCard UI", () => {
  const baseProps = {
    type: "create_objective",
    label: "Create test objective",
    data: { title: "Test", quarter: "Q3", year: 2026 },
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  };

  it("renders pending state with Confirm and Cancel buttons", () => {
    render(<OkrActionCard {...baseProps} status="pending" />);

    expect(screen.getByText("Create test objective")).toBeTruthy();
    expect(screen.getByText("Proposed Action")).toBeTruthy();
    expect(screen.getByText("create_objective")).toBeTruthy();
    expect(screen.getByText("Confirm")).toBeTruthy();
    expect(screen.getByText("Cancel")).toBeTruthy();
  });

  it("renders executing state with spinner and no buttons", () => {
    render(<OkrActionCard {...baseProps} status="executing" />);

    // Should show executing text
    expect(screen.getByText("Executing...")).toBeTruthy();
    expect(screen.getByText("Create test objective")).toBeTruthy();

    // Buttons should not be present in executing state
    expect(screen.queryByText("Confirm")).toBeNull();
    expect(screen.queryByText("Cancel")).toBeNull();
    expect(screen.queryByText("Retry")).toBeNull();
  });

  it("renders done state with success indicator and no buttons", () => {
    render(<OkrActionCard {...baseProps} status="done" />);

    // Label should appear twice: once in the header area and once in the done indicator
    const labels = screen.getAllByText("Create test objective");
    expect(labels).toHaveLength(2);

    // The green checkmark icon should be visible
    const checkIcon = document.querySelector(".lucide-check");
    expect(checkIcon).toBeTruthy();

    // No buttons in done state
    expect(screen.queryByText("Confirm")).toBeNull();
    expect(screen.queryByText("Cancel")).toBeNull();
    expect(screen.queryByText("Retry")).toBeNull();
  });

  it("renders error state with error message, Retry and Cancel buttons", () => {
    render(
      <OkrActionCard
        {...baseProps}
        status="error"
        errorMessage="Something went wrong"
      />
    );

    expect(screen.getByText("Something went wrong")).toBeTruthy();
    expect(screen.getByText("Retry")).toBeTruthy();
    expect(screen.getByText("Cancel")).toBeTruthy();

    // Confirm should not appear in error state (Retry replaces it)
    expect(screen.queryByText("Confirm")).toBeNull();
  });

  it("renders error state with default message when no errorMessage provided", () => {
    render(<OkrActionCard {...baseProps} status="error" />);

    expect(screen.getByText("An error occurred")).toBeTruthy();
  });

  it("calls onConfirm when Confirm button is clicked", () => {
    const onConfirm = vi.fn();

    render(
      <OkrActionCard {...baseProps} onConfirm={onConfirm} status="pending" />
    );

    fireEvent.click(screen.getByText("Confirm"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("calls onCancel when Cancel button is clicked", () => {
    const onCancel = vi.fn();

    render(
      <OkrActionCard {...baseProps} onCancel={onCancel} status="pending" />
    );

    fireEvent.click(screen.getByText("Cancel"));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("shows appropriate icon for create action type", () => {
    render(
      <OkrActionCard {...baseProps} type="create_objective" status="pending" />
    );
    // The Target (bullseye) icon should render for create types
    const iconContainer = screen.getByText("Proposed Action").closest("div")!;
    const svg = iconContainer.querySelector("svg");
    expect(svg).toBeTruthy();
  });

  it("calls onConfirm when Retry is clicked in error state", () => {
    const onConfirm = vi.fn();

    render(
      <OkrActionCard
        {...baseProps}
        onConfirm={onConfirm}
        status="error"
        errorMessage="Failed"
      />
    );

    fireEvent.click(screen.getByText("Retry"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 5: AIMessage integration — component tests
// ═══════════════════════════════════════════════════════════════════════════════

describe("AIMessage integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(invoke).mockImplementation(defaultInvoke);
  });

  it("renders action cards when AI message contains action blocks", () => {
    const actionContent = [
      `I'll create that OKR for you.`,
      ``,
      `[action]`,
      `{`,
      `  "type": "create_objective",`,
      `  "label": "Create test objective",`,
      `  "data": { "title": "Test", "quarter": "Q3", "year": 2026 }`,
      `}`,
      `[/action]`,
    ].join("\n");

    render(
      <AIMessage
        message={{
          id: "msg-1",
          chat_id: "chat-1",
          role: "assistant",
          content: actionContent,
          created_at: new Date().toISOString(),
        }}
      />
    );

    // The action label should appear on screen
    expect(screen.getByText("Create test objective")).toBeTruthy();
    // The "Proposed Action" header should appear
    expect(screen.getByText("Proposed Action")).toBeTruthy();
    // The action type badge should appear
    expect(screen.getByText("create_objective")).toBeTruthy();
    // Confirm and Cancel buttons should appear (pending state)
    expect(screen.getByText("Confirm")).toBeTruthy();
    expect(screen.getByText("Cancel")).toBeTruthy();
  });

  it("does not render raw [action] text in the markdown display", () => {
    const actionContent = [
      `I'll create that OKR for you.`,
      ``,
      `[action]`,
      `{ "type": "create_objective", "label": "Create test objective", "data": { "title": "Test" } }`,
      `[/action]`,
    ].join("\n");

    render(
      <AIMessage
        message={{
          id: "msg-2",
          chat_id: "chat-1",
          role: "assistant",
          content: actionContent,
          created_at: new Date().toISOString(),
        }}
      />
    );

    // The action blocks are stripped from rendered markdown
    expect(screen.queryByText("[action]")).toBeNull();
    expect(screen.queryByText("[/action]")).toBeNull();
    // But the surrounding text remains
    expect(screen.getByText("I'll create that OKR for you.")).toBeTruthy();
  });

  it("does not render action cards for user messages even with action blocks", () => {
    const actionContent = [
      `Here's something with action blocks`,
      ``,
      `[action]`,
      `{ "type": "create_objective", "label": "User action", "data": { "title": "Test" } }`,
      `[/action]`,
    ].join("\n");

    render(
      <AIMessage
        message={{
          id: "msg-3",
          chat_id: "chat-1",
          role: "user",
          content: actionContent,
          created_at: new Date().toISOString(),
        }}
      />
    );

    // No action card UI should appear
    expect(screen.queryByText("Proposed Action")).toBeNull();
    expect(screen.queryByText("User action")).toBeNull();
    expect(screen.queryByText("Confirm")).toBeNull();
    expect(screen.queryByText("Cancel")).toBeNull();
  });

  it("renders multiple action cards for multiple action blocks", () => {
    const multiActionContent = [
      `Here are two actions:`,
      ``,
      `[action]`,
      `{ "type": "create_objective", "label": "First action", "data": { "title": "Obj 1", "quarter": "Q3", "year": 2026 } }`,
      `[/action]`,
      ``,
      `[action]`,
      `{ "type": "delete_key_result", "label": "Second action", "data": { "id": "kr-1" } }`,
      `[/action]`,
    ].join("\n");

    render(
      <AIMessage
        message={{
          id: "msg-4",
          chat_id: "chat-1",
          role: "assistant",
          content: multiActionContent,
          created_at: new Date().toISOString(),
        }}
      />
    );

    // Both action labels should appear
    expect(screen.getByText("First action")).toBeTruthy();
    expect(screen.getByText("Second action")).toBeTruthy();
    // Two action type badges should appear
    const badges = screen.getAllByText(/create_objective|delete_key_result/);
    expect(badges).toHaveLength(2);
  });

  it("renders nothing for AI message without action blocks", () => {
    render(
      <AIMessage
        message={{
          id: "msg-5",
          chat_id: "chat-1",
          role: "assistant",
          content: "Just a normal AI response.",
          created_at: new Date().toISOString(),
        }}
      />
    );

    expect(screen.getByText("Just a normal AI response.")).toBeTruthy();
    expect(screen.queryByText("Proposed Action")).toBeNull();
  });

  it("calls executeAction when Confirm is clicked on an action card", async () => {
    vi.mocked(invoke).mockResolvedValue({ id: "new-obj-1" });

    const actionContent = [
      `Here's an action:`,
      ``,
      `[action]`,
      `{ "type": "create_objective", "label": "Confirm this", "data": { "title": "Test", "quarter": "Q3", "year": 2026 } }`,
      `[/action]`,
    ].join("\n");

    render(
      <AIMessage
        message={{
          id: "msg-6",
          chat_id: "chat-1",
          role: "assistant",
          content: actionContent,
          created_at: new Date().toISOString(),
        }}
      />
    );

    // Click Confirm (wrapped in act to handle async state updates)
    await act(async () => {
      fireEvent.click(screen.getByText("Confirm"));
    });

    // invoke should have been called with the correct command
    expect(invoke).toHaveBeenCalledWith("create_objective", {
      title: "Test",
      description: null,
      quarter: "Q3",
      year: 2026,
    });

    // After successful execution, the card should show done state
    await vi.waitFor(() => {
      // In done state, Confirm/Cancel are gone
      expect(screen.queryByText("Confirm")).toBeNull();
      expect(screen.queryByText("Executing...")).toBeNull();
    });
  });

  it("shows error state when action execution fails", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce([{ id: "obj-1", title: "Some Objective" }]) // list_objectives
      .mockResolvedValueOnce({ id: "obj-1", key_results: [{ id: "kr-1", title: "Some KR" }] }) // get_objective
      .mockRejectedValueOnce(new Error("Permission denied")); // delete_key_result

    const actionContent = [
      `Here's an action:`,
      ``,
      `[action]`,
      `{ "type": "delete_key_result", "label": "Delete it", "data": { "id": "kr-1" } }`,
      `[/action]`,
    ].join("\n");

    render(
      <AIMessage
        message={{
          id: "msg-7",
          chat_id: "chat-1",
          role: "assistant",
          content: actionContent,
          created_at: new Date().toISOString(),
        }}
      />
    );

    // Click Confirm (wrapped in act to handle async state updates)
    await act(async () => {
      fireEvent.click(screen.getByText("Confirm"));
    });

    // Should show error message
    await vi.waitFor(() => {
      expect(screen.getByText("Permission denied")).toBeTruthy();
      // Retry button should appear in error state
      expect(screen.getByText("Retry")).toBeTruthy();
    });
  });

  it("hides action card when Cancel is clicked", () => {
    const actionContent = [
      `Here's an action:`,
      ``,
      `[action]`,
      `{ "type": "create_objective", "label": "Cancel this", "data": { "title": "Test", "quarter": "Q3", "year": 2026 } }`,
      `[/action]`,
    ].join("\n");

    render(
      <AIMessage
        message={{
          id: "msg-8",
          chat_id: "chat-1",
          role: "assistant",
          content: actionContent,
          created_at: new Date().toISOString(),
        }}
      />
    );

    // Click Cancel
    fireEvent.click(screen.getByText("Cancel"));

    // The action card should disappear (cancelled)
    expect(screen.queryByText("Cancel this")).toBeNull();
    expect(screen.queryByText("Proposed Action")).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 6: executeAction() — note actions
// ═══════════════════════════════════════════════════════════════════════════════

describe("executeAction() — note actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("Executes create_note", async () => {
    vi.mocked(invoke).mockResolvedValue({ id: "new-note-id", title: "Test Note" });

    const result = await executeAction({
      type: "create_note",
      label: "Create test note",
      data: { title: "Test Note", tags: "work" },
    });

    expect(invoke).toHaveBeenCalledWith("create_note", {
      title: "Test Note",
      folderId: null,
      tags: "work",
    });
    expect(result.success).toBe(true);
  });

  it("Executes delete_note (resolves slug via get_note)", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce({ note: { id: "real-uuid" } }) // get_note
      .mockResolvedValueOnce(null); // delete_note

    const result = await executeAction({
      type: "delete_note",
      label: "Delete note",
      data: { id: "test-slug" },
    });

    expect(invoke).toHaveBeenCalledWith("get_note", { idOrSlug: "test-slug" });
    expect(invoke).toHaveBeenCalledWith("delete_note", { id: "real-uuid" });
    expect(result.success).toBe(true);
  });

  it("Executes move_note with folder name lookup", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce({ note: { id: "note-uuid" } }) // get_note resolves slug
      .mockResolvedValueOnce([{ id: "folder-uuid-1", name: "Work" }]) // list_folders
      .mockResolvedValueOnce({ id: "note-uuid" }); // move_note

    const result = await executeAction({
      type: "move_note",
      label: "Move note",
      data: { id: "note-uuid", folderId: "Work" },
    });

    expect(invoke).toHaveBeenCalledWith("move_note", {
      id: "note-uuid",
      folderId: "folder-uuid-1",
    });
    expect(result.success).toBe(true);
  });

  it("Executes create_folder", async () => {
    vi.mocked(invoke).mockResolvedValue({ id: "new-folder", name: "New Folder" });

    const result = await executeAction({
      type: "create_folder",
      label: "Create folder",
      data: { name: "New Folder" },
    });

    expect(invoke).toHaveBeenCalledWith("create_folder", { name: "New Folder" });
    expect(result.success).toBe(true);
  });

  it("Executes rename_folder (resolves by name)", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce([{ id: "folder-uuid", name: "Old Name" }]) // list_folders
      .mockResolvedValueOnce({ id: "folder-uuid", name: "New Name" }); // rename_folder

    const result = await executeAction({
      type: "rename_folder",
      label: "Rename",
      data: { id: "Old Name", name: "New Name" },
    });

    expect(invoke).toHaveBeenCalledWith("rename_folder", {
      id: "folder-uuid",
      name: "New Name",
    });
    expect(result.success).toBe(true);
  });

  it("Executes delete_folder (resolves by name)", async () => {
    vi.mocked(invoke)
      .mockResolvedValueOnce([{ id: "folder-uuid", name: "Old Name" }]) // list_folders
      .mockResolvedValueOnce(null); // delete_folder

    const result = await executeAction({
      type: "delete_folder",
      label: "Delete Folder",
      data: { id: "Old Name" },
    });

    expect(invoke).toHaveBeenCalledWith("delete_folder", { id: "folder-uuid" });
    expect(result.success).toBe(true);
  });

  it("Returns error for invalid note ID", async () => {
    vi.mocked(invoke)
      .mockRejectedValueOnce(new Error("Not found")) // get_note fails
      .mockResolvedValueOnce([]); // list_notes returns nothing

    const result = await executeAction({
      type: "update_note",
      label: "Update",
      data: { id: "nonexistent", title: "New" },
    });

    expect(result.success).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 7: getNoteActionPrompt()
// ═══════════════════════════════════════════════════════════════════════════════

describe("getNoteActionPrompt()", () => {
  it("Returns a non-empty string mentioning note/folder action types", () => {
    const prompt = getNoteActionPrompt();
    expect(prompt).toBeTruthy();
    expect(prompt.length).toBeGreaterThan(0);
    expect(prompt).toContain("create_note");
    expect(prompt).toContain("delete_folder");
  });
});
