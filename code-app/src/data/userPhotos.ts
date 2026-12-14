/** Lazy, deduped M365 user photo cache + directory lookup.
 *  When an Office 365 Users photo fetcher is registered, fetches circular profile photos on demand
 *  and caches results (including misses) for the session. Without a fetcher (or on 404/offline),
 *  callers fall back to Fluent Avatar's deterministic coloured initials circles. */
import { useEffect, useState } from "react";
import type { User } from "../domain/types.ts";

export type PhotoFetcher = (idOrEmail: string) => Promise<string | undefined>;

let fetcher: PhotoFetcher | undefined;
let generation = 0;
const resolved = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | undefined>>();

export function setPhotoFetcher(fn: PhotoFetcher | undefined): void {
  fetcher = fn;
  generation++;
  resolved.clear();
  inflight.clear();
}

export function clearPhotoCache(): void {
  generation++;
  resolved.clear();
  inflight.clear();
}

export function getUserPhoto(key: string): Promise<string | undefined> {
  const norm = key.trim().toLowerCase();
  if (!norm || !fetcher) return Promise.resolve(undefined);
  if (resolved.has(norm)) return Promise.resolve(resolved.get(norm) ?? undefined);
  const active = inflight.get(norm);
  if (active) return active;
  const gen = generation;
  const p = fetcher(key.trim())
    .then((url) => {
      const clean = url?.trim() || undefined;
      if (gen === generation) {
        resolved.set(norm, clean ?? null);
        inflight.delete(norm);
      }
      return clean;
    })
    .catch((err) => {
      if (gen === generation) {
        const msg = err instanceof Error ? err.message : String(err ?? "");
        if (!/\b(429|5\d\d)\b|timeout|network/i.test(msg)) resolved.set(norm, null);
        inflight.delete(norm);
      }
      return undefined;
    });
  inflight.set(norm, p);
  return p;
}

export function useUserPhoto(key?: string): string | undefined {
  const norm = key?.trim().toLowerCase() ?? "";
  const [url, setUrl] = useState<string | undefined>(() => (norm ? (resolved.get(norm) ?? undefined) : undefined));
  useEffect(() => {
    if (!norm || !fetcher) {
      setUrl(undefined);
      return;
    }
    if (resolved.has(norm)) {
      setUrl(resolved.get(norm) ?? undefined);
      return;
    }
    setUrl(undefined);
    let live = true;
    void getUserPhoto(key!).then((res) => {
      if (live) setUrl(res);
    });
    return () => {
      live = false;
    };
  }, [norm, key]);
  return url;
}

/** Look up a directory User by id, email, or display name (case-insensitive). */
export function findUser(users: readonly User[] | undefined, nameOrId?: string): User | undefined {
  if (!users?.length || !nameOrId) return undefined;
  const q = nameOrId.trim().toLowerCase();
  if (!q) return undefined;
  return users.find((u) =>
    u.id.toLowerCase() === q
    || u.email?.trim().toLowerCase() === q
    || u.name.trim().toLowerCase() === q
  );
}
