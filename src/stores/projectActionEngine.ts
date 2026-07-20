import { invoke } from "@tauri-apps/api/core";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Resolvers ──

/**
 * Resolve a board ID from a name/slug/UUID.
 * If the input is a valid UUID, returns it directly.
 * Otherwise calls `get_board` which accepts idOrSlug (name, slug, or UUID).
 */
async function resolveBoardId(idOrSlug: string): Promise<string> {
  if (UUID_REGEX.test(idOrSlug)) return idOrSlug;
  console.log("[Project Action] Resolving board:", idOrSlug);
  try {
    const board = await invoke<any>("get_board", { idOrSlug });
    console.log("[Project Action] Resolved board:", board.name, "→", board.id);
    return board.id;
  } catch {
    // Fuzzy match by name
    const boards = await invoke<any[]>("list_boards");
    function normalize(str: string): string {
      return str.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    }
    const normalizedInput = normalize(idOrSlug);
    const match = boards.find((b: any) => {
      if (b.id?.toLowerCase() === idOrSlug.toLowerCase()) return true;
      if (b.name?.toLowerCase() === idOrSlug.toLowerCase()) return true;
      if (normalize(b.name || "") === normalizedInput) return true;
      if (normalize(b.name || "").includes(normalizedInput)) return true;
      return false;
    });
    if (match) {
      console.log("[Project Action] Resolved board by name:", match.name, "→", match.id);
      return match.id;
    }
    throw new Error(
      `Could not find board matching "${idOrSlug}". Available: ${boards.map((b: any) => b.name).join(", ")}`
    );
  }
}

/**
 * Resolve a task ID from a title or UUID.
 * If the input is a valid UUID, returns it directly.
 * Otherwise searches across all boards' tasks.
 */
async function resolveTaskId(idOrTitle: string): Promise<string> {
  if (UUID_REGEX.test(idOrTitle)) return idOrTitle;

  const boards = await invoke<any[]>("list_boards", {});
  for (const board of boards) {
    const boardDetail = await invoke<any>("get_board", { idOrSlug: board.id });
    if (boardDetail.tasks && Array.isArray(boardDetail.tasks)) {
      const task = boardDetail.tasks.find(
        (t: any) =>
          t.id === idOrTitle ||
          t.title?.toLowerCase() === idOrTitle.toLowerCase()
      );
      if (task) return task.id;
    }
  }
  throw new Error(`Could not find task matching "${idOrTitle}"`);
}

/**
 * Resolve a sprint ID from a name or UUID.
 */
async function resolveSprintId(nameOrId: string): Promise<string> {
  if (UUID_REGEX.test(nameOrId)) return nameOrId;
  console.log("[Project Action] Resolving sprint:", nameOrId);

  const boards = await invoke<any[]>("list_boards");
  for (const board of boards) {
    const sprints = await invoke<any[]>("list_sprints", { boardId: board.id }).catch(() => []);
    for (const sprint of sprints) {
      if (sprint.id === nameOrId) return sprint.id;
      if (sprint.name?.toLowerCase() === nameOrId.toLowerCase()) {
        console.log("[Project Action] Resolved sprint:", sprint.name, "→", sprint.id);
        return sprint.id;
      }
    }
  }
  throw new Error(
    `Could not find sprint matching "${nameOrId}". Available sprints are listed in your Projects context.`
  );
}

// ── Types ──

export type ProjectActionType =
  | "create_board"
  | "delete_board"
  | "create_task"
  | "update_task"
  | "move_task"
  | "delete_task"
  | "create_sprint"
  | "start_sprint"
  | "complete_sprint";

export interface ProjectAction {
  type: ProjectActionType;
  label: string;
  data: Record<string, any>;
}

export interface ProjectActionResult {
  success: boolean;
  message: string;
  data?: any;
}

// ── Prompt ──

export function getProjectActionPrompt(): string {
  return (
    `\n\n### WRITE — Managing Boards, Tasks & Sprints via actions\n` +
    `You have the ability to manage projects (boards), tasks, and sprints. Available actions:\n` +
    `- create_board: Create a new board. Parameters: name (string), description (string, optional)\n` +
    `- delete_board: Delete a board. Parameters: id (string — board name, slug, or UUID)\n` +
    `- create_task: Create a task on a board. Parameters: boardId (string — board name, slug, or UUID), title (string), description (string, optional), priority (string: "low"|"medium"|"high", optional), status (string: "todo"|"in_progress"|"done", optional), sprintId (string — sprint name or UUID, optional; null = backlog), dueDate (string — "YYYY-MM-DD", optional)\n` +
    `- update_task: Update a task. Parameters: id (string — task title or UUID), title (string, optional), description (string, optional), priority (string, optional), status (string, optional), sprintId (string — sprint name or UUID, optional; null = backlog), dueDate (string — "YYYY-MM-DD", optional; null = clear)\n` +
    `- move_task: Move a task to a different status or board. Parameters: id (string — task title or UUID), status (string), boardId (string, optional)\n` +
    `- delete_task: Delete a task. Parameters: id (string — task title or UUID)\n` +
    `- create_sprint: Create a sprint on a board. Parameters: boardId (string — board name, slug, or UUID), name (string), goal (string, optional), startDate (string — defaults to today/today+14 if not provided), endDate (string — defaults to today/today+14 if not provided)\n` +
    `- start_sprint: Start a sprint. Parameters: sprintId (string — UUID of the sprint)\n` +
    `- complete_sprint: Complete a sprint. Parameters: sprintId (string — UUID of the sprint)\n\n` +
    `To perform an action, end your response with:\n` +
    `[action]\n{\n  "type": "action_name",\n  "label": "Human-readable description",\n  "data": { ... parameters ... }\n}\n[/action]\n\n` +
    `The user will see a confirmation card and must approve before the action is executed. You can include multiple [action] blocks in a single response to perform several actions at once.`
  );
}

