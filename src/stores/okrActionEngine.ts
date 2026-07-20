import { invoke } from "@tauri-apps/api/core";
import { resolveNoteId, resolveFolderId } from "./notesActionEngine";
import { executeProjectAction } from "./projectActionEngine";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveObjectiveId(idOrSlug: string): Promise<string> {
  // If it's already a valid UUID, use it directly
  if (UUID_REGEX.test(idOrSlug)) {
    return idOrSlug;
  }

  console.log("[OKR Action] objectiveId is not a UUID, resolving:", idOrSlug);
  try {
    const objectives = await invoke<any[]>("list_objectives", {});

    // Aggressive normalization: lowercase, replace all non-alphanumeric with dashes, collapse, trim
    function normalize(str: string): string {
      return str
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    }

    const normalizedInput = normalize(idOrSlug);

    const match = objectives.find((o: any) => {
      const oTitle = o.title || "";
      const oId = o.id || "";

      // Direct UUID match
      if (oId.toLowerCase() === idOrSlug.toLowerCase()) return true;
      // Exact title match
      if (oTitle.toLowerCase() === idOrSlug.toLowerCase()) return true;
      // Normalized comparison (handles slash→dash, space→dash, etc.)
      if (normalize(oTitle) === normalizedInput) return true;
      // Normalized input is contained in normalized title
      if (normalize(oTitle).includes(normalizedInput)) return true;
      // Normalized title is contained in normalized input
      if (normalizedInput.includes(normalize(oTitle))) return true;

      return false;
    });

    if (match) {
      console.log("[OKR Action] Resolved objective:", `"${match.title}"`, "→ ID:", match.id);
      return match.id;
    }

    // If no match found, log all available objectives and throw
    console.warn("[OKR Action] Could not resolve objectiveId. Available objectives:", objectives);
    throw new Error(
      `Could not find objective matching "${idOrSlug}". Available: ${objectives.map((o: any) => o.title).join(", ")}`
    );
  } catch (e: any) {
    if (e.message?.includes("Could not find objective")) throw e;
    console.warn("[OKR Action] Failed to list objectives for resolution:", e);
    throw new Error(`Invalid objectiveId "${idOrSlug}" — expected a UUID or matching objective title`);
  }
}

async function resolveKeyResultId(idOrTitle: string): Promise<string> {
  // If it's already a valid UUID, use it directly
  if (UUID_REGEX.test(idOrTitle)) {
    return idOrTitle;
  }

  console.log("[OKR Action] keyResultId is not a UUID, resolving:", idOrTitle);
  try {
    const objectives = await invoke<any[]>("list_objectives", {});

    // Aggressive normalization (same as resolveObjectiveId)
    function normalize(str: string): string {
      return str
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    }

    const normalizedInput = normalize(idOrTitle);

    // Fetch full details for all objectives to get key results
    const objectiveDetails = await Promise.all(
      objectives.map((o: any) =>
        invoke<any>("get_objective", { id: o.id }).catch(() => null)
      )
    );

    // Search through all key results
    for (const obj of objectiveDetails) {
      if (!obj || !obj.key_results) continue;
      for (const kr of obj.key_results) {
        const krId = kr.id || "";
        const krTitle = kr.title || "";

        // Direct UUID match
        if (krId.toLowerCase() === idOrTitle.toLowerCase()) {
          console.log("[OKR Action] Resolved key result by ID:", krTitle, "→", krId);
          return krId;
        }
        // Exact title match
        if (krTitle.toLowerCase() === idOrTitle.toLowerCase()) {
          console.log("[OKR Action] Resolved key result by exact title:", krTitle, "→", krId);
          return krId;
        }
        // Normalized comparison
        if (normalize(krTitle) === normalizedInput) {
          console.log("[OKR Action] Resolved key result by normalized title:", krTitle, "→", krId);
          return krId;
        }
        // Normalized input is contained in normalized title
        if (normalize(krTitle).includes(normalizedInput)) {
          console.log("[OKR Action] Resolved key result by partial match:", krTitle, "→", krId);
          return krId;
        }
      }
    }

    // If we get here, collect all KR titles for the error message
    const allKrTitles: string[] = [];
    for (const obj of objectiveDetails) {
      if (!obj || !obj.key_results) continue;
      for (const kr of obj.key_results) {
        allKrTitles.push(kr.title);
      }
    }

    console.warn("[OKR Action] Could not resolve keyResultId. Available KRs:", allKrTitles);
    throw new Error(
      `Could not find key result matching "${idOrTitle}". Available: ${allKrTitles.join(", ")}`
    );
  } catch (e: any) {
    if (e.message?.includes("Could not find key result")) throw e;
    console.warn("[OKR Action] Failed to resolve key result:", e);
    throw new Error(`Invalid keyResultId "${idOrTitle}" — expected a UUID or matching KR title`);
  }
}

