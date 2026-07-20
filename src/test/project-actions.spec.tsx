import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// ── Mock Tauri invoke (hoisted by Vitest before imports) ──
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import {
  getProjectActionPrompt,
  executeProjectAction,
} from "../stores/projectActionEngine";

// ═══════════════════════════════════════════════════════════════════════════════
// Default mock handler
// ═══════════════════════════════════════════════════════════════════════════════

function defaultInvoke(cmd: string, args?: any) {
  switch (cmd) {
    case "list_boards":
      return Promise.resolve([
        { id: "board-1", name: "Marketing", slug: "marketing" },
      ]);
    case "get_board": {
      if (
        args?.idOrSlug === "board-1" ||
        args?.idOrSlug === "Marketing" ||
        args?.idOrSlug === "marketing"
      )
        return Promise.resolve({
          id: "board-1",
          name: "Marketing",
          tasks: [],
        });
      return Promise.reject(new Error("Board not found"));
    }
    case "create_board":
      return Promise.resolve({ id: "new-board", name: args.name });
    case "delete_board":
      return Promise.resolve(null);
    case "create_task":
      return Promise.resolve({ id: "new-task", title: args.title });
    case "update_task":
      return Promise.resolve({ id: args.id });
    case "move_task":
      return Promise.resolve({ id: args.id, status: args.status });
    case "delete_task":
      return Promise.resolve(null);
    case "create_sprint":
      return Promise.resolve({ id: "new-sprint", name: args.name });
    case "start_sprint":
      return Promise.resolve({ id: args.sprintId, status: "active" });
    case "complete_sprint":
      return Promise.resolve({ id: args.sprintId, status: "complete" });
    case "list_tasks_by_date_range":
      return Promise.resolve([]);
    default:
      return Promise.reject(new Error(`Unknown command: ${cmd}`));
  }
}

afterEach(() => {
  vi.clearAllMocks();
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 1: getProjectActionPrompt()
// ═══════════════════════════════════════════════════════════════════════════════

describe("getProjectActionPrompt()", () => {
  it("returns a non-empty string", () => {
    const prompt = getProjectActionPrompt();
    expect(prompt).toBeTruthy();
    expect(prompt.length).toBeGreaterThan(0);
  });

  it('mentions "create_board" and "start_sprint"', () => {
    const prompt = getProjectActionPrompt();
    expect(prompt).toContain("create_board");
    expect(prompt).toContain("start_sprint");
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 2: executeProjectAction() — Board actions
// ═══════════════════════════════════════════════════════════════════════════════

describe("executeProjectAction() — Board actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a board with name", async () => {
    vi.mocked(invoke).mockResolvedValue({
      id: "new-board",
      name: "My Board",
    });

    const result = await executeProjectAction({
      type: "create_board",
      label: "Create board",
      data: { name: "My Board" },
    });

    expect(invoke).toHaveBeenCalledWith("create_board", {
      name: "My Board",
      description: null,
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ id: "new-board", name: "My Board" });
  });

  it("deletes a board (resolves by name via get_board)", async () => {
    vi.mocked(invoke).mockImplementation(defaultInvoke);

    const result = await executeProjectAction({
      type: "delete_board",
      label: "Delete board",
      data: { id: "Marketing" },
    });

    expect(invoke).toHaveBeenCalledWith("get_board", {
      idOrSlug: "Marketing",
    });
    expect(invoke).toHaveBeenCalledWith("delete_board", { id: "board-1" });
    expect(result.success).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 3: executeProjectAction() — Task actions
// ═══════════════════════════════════════════════════════════════════════════════

describe("executeProjectAction() — Task actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a task (resolves boardId by name)", async () => {
    vi.mocked(invoke).mockImplementation(defaultInvoke);

    const result = await executeProjectAction({
      type: "create_task",
      label: "Create task",
      data: { title: "New Task", boardId: "Marketing" },
    });

    // Should resolve the board name to its UUID
    expect(invoke).toHaveBeenCalledWith("get_board", {
      idOrSlug: "Marketing",
    });
    // Should create the task with the resolved board ID
    expect(invoke).toHaveBeenCalledWith("create_task", {
      boardId: "board-1",
      title: "New Task",
      description: null,
      priority: null,
      status: "todo",
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ id: "new-task", title: "New Task" });
  });

  it("moves a task (resolves task by title)", async () => {
    // Setup mocks: list_boards → get_board (with tasks) → move_task
    vi.mocked(invoke)
      .mockResolvedValueOnce([
        { id: "board-1", name: "Marketing", slug: "marketing" },
      ]) // list_boards
      .mockResolvedValueOnce({
        id: "board-1",
        name: "Marketing",
        tasks: [{ id: "task-1", title: "My Task" }],
      }) // get_board (task resolution)
      .mockResolvedValueOnce({ id: "task-1", status: "done" }); // move_task

    const result = await executeProjectAction({
      type: "move_task",
      label: "Move task",
      data: { id: "My Task", status: "done" },
    });

    expect(invoke).toHaveBeenCalledWith("move_task", {
      id: "task-1",
      status: "done",
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ id: "task-1", status: "done" });
  });

  it("deletes a task (resolves task by title)", async () => {
    // Setup mocks: list_boards → get_board (with tasks) → delete_task
    vi.mocked(invoke)
      .mockResolvedValueOnce([
        { id: "board-1", name: "Marketing", slug: "marketing" },
      ]) // list_boards
      .mockResolvedValueOnce({
        id: "board-1",
        name: "Marketing",
        tasks: [{ id: "task-1", title: "My Task" }],
      }) // get_board (task resolution)
      .mockResolvedValueOnce(null); // delete_task

    const result = await executeProjectAction({
      type: "delete_task",
      label: "Delete task",
      data: { id: "My Task" },
    });

    expect(invoke).toHaveBeenCalledWith("delete_task", { id: "task-1" });
    expect(result.success).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Group 4: executeProjectAction() — Sprint actions
// ═══════════════════════════════════════════════════════════════════════════════

describe("executeProjectAction() — Sprint actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates a sprint", async () => {
    vi.mocked(invoke).mockImplementation(defaultInvoke);

    const result = await executeProjectAction({
      type: "create_sprint",
      label: "Create sprint",
      data: { name: "Sprint 1", boardId: "Marketing" },
    });

    // Should resolve the board name to its UUID
    expect(invoke).toHaveBeenCalledWith("get_board", {
      idOrSlug: "Marketing",
    });
    // Should create the sprint with the resolved board ID
    expect(invoke).toHaveBeenCalledWith("create_sprint", {
      boardId: "board-1",
      name: "Sprint 1",
      goal: null,
      startDate: null,
      endDate: null,
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({ id: "new-sprint", name: "Sprint 1" });
  });

  it("returns error for unknown action type", async () => {
    const result = await executeProjectAction({
      type: "unknown_action" as any,
      label: "Unknown",
      data: {},
    });

    expect(result.success).toBe(false);
    expect(result.message).toContain("Unknown action type");
    expect(invoke).not.toHaveBeenCalled();
  });
});
