/** What every screen gets from the shell. */
import type { Source } from "../data/sources.ts";
import type { SaveState } from "../data/store.ts";
import type { LoadDiagnostics } from "../domain/dataHealth.ts";
import type { Changes } from "../domain/stageGate.ts";
import type { ISODay, Portfolio, User } from "../domain/types.ts";
import type { Open, Route } from "./route.ts";
import type { Me } from "../domain/access.ts";
import type { RoadmapFilter } from "../domain/roadmap.ts";

export type Role = "customizer" | "admin" | "member";
/** Customizer: institutional setup & shared master schedule. Admin: day-to-day governance (gate decisions,
 *  checklists, team staffing, spending approvals, forecasts, log). Member: project work on assigned projects. */
export type Need = "customizer" | "admin" | "member";

export type ChartSpotType = "project" | "gate" | "phase" | "gallery";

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
  refreshing: boolean;
  lastLoadedAt?: number;
  refresh(): Promise<void>;
  dismissError(): void;
  diagnostics: LoadDiagnostics;
  canUndo: boolean;
  undoLabel?: string;
  undo(): void;
  /** Admin work: can("admin"). A project's work: can("member", projectId) — admins anywhere, members on their projects. */
  can(need: Need, projectId?: string): boolean;
  /** Apply a rules outcome; refused (with a toast) when the role can't, or a member's change reaches outside their projects. */
  apply(label: string, c: Changes, need?: Need, opts?: ApplyOptions): void;
  toast(title: string, intent?: "success" | "warning" | "error" | "info"): void;
  go(r: Route): void;
  /** Where we are: the screen, and the record open over it (if any). */
  route: Route;
  /** Open a project workspace or inspector drawer over the current screen (or close everything: undefined). */
  open(o: Open | undefined): void;
  /** Close only the right-side inspector drawer, keeping any open project workspace underneath intact. */
  closeInspector(): void;
  /** Close any record and show this one on the roadmap: scrolled to, expanded and highlighted. */
  showOnRoadmap(o: { type: ChartSpotType; id: string }): void;
  /** What "Show on roadmap" asked the roadmap to point at, until something else is chosen. */
  spot?: { type: ChartSpotType; id: string; at: number };
  /** Open the new-project dialog (admins), optionally in a given gallery. */
  newProject(galleryId?: string): void;
  /** Open the admin Settings dialog (the header gear), e.g. from the EO email draft's "Open Settings" link. */
  openSettings(): void;
  /** The real id for a record created this session under a temporary id (or the id itself). */
  resolveId(id: string): string;
  /** Site → gallery → project filter, shared by the roadmap and its rails (Filters.tsx). */
  filter: RoadmapFilter;
  setFilter(f: RoadmapFilter): void;
}

/** final: not undoable (an approval whose record is emailed). quiet: no toast (bookkeeping). onDone: whether it saved. */
/** `final`: no undo. `quiet`: no toast. `unchecked`: skip the "changed by someone else" check, for bookkeeping on a
 *  row the app itself just changed outside the store (the approval PDF upload). `undoHint`: a short clause the undo
 *  toast shows beside its Undo link, naming what undoing removes. */
export interface ApplyOptions { final?: boolean; quiet?: boolean; unchecked?: boolean; undoHint?: string; onDone?(ok: boolean): void }

export const saveText = (s: SaveState) =>
  s.kind === "saving" ? "Saving…" : s.kind === "saved" ? "Saved" : s.kind === "error" ? (s.conflict ? "Conflict — refreshed" : "Not saved") : "";

/** Turn a failed save into a banner message without mangling ConflictError's own ending punctuation. */
export function formatSaveError(s: SaveState): { intent: "error" | "warning"; text: string } | undefined {
  if (s.kind !== "error") return undefined;
  if (s.conflict) return { intent: "warning", text: s.message };
  const trimmed = s.message.replace(/\.+$/, "");
  return { intent: "error", text: `${trimmed}. The change was undone.` };
}

const CUSTOMIZER_EMAIL = "spencer.baraki@gov.ab.ca";
const CUSTOMIZER_NAME = "spencer baraki";

/** True only for the app maker/customizer (gates Configuration settings and View as member preview). */
export function isCustomizer(who: Pick<Ctx, "user" | "me" | "users">): boolean {
  const meEmail = who.me?.id ? who.users.find((u) => u.id === who.me?.id)?.email : undefined;
  return [who.user, who.me?.name, meEmail].some((v) => {
    const s = v?.trim().toLowerCase();
    return s === CUSTOMIZER_EMAIL || s === CUSTOMIZER_NAME;
  });
}