// ── Types ──

export interface OkrAction {
  type:
    | "create_objective" | "update_objective" | "delete_objective"
    | "create_key_result" | "update_key_result" | "delete_key_result"
    | "create_note" | "update_note" | "delete_note" | "move_note"
    | "create_folder" | "rename_folder" | "delete_folder"
    // Project actions
    | "create_board" | "delete_board"
    | "create_task" | "update_task" | "move_task" | "delete_task"
    | "create_sprint" | "start_sprint" | "complete_sprint";
  label: string;
  data: Record<string, any>;
}

export interface OkrActionResult {
  success: boolean;
  message: string;
  data?: any;
}

// ── Parse actions from AI response ──

const ACTION_REGEX = /\[action\]\s*(\{[\s\S]*?\})\s*\[\/action\]/g;

export function parseActions(content: string): OkrAction[] {
  const actions: OkrAction[] = [];
  let match: RegExpExecArray | null;

  while ((match = ACTION_REGEX.exec(content)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (
        parsed &&
        typeof parsed === "object" &&
        typeof parsed.type === "string" &&
        typeof parsed.label === "string" &&
        parsed.data &&
        typeof parsed.data === "object"
      ) {
        actions.push(parsed as OkrAction);
      }
    } catch {
      // Skip malformed action blocks
    }
  }

  return actions;
}

// ── Strip action blocks from displayed content ──

export function stripActionBlocks(content: string): string {
  // Remove complete [action]{...}[/action] blocks
  let cleaned = content.replace(ACTION_REGEX, "");
  // Remove incomplete [action] blocks (during streaming where [/action] hasn't arrived yet)
  // Matches [action] followed by anything up to end of string (no [/action] required)
  cleaned = cleaned.replace(/\[action\][\s\S]*$/, "");
  return cleaned.trim();
}

// ── Execute a single action via Tauri invoke ──

