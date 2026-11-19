/** What every screen gets from the shell. */
import type { Source } from "../data/sources.ts";
import type { SaveState } from "../data/store.ts";
import type { Changes } from "../domain/stageGate.ts";
import type { ISODay, Portfolio, User } from "../domain/types.ts";
import type { Route } from "./route.ts";

export type Role = "admin" | "member";
/** Admin: schedules, gates, approvals. Member: project work (RAID, spending requests). */
export type Need = "admin" | "member";

export interface Ctx {
  data: Portfolio;
  today: ISODay;
  role: Role;
  user?: string;
  /** The environment's user directory (M365): pickers list these as assignees. */
  users: User[];
  source: Source;
  save: SaveState;
  canUndo: boolean;
  undoLabel?: string;
  undo(): void;
  can(need: Need): boolean;
  /** Apply a rules outcome; refused (with a toast) when the role can't. */
  apply(label: string, c: Changes, need?: Need): void;
  toast(title: string, intent?: "success" | "warning" | "error" | "info"): void;
  go(r: Route): void;
  /** Open the new-project dialog (admins), optionally in a given gallery. */
  newProject(galleryId?: string): void;
  /** The real id for a record created this session under a temporary id (or the id itself). */
  resolveId(id: string): string;
}

export const saveText = (s: SaveState) =>
  s.kind === "saving" ? "Saving…" : s.kind === "saved" ? "All changes saved" : s.kind === "error" ? "Not saved" : "";
