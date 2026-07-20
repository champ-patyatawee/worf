import { invoke } from "@tauri-apps/api/core";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── Resolvers ──

export async function resolveNoteId(idOrSlug: string): Promise<string> {
  if (UUID_REGEX.test(idOrSlug)) return idOrSlug;
  console.log("[Note Action] Resolving note:", idOrSlug);
  try {
    // get_note already handles both UUID and slug lookup
    const result = await invoke<any>("get_note", { idOrSlug });
    console.log("[Note Action] Resolved via get_note:", result.note.title, "→", result.note.id);
    return result.note.id;
  } catch {
    // Fuzzy match by title
    const notes = await invoke<any[]>("list_notes", {});
    function normalize(str: string): string {
      return str.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    }
    const normalizedInput = normalize(idOrSlug);
    const match = notes.find((n: any) => {
      if (n.id?.toLowerCase() === idOrSlug.toLowerCase()) return true;
      if (n.title?.toLowerCase() === idOrSlug.toLowerCase()) return true;
      if (normalize(n.title || "") === normalizedInput) return true;
      if (normalize(n.title || "").includes(normalizedInput)) return true;
      return false;
    });
    if (match) {
      console.log("[Note Action] Resolved note by title:", match.title, "→", match.id);
      return match.id;
    }
    throw new Error(`Could not find note matching "${idOrSlug}"`);
  }
}

export async function resolveFolderId(name: string): Promise<string> {
  console.log("[Note Action] Resolving folder:", name);
  const folders = await invoke<any[]>("list_folders");
  function normalize(str: string): string {
    return str.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }
  const normalizedInput = normalize(name);
  const match = folders.find((f: any) => {
    if (f.id?.toLowerCase() === name.toLowerCase()) return true;
    if (f.name?.toLowerCase() === name.toLowerCase()) return true;
    if (normalize(f.name || "") === normalizedInput) return true;
    if (normalize(f.name || "").includes(normalizedInput)) return true;
    return false;
  });
  if (match) {
    console.log("[Note Action] Resolved folder:", match.name, "→", match.id);
    return match.id;
  }
  throw new Error(`Could not find folder matching "${name}". Available: ${folders.map((f: any) => f.name).join(", ")}`);
}

// ── System prompt for note/folder actions ──

export function getNoteActionPrompt(): string {
  return (
    `\n\n### WRITE — Managing Notes & Folders\n` +
    `You can also manage notes and folders. Available actions:\n` +
    `- create_note: Create a new note. Parameters: title (string, optional — defaults to "Untitled"), folderId (string, optional — null = unfiled), tags (string, optional — comma-separated)\n` +
    `- update_note: Update a note. Parameters: id (string — title or UUID), title (string, optional), content (string, optional), tags (string, optional)\n` +
    `- delete_note: Delete a note. Parameters: id (string — title or UUID)\n` +
    `- move_note: Move a note to a folder. Parameters: id (string — title or UUID), folderId (string, optional — folder name, UUID, or null for unfiled)\n` +
    `- create_folder: Create a new folder. Parameters: name (string)\n` +
    `- rename_folder: Rename a folder. Parameters: id (string — folder name or UUID), name (string)\n` +
    `- delete_folder: Delete a folder. Parameters: id (string — folder name or UUID)\n\n` +
    `For "id" and "folderId" parameters, you can use the note title, folder name, or the actual UUID. The system will resolve it automatically.\n\n` +
    `To perform an action, end your response with:\n` +
    `[action]\n{\n  "type": "action_name",\n  "label": "Human-readable description",\n  "data": { ... parameters ... }\n}\n[/action]\n\n` +
    `The user will see a confirmation card and must approve before the action is executed.`
  );
}
