/** The EO's replies to requests that are With EO, looked up in the PM's mailbox. Each request is checked once a
 *  session on its own (when a screen shows it), and again on "Check for replies". Shared by every screen through a
 *  module-level cache, so the Portfolio queue and a project's Spending tab don't search twice. */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { MailSummary } from "../domain/emailApproval.ts";
import type { Expense } from "../domain/types.ts";
import { findReplies } from "./approval.ts";
import type { Ctx } from "./ctx.ts";

export type ReplyState = { kind: "checking" } | { kind: "found"; replies: MailSummary[] } | { kind: "none"; at: number } | { kind: "error"; message: string };

const cache = new Map<string, ReplyState>();
const listeners = new Set<() => void>();
let version = 0;
const emit = () => { version++; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

async function check(ctx: Ctx, e: Expense) {
  if (cache.get(e.id)?.kind === "checking") return;
  cache.set(e.id, { kind: "checking" }); emit();
  try {
    const replies = await findReplies(ctx, e);
    cache.set(e.id, replies.length ? { kind: "found", replies } : { kind: "none", at: Date.now() });
  } catch (err) {
    cache.set(e.id, { kind: "error", message: (err as Error).message });
  }
  emit();
}

/** Replies for these requests; `enabled` false (direct route, or not an admin) looks nothing up. */
export function useReplies(ctx: Ctx, waiting: Expense[], enabled: boolean) {
  useSyncExternalStore(subscribe, () => version);
  const ids = waiting.map((e) => e.id).join(",");
  useEffect(() => {
    if (!enabled) return;
    for (const e of waiting) if (!cache.has(e.id)) void check(ctx, e);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ids]);
  const recheck = useCallback((e: Expense) => { void check(ctx, e); }, [ctx]);
  return { get: (id: string): ReplyState | undefined => (enabled ? cache.get(id) : undefined), recheck };
}

/** Forget a request's lookup (it was recorded or returned). */
export const forgetReplies = (id: string) => { cache.delete(id); emit(); };
