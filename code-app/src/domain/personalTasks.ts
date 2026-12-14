/** Private per-user tasks in My hub (backed by User-owned `muse_personaltasks` in Dataverse).
 *  Pure domain rules: quick-capture parsing, sorting, and change builders. */
import { addDays, isISODay } from "./dates.ts";
import type { Changes, Outcome } from "./stageGate.ts";
import type { ISODay, PersonalTask } from "./types.ts";

/** Parse power-user inline date tokens out of a quick-capture string.
 *  Recognises `due:today`, `due:tomorrow` / `due:tmr`, `due:nextweek`, and `due:YYYY-MM-DD`. */
export function parseQuickTask(raw: string, today: ISODay): { name: string; due?: ISODay; pinned?: boolean } {
  let due: ISODay | undefined;
  let pinned: boolean | undefined;
  const cleaned = raw.replace(/(?:^|\s)due:([^\s]+)/gi, (_m, token: string) => {
    const t = token.toLowerCase();
    if (t === "today") { due = today; pinned = true; return ""; }
    if (t === "tomorrow" || t === "tmr") { due = addDays(today, 1); return ""; }
    if (t === "nextweek" || t === "next-week") { due = addDays(today, 7); return ""; }
    if (isISODay(t)) { due = t; return ""; }
    return _m;
  }).replace(/\s+/g, " ").trim();
  return { name: cleaned, due, pinned };
}

/** Sort open personal tasks: pinned ("Today") first, then overdue/soonest due date, then undated by title. */
export function sortPersonalTasks(tasks: PersonalTask[], today: ISODay): { open: PersonalTask[]; done: PersonalTask[] } {
  const open: PersonalTask[] = [];
  const done: PersonalTask[] = [];
  for (const t of tasks) {
    if (t.done) done.push(t);
    else open.push(t);
  }
  open.sort((a, b) => {
    const pa = a.pinned ? 0 : 1;
    const pb = b.pinned ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const oa = a.due && a.due < today ? 0 : 1;
    const ob = b.due && b.due < today ? 0 : 1;
    if (oa !== ob) return oa - ob;
    const da = a.due ?? "9999-99-99";
    const db = b.due ?? "9999-99-99";
    if (da !== db) return da.localeCompare(db);
    return a.name.localeCompare(b.name);
  });
  done.sort((a, b) => (b.doneOn ?? "").localeCompare(a.doneOn ?? "") || a.name.localeCompare(b.name));
  return { open, done };
}

/** Create a new private personal task. */
export function addPersonalTask(
  input: { name: string; due?: ISODay; pinned?: boolean; projectId?: string; notes?: string },
  id: string
): Outcome {
  const name = input.name.trim();
  if (!name) return { ok: false, reason: "Enter a task title." };
  if (input.due && !isISODay(input.due)) return { ok: false, reason: "Enter a valid due date." };
  const record: Record<string, unknown> & { id: string } = {
    id,
    name,
    done: false,
    pinned: !!input.pinned
  };
  if (input.due) record.due = input.due;
  if (input.projectId) record.projectId = input.projectId;
  const notes = input.notes?.trim();
  if (notes) record.notes = notes;
  return {
    ok: true,
    patches: [],
    creates: [{ collection: "personalTasks", record }],
    summary: [`Added "${name}"`]
  };
}

/** Update fields on an existing private personal task. */
export function updatePersonalTask(
  task: PersonalTask,
  next: { name?: string; due?: ISODay | undefined; pinned?: boolean; projectId?: string | undefined; notes?: string | undefined }
): Outcome {
  const set: Record<string, unknown> = {};
  const prev: Record<string, unknown> = {};
  if (next.name !== undefined) {
    const clean = next.name.trim();
    if (!clean) return { ok: false, reason: "Enter a task title." };
    if (clean !== task.name) { set.name = clean; prev.name = task.name; }
  }
  if ("due" in next) {
    if (next.due && !isISODay(next.due)) return { ok: false, reason: "Enter a valid due date." };
    if (next.due !== task.due) { set.due = next.due; prev.due = task.due; }
  }
  if ("pinned" in next && !!next.pinned !== !!task.pinned) { set.pinned = !!next.pinned; prev.pinned = !!task.pinned; }
  if ("projectId" in next && next.projectId !== task.projectId) { set.projectId = next.projectId; prev.projectId = task.projectId; }
  if ("notes" in next) {
    const cleanNotes = next.notes?.trim() || undefined;
    if (cleanNotes !== task.notes) { set.notes = cleanNotes; prev.notes = task.notes; }
  }
  if (!Object.keys(set).length) return { ok: true, patches: [], creates: [], summary: [] };
  return {
    ok: true,
    patches: [{ collection: "personalTasks", id: task.id, set, prev }],
    creates: [],
    summary: [`Updated "${(set.name as string | undefined) ?? task.name}"`]
  };
}

/** Toggle done state on a private personal task. */
export function togglePersonalTaskDone(task: PersonalTask, today: ISODay): Changes {
  const nextDone = !task.done;
  const nextDoneOn = nextDone ? today : undefined;
  return {
    ok: true,
    patches: [{
      collection: "personalTasks",
      id: task.id,
      set: { done: nextDone, doneOn: nextDoneOn },
      prev: { done: !!task.done, doneOn: task.doneOn }
    }],
    creates: [],
    summary: [nextDone ? `Completed "${task.name}"` : `Reopened "${task.name}"`]
  };
}

/** Toggle pinned ("Today") state on a private personal task. */
export function togglePersonalTaskPinned(task: PersonalTask): Changes {
  const nextPinned = !task.pinned;
  return {
    ok: true,
    patches: [{
      collection: "personalTasks",
      id: task.id,
      set: { pinned: nextPinned },
      prev: { pinned: !!task.pinned }
    }],
    creates: [],
    summary: [nextPinned ? `Pinned "${task.name}" to Today` : `Unpinned "${task.name}"`]
  };
}

/** Delete a private personal task. */
export function removePersonalTask(task: PersonalTask): Changes {
  return {
    ok: true,
    patches: [],
    creates: [],
    removes: [{ collection: "personalTasks", id: task.id }],
    summary: [`Deleted "${task.name}"`]
  };
}
