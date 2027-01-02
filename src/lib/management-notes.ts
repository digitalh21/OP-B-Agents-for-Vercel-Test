/**
 * Management-only private notes & commands.
 *
 * Visible and editable ONLY to management roles. The API filters on the
 * session role server-side, so these rows are never serialised to an agent —
 * the UI additionally hides the panel for non-management roles.
 */
export const NOTE_ENTITY_TYPES = ["helpdesk", "approval", "submission", "profile", "lead"] as const;
export type NoteEntityType = (typeof NOTE_ENTITY_TYPES)[number];

export const NOTE_COMMANDS: Array<{ value: string; label: string }> = [
  { value: "NOTE", label: "Internal Note" },
  { value: "CALL_BACK", label: "Call Back Later" },
  { value: "PRIORITY", label: "Escalate Priority" },
  { value: "HOLD", label: "Put On Hold" },
  { value: "ESCALATE", label: "Escalate to Admin" },
  { value: "VERIFY", label: "Verify Before Action" },
  { value: "CLOSE", label: "Approve & Close" },
];

/** Roles allowed to read/write management notes (agents are never allowed). */
export const MANAGEMENT_NOTE_ROLES = ["ADMIN", "HR", "MANAGER"] as const;

export function canUseManagementNotes(role: string | null | undefined): boolean {
  return (MANAGEMENT_NOTE_ROLES as readonly string[]).includes(String(role ?? "").toUpperCase());
}

export const isNoteEntityType = (v: unknown): v is NoteEntityType =>
  typeof v === "string" && (NOTE_ENTITY_TYPES as readonly string[]).includes(v);

export const isNoteCommand = (v: unknown): boolean =>
  typeof v === "string" && NOTE_COMMANDS.some((c) => c.value === v);

export type ManagementNote = {
  id: number;
  entityType: string;
  entityId: string;
  noteText: string;
  commandType: string;
  createdByName: string | null;
  createdByRole: string | null;
  createdAt: string;
  updatedAt: string;
};

export const commandLabel = (value: string | null | undefined) =>
  NOTE_COMMANDS.find((c) => c.value === value)?.label ?? value ?? "Internal Note";
