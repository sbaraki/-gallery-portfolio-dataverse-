/**
 * Pure presence domain rules: initials, TTL staleness, self-exclusion, deduplication,
 * deterministic avatar tones, overflow partitioning, and recency formatting.
 */

export interface PresenceRecord {
  id: string;
  userObjectId: string;
  displayName: string;
  email: string;
  lastSeen: string;
}

export interface ActiveUser {
  userObjectId: string;
  displayName: string;
  email: string;
  initials: string;
  lastSeen: string;
  toneIndex: number;
}

export const PRESENCE_TTL_MS = 120_000;
export const PRESENCE_FUTURE_SKEW_MS = 60_000;
export const PRESENCE_PALETTE_SIZE = 6;

/**
 * Derive 1-2 uppercase initials from a display name, falling back to email local part or "?".
 * Strips parenthetical suffixes ("Maya Chen (PMO)" -> "MC") and handles "Last, First" ("Chen, Maya" -> "MC").
 */
export function getInitials(displayName: string, email?: string): string {
  const cleaned = displayName.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned) {
    if (cleaned.includes(",")) {
      const [lastPart, firstPart] = cleaned.split(",", 2).map((s) => s.trim());
      const firstToken = firstPart?.split(/\s+/)[0] ?? "";
      const lastToken = lastPart?.split(/\s+/)[0] ?? "";
      if (firstToken && lastToken) return (firstToken[0] + lastToken[0]).toUpperCase();
    }
    const tokens = cleaned.split(/\s+/).filter(Boolean);
    if (tokens.length >= 2) {
      return (tokens[0][0] + tokens[tokens.length - 1][0]).toUpperCase();
    }
    if (tokens.length === 1) {
      return tokens[0].slice(0, 2).toUpperCase();
    }
  }

  const localPart = (email ?? "").split("@")[0]?.trim() ?? "";
  if (localPart) {
    const emailTokens = localPart.split(/[._-]+/).filter(Boolean);
    if (emailTokens.length >= 2) {
      return (emailTokens[0][0] + emailTokens[emailTokens.length - 1][0]).toUpperCase();
    }
    return localPart.slice(0, 2).toUpperCase();
  }

  return "?";
}

/**
 * Check whether a heartbeat timestamp is active within ttlMs (tolerating up to 60s of future clock skew).
 */
export function isPresenceActive(
  lastSeenIso: string,
  nowMs: number,
  ttlMs: number = PRESENCE_TTL_MS,
): boolean {
  const ts = Date.parse(lastSeenIso);
  if (Number.isNaN(ts)) return false;
  const ageMs = nowMs - ts;
  return ageMs <= ttlMs && ageMs >= -PRESENCE_FUTURE_SKEW_MS;
}

/**
 * Deterministic 0..(paletteSize-1) tone index from a user's object ID.
 */
export function getPresenceToneIndex(
  userObjectId: string,
  paletteSize: number = PRESENCE_PALETTE_SIZE,
): number {
  if (paletteSize <= 0) return 0;
  const key = userObjectId.trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % paletteSize;
}

/**
 * Filter out self and stale records, deduplicate by userObjectId (keeping freshest lastSeen),
 * and sort deterministically by displayName.
 */
export function resolveActiveOthers(
  records: PresenceRecord[],
  currentUserObjectId: string | null,
  nowMs: number,
  ttlMs: number = PRESENCE_TTL_MS,
): ActiveUser[] {
  const selfKey = currentUserObjectId?.trim().toLowerCase() ?? null;
  const byUser = new Map<string, PresenceRecord>();

  for (const r of records) {
    const key = r.userObjectId.trim().toLowerCase();
    if (!key) continue;
    if (selfKey && key === selfKey) continue;
    if (!isPresenceActive(r.lastSeen, nowMs, ttlMs)) continue;

    const existing = byUser.get(key);
    if (!existing || Date.parse(r.lastSeen) > Date.parse(existing.lastSeen)) {
      byUser.set(key, r);
    }
  }

  const users: ActiveUser[] = [];
  for (const r of byUser.values()) {
    const displayName = r.displayName.trim() || r.email.trim() || "Unknown user";
    users.push({
      userObjectId: r.userObjectId,
      displayName,
      email: r.email,
      initials: getInitials(r.displayName, r.email),
      lastSeen: r.lastSeen,
      toneIndex: getPresenceToneIndex(r.userObjectId),
    });
  }

  users.sort((a, b) => {
    const byName = a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" });
    return byName !== 0 ? byName : a.userObjectId.localeCompare(b.userObjectId);
  });

  return users;
}

/**
 * Split active colleagues into inline visible avatars and overflow popover entries.
 */
export function partitionPresence(
  users: ActiveUser[],
  maxVisible: number = 4,
): { visible: ActiveUser[]; overflow: ActiveUser[] } {
  const limit = Math.max(0, maxVisible);
  return {
    visible: users.slice(0, limit),
    overflow: users.slice(limit),
  };
}

/**
 * Format recency for tooltips and the presence popover.
 */
export function formatPresenceRecency(lastSeenIso: string, nowMs: number): string {
  const ts = Date.parse(lastSeenIso);
  if (Number.isNaN(ts)) return "Active now";
  const ageMs = Math.max(0, nowMs - ts);
  if (ageMs < 60_000) return "Active now";
  const minutes = Math.floor(ageMs / 60_000);
  return `Active ${minutes}m ago`;
}
