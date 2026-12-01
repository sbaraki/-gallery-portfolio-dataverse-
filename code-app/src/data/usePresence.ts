import { useEffect, useRef, useState } from "react";
import { PRESENCE_TTL_MS, resolveActiveOthers, type ActiveUser } from "../domain/presence.ts";
import type { Source } from "./sources.ts";

const POLL_BASE_MS = 30_000;
const POLL_JITTER_MS = 3_000;
const HEARTBEAT_MS = 45_000;
const BACKOFF_STEPS_MS = [30_000, 60_000, 120_000, 300_000];

export interface PresenceState {
  users: ActiveUser[];
  nowMs: number;
}

/**
 * Visibility-aware heartbeat and polling hook for live active-user presence.
 * Any Dataverse or host error degrades silently (exponential backoff + hidden cluster).
 */
export function usePresence(source: Source, enabled: boolean): PresenceState {
  const [state, setState] = useState<PresenceState>(() => ({ users: [], nowMs: Date.now() }));
  const rowIdRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const adapter = source.adapter;
    if (!enabled || !source.presenceIdentity || !adapter.heartbeatPresence || !adapter.listActivePresence) {
      setState({ users: [], nowMs: Date.now() });
      return;
    }

    let disposed = false;
    let pollTimer: number | undefined;
    let heartbeatTimer: number | undefined;
    let consecutiveFailures = 0;
    let currentUserObjectId: string | null = null;
    const isHidden = () => document.visibilityState === "hidden";

    const clearTimers = () => {
      if (pollTimer !== undefined) {
        window.clearTimeout(pollTimer);
        pollTimer = undefined;
      }
      if (heartbeatTimer !== undefined) {
        window.clearTimeout(heartbeatTimer);
        heartbeatTimer = undefined;
      }
    };

    const nextPollDelay = () => {
      if (consecutiveFailures > 0) {
        const idx = Math.min(consecutiveFailures - 1, BACKOFF_STEPS_MS.length - 1);
        return BACKOFF_STEPS_MS[idx];
      }
      return POLL_BASE_MS + Math.floor(Math.random() * POLL_JITTER_MS);
    };

    const nextHeartbeatDelay = () => {
      if (consecutiveFailures > 0) {
        const idx = Math.min(consecutiveFailures - 1, BACKOFF_STEPS_MS.length - 1);
        return Math.max(HEARTBEAT_MS, BACKOFF_STEPS_MS[idx]);
      }
      return HEARTBEAT_MS;
    };

    const runPoll = async () => {
      if (disposed || isHidden()) return;
      try {
        const now = Date.now();
        const sinceIso = new Date(now - PRESENCE_TTL_MS).toISOString();
        const records = await adapter.listActivePresence!(sinceIso);
        if (disposed) return;
        consecutiveFailures = 0;
        const active = resolveActiveOthers(records, currentUserObjectId, now, PRESENCE_TTL_MS);
        setState({ users: active, nowMs: now });
      } catch {
        if (disposed) return;
        consecutiveFailures++;
        setState((prev) => (prev.users.length ? { users: [], nowMs: Date.now() } : prev));
      } finally {
        if (!disposed && !isHidden()) {
          pollTimer = window.setTimeout(() => { void runPoll(); }, nextPollDelay());
        }
      }
    };

    const runHeartbeat = async () => {
      if (disposed || isHidden()) return;
      try {
        const identity = await source.presenceIdentity!();
        if (disposed || !identity) return;
        currentUserObjectId = identity.userObjectId;
        const id = await adapter.heartbeatPresence!(identity);
        if (!disposed && id) rowIdRef.current = id;
      } catch {
        if (disposed) return;
        consecutiveFailures++;
      } finally {
        if (!disposed && !isHidden()) {
          heartbeatTimer = window.setTimeout(() => { void runHeartbeat(); }, nextHeartbeatDelay());
        }
      }
    };

    const startCycle = async () => {
      clearTimers();
      if (disposed || isHidden()) return;
      await runHeartbeat();
      if (!disposed && !isHidden()) {
        await runPoll();
      }
    };

    const onVisibilityChange = () => {
      if (isHidden()) {
        clearTimers();
      } else {
        void startCycle();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    void startCycle();

    return () => {
      disposed = true;
      clearTimers();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      const idToClear = rowIdRef.current;
      rowIdRef.current = undefined;
      if (idToClear && adapter.clearPresence) {
        void adapter.clearPresence(idToClear).catch(() => {});
      }
    };
  }, [source, enabled]);

  return state;
}