export async function executeAction(action: OkrAction): Promise<OkrActionResult> {
  console.log("[OKR Action] Executing action:", JSON.stringify(action, null, 2));
  try {
    let result: any;

    switch (action.type) {
      case "create_objective": {
        const params = {
          title: action.data.title,
          description: action.data.description ?? null,
          quarter: action.data.quarter,
          year: action.data.year,
        };
        console.log(`[OKR Action] Invoking "create_objective" with params:`, params);
        result = await invoke("create_objective", params);
        break;
      }

      case "update_objective": {
        const params = {
          id: action.data.id,
          title: action.data.title ?? null,
          description: action.data.description ?? null,
        };
        console.log(`[OKR Action] Invoking "update_objective" with params:`, params);
        result = await invoke("update_objective", params);
        break;
      }

      case "delete_objective": {
        const params = { id: action.data.id };
        console.log(`[OKR Action] Invoking "delete_objective" with params:`, params);
        result = await invoke("delete_objective", params);
        break;
      }

      case "create_key_result": {
        if (!action.data.targetValue && action.data.targetValue !== 0) {
          console.warn("[OKR Action] Missing required field targetValue for create_key_result");
          return { success: false, message: "Missing required field: targetValue" };
        }
        const resolvedObjectiveId = await resolveObjectiveId(action.data.objectiveId);
        const params = {
          objectiveId: resolvedObjectiveId,
          title: action.data.title,
          targetValue: action.data.targetValue,
          unit: action.data.unit ?? null,
          confidence: action.data.confidence ?? null,
        };
        console.log(`[OKR Action] Invoking "create_key_result" with params:`, params);
        result = await invoke("create_key_result", params);
        break;
      }

      case "update_key_result": {
        const resolvedId = await resolveKeyResultId(action.data.id);
        const params = {
          id: resolvedId,
          currentValue: action.data.currentValue ?? null,
          confidence: action.data.confidence ?? null,
        };
        console.log(`[OKR Action] Invoking "update_key_result" with params:`, params);
        result = await invoke("update_key_result", params);
        break;
      }

      case "delete_key_result": {
        const resolvedId = await resolveKeyResultId(action.data.id);
        const params = { id: resolvedId };
        console.log(`[OKR Action] Invoking "delete_key_result" with params:`, params);
        result = await invoke("delete_key_result", params);
        break;
      }

      case "create_note": {
        const resolvedFolderId = action.data.folderId
          ? await resolveFolderId(action.data.folderId)
          : null;
        const params = {
          title: action.data.title ?? null,
          folderId: resolvedFolderId,
          tags: action.data.tags ?? null,
        };
        console.log(`[OKR Action] Invoking "create_note" with params:`, params);
        result = await invoke("create_note", params);
        break;
      }

      case "update_note": {
        const resolvedId = await resolveNoteId(action.data.id);
        const params = {
          id: resolvedId,
          title: action.data.title ?? null,
          content: action.data.content ?? null,
          tags: action.data.tags ?? null,
        };
        console.log(`[OKR Action] Invoking "update_note" with params:`, params);
        result = await invoke("update_note", params);
        break;
      }

      case "delete_note": {
        const resolvedId = await resolveNoteId(action.data.id);
        const params = { id: resolvedId };
        console.log(`[OKR Action] Invoking "delete_note" with params:`, params);
        result = await invoke("delete_note", params);
        break;
      }

      case "move_note": {
        const resolvedId = await resolveNoteId(action.data.id);
        const resolvedFolderId = action.data.folderId
          ? await resolveFolderId(action.data.folderId)
          : null;
        const params = { id: resolvedId, folderId: resolvedFolderId };
        console.log(`[OKR Action] Invoking "move_note" with params:`, params);
        result = await invoke("move_note", params);
        break;
      }

      case "create_folder": {
        const params = { name: action.data.name };
        console.log(`[OKR Action] Invoking "create_folder" with params:`, params);
        result = await invoke("create_folder", params);
        break;
      }

      case "rename_folder": {
        const resolvedId = await resolveFolderId(action.data.id);
        const params = { id: resolvedId, name: action.data.name };
        console.log(`[OKR Action] Invoking "rename_folder" with params:`, params);
        result = await invoke("rename_folder", params);
        break;
      }

      case "delete_folder": {
        const resolvedId = await resolveFolderId(action.data.id);
        const params = { id: resolvedId };
        console.log(`[OKR Action] Invoking "delete_folder" with params:`, params);
        result = await invoke("delete_folder", params);
        break;
      }

      // ── Project actions ──
      case "create_board":
      case "delete_board":
      case "create_task":
      case "update_task":
      case "move_task":
      case "delete_task":
      case "create_sprint":
      case "start_sprint":
      case "complete_sprint": {
        const projResult = await executeProjectAction({ type: action.type, data: action.data, label: action.label });
        if (!projResult.success) return projResult;
        result = projResult.data;
        break;
      }

      default:
        return {
          success: false,
          message: `Unknown action type: ${(action as any).type}`,
        };
    }

    console.log(`[OKR Action] Success:`, result);
    return {
      success: true,
      message: `Successfully executed "${action.label}"`,
      data: result,
    };
  } catch (e: any) {
    console.error("[OKR Action] Error executing action:", {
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

// ── System prompt instructions for the AI ──

export function getReadCapabilitiesPrompt(): string {
  return (
    `\n\n## Your Capabilities\n\n` +
    `You can both READ and WRITE the user's workspace data.\n\n` +
    `### READ — Available in your context above\n` +
    `The workspace data above contains:\n` +
    `- **Notes**: Recent notes with titles, tags, and content\n` +
    `- **OKRs**: Objectives with key results, progress, current/target values, and IDs\n` +
    `- **Projects**: Boards with task counts and tasks due soon\n\n` +
    `Use this data to answer questions about the user's notes and OKRs. For example:\n` +
    `- "List all my OKRs" → read the OKRs from the context\n` +
    `- "Find notes about X" → read the notes from the context\n` +
    `- "What progress have I made?" → read the OKR data from the context`
  );
}

export function getOkrActionPrompt(): string {
  return (
    `\n\n### WRITE — Managing OKRs via actions\n` +
    `You have the ability to manage OKRs. Available actions:\n` +
    `- create_objective: Create a new objective. Parameters: title (string), description (string, optional), quarter (string like "Q3"), year (number)\n` +
    `- update_objective: Update an objective. Parameters: id (string), title (string, optional), description (string, optional)\n` +
    `- delete_objective: Delete an objective. Parameters: id (string)\n` +
    `- create_key_result: Create a key result. Parameters: objectiveId (string), title (string), targetValue (number), unit (string, optional), confidence (number 1-10, optional). Note: initial value starts at 0 automatically.\n` +
    `- update_key_result: Update a key result. Parameters: id (string), currentValue (number, optional), confidence (number 1-10, optional)\n` +
    `- delete_key_result: Delete a key result. Parameters: id (string)\n\n` +
    `To perform an action, end your response with:\n` +
    `[action]\n{\n  "type": "action_name",\n  "label": "Human-readable description",\n  "data": { ... parameters ... }\n}\n[/action]\n\n` +
    `The user will see a confirmation card and must approve before the action is executed. You can include multiple [action] blocks in a single response to perform several actions at once.`
  );
}