// ── Execute ──

export async function executeProjectAction(
  action: ProjectAction
): Promise<ProjectActionResult> {
  console.log(
    "[Project Action] Executing action:",
    JSON.stringify(action, null, 2)
  );
  try {
    let result: any;

    switch (action.type) {
      // ── Board actions ──

      case "create_board": {
        const params = {
          name: action.data.name,
          description: action.data.description ?? null,
        };
        console.log(
          `[Project Action] Invoking "create_board" with params:`,
          params
        );
        result = await invoke("create_board", params);
        break;
      }

      case "delete_board": {
        const boardId = await resolveBoardId(
          action.data.id || action.data.boardId
        );
        const params = { id: boardId };
        console.log(
          `[Project Action] Invoking "delete_board" with params:`,
          params
        );
        result = await invoke("delete_board", params);
        break;
      }

      // ── Task actions ──

      case "create_task": {
        const boardId = await resolveBoardId(action.data.boardId);
        const sprintId = action.data.sprintId
          ? await resolveSprintId(action.data.sprintId).catch(() => null)
          : null;
        const params: Record<string, any> = {
          boardId,
          title: action.data.title,
          description: action.data.description ?? null,
          priority: action.data.priority ?? null,
          status: action.data.status ?? "todo",
          sprintId,
          dueDate: action.data.dueDate ?? null,
        };
        console.log(
          `[Project Action] Invoking "create_task" with params:`,
          params
        );
        result = await invoke("create_task", params);
        break;
      }

      case "update_task": {
        const taskId = await resolveTaskId(
          action.data.id || action.data.taskId
        );
        const sprintId = action.data.sprintId
          ? await resolveSprintId(action.data.sprintId).catch(() => null)
          : null;
        const params: Record<string, any> = {
          id: taskId,
          title: action.data.title ?? null,
          description: action.data.description ?? null,
          priority: action.data.priority ?? null,
          status: action.data.status ?? null,
          sprintId,
          dueDate: action.data.dueDate ?? null,
        };
        console.log(
          `[Project Action] Invoking "update_task" with params:`,
          params
        );
        result = await invoke("update_task", params);
        break;
      }

      case "move_task": {
        const taskId = await resolveTaskId(
          action.data.id || action.data.taskId
        );
        const params: Record<string, any> = {
          id: taskId,
          status: action.data.status,
        };
        if (action.data.boardId) {
          params.boardId = action.data.boardId;
        }
        console.log(
          `[Project Action] Invoking "move_task" with params:`,
          params
        );
        result = await invoke("move_task", params);
        break;
      }

      case "delete_task": {
        const taskId = await resolveTaskId(
          action.data.id || action.data.taskId
        );
        const params = { id: taskId };
        console.log(
          `[Project Action] Invoking "delete_task" with params:`,
          params
        );
        result = await invoke("delete_task", params);
        break;
      }

      // ── Sprint actions ──

      case "create_sprint": {
        const boardId = await resolveBoardId(action.data.boardId);
        const today = new Date().toISOString().split("T")[0];
        const twoWeeks = new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0];
        const params = {
          boardId,
          name: action.data.name,
          goal: action.data.goal ?? null,
          startDate: action.data.startDate ?? today,
          endDate: action.data.endDate ?? twoWeeks,
        };
        console.log(
          `[Project Action] Invoking "create_sprint" with params:`,
          params
        );
        result = await invoke("create_sprint", params);
        break;
      }

      case "start_sprint": {
        const params = { sprintId: action.data.sprintId };
        console.log(
          `[Project Action] Invoking "start_sprint" with params:`,
          params
        );
        result = await invoke("start_sprint", params);
        break;
      }

      case "complete_sprint": {
        const params = { sprintId: action.data.sprintId };
        console.log(
          `[Project Action] Invoking "complete_sprint" with params:`,
          params
        );
        result = await invoke("complete_sprint", params);
        break;
      }

      default:
        return {
          success: false,
          message: `Unknown action type: ${action.type}`,
        };
    }

    console.log(`[Project Action] Success:`, result);
    return {
      success: true,
      message: `Successfully executed "${action.label}"`,
      data: result,
    };
  } catch (e: any) {
    console.error("[Project Action] Error executing action:", {
      type: action.type,
      label: action.label,
      data: action.data,
      error: e,
      errorMessage: e?.message,
      errorStack: e?.stack,
      errorString: String(e),
    });
    return {
      success: false,
      message: e?.message || String(e) || "An unknown error occurred",
    };
  }
}
