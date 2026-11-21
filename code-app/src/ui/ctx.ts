/** What every screen gets from the shell. */
import type { Source } from "../data/sources.ts";
import type { SaveState } from "../data/store.ts";
import type { Changes } from "../domain/stageGate.ts";
import type { ISODay, Portfolio, User } from "../domain/types.ts";
import type { Route } from "./route.ts";
import type { Me } from "../domain/access.ts";
import type { RoadmapFilter } from "../domain/roadmap.ts";

export type Role = "admin" | "member";
/** Admin: schedules, gates, approvals, assignments. Member: project work (RAID, spending requests, expenses,
 *  milestones) on the projects they are assigned to (domain/access.ts). */
export type Need = "admin" | "member";

export interface Ctx {
  data: Portfolio;
  today: ISODay;
  role: Role;
  /** Who is signed in: their Dataverse user id (matches project assignments) and name. */
  me: Me;
  user?: string;
  /** The environment's user directory (M365): pickers list these as assignees. */
  users: User[];
  source: Source;
  save: SaveState;
  canUndo: boolean;
  undoLabel?: string;
  undo(): void;
  /** Admin work: can("admin"). A project's work: can("member", projectId) — admins anywhere, members on their projects. */
  can(need: Need, projectId?: string): boolean;
  /** Apply a rules outcome; refused (with a toast) when the role can't, or a member's change reaches outside their projects. */
  apply(label: string, c: Changes, need?: Need, opts?: ApplyOptions): void;
  toast(title: string, intent?: "success" | "warning" | "error" | "info"): void;
  go(r: Route): void;
  /** Open the new-project dialog (admins), optionally in a given gallery. */
  newProject(galleryId?: string): void;
  /** The real id for a record created this session under a temporary id (or the id itself). */
  resolveId(id: string): string;
  /** Site → gallery → project filter, shared by the roadmap and the portfolio (Filters.tsx). */
  filter: RoadmapFilter;
  setFilter(f: RoadmapFilter): void;
}

/** final: not undoable (an approval whose record is emailed). quiet: no toast (bookkeeping). onDone: whether it saved. */
/** `final`: no undo. `quiet`: no toast. `unchecked`: skip the "changed by someone else" check, for bookkeeping on a
 *  row the app itself just changed outside the store (the approval PDF upload). */
export interface ApplyOptions { final?: boolean; quiet?: boolean; unchecked?: boolean; onDone?(ok: boolean): void }

export const saveText = (s: SaveState) =>
  s.kind === "saving" ? "Saving…" : s.kind === "saved" ? "All changes saved" : s.kind === "error" ? "Not saved" : "";
