/**
 * Where the data comes from:
 * - inside the Power Apps player (framed): live Dataverse through the Power Apps SDK, as the signed-in user;
 * - opened directly (vite dev / preview): the seeded sample (app/data/portfolio.json) with edits kept in this browser.
 * Override with ?source=dataverse or ?source=sample.
 */
import { DATA_SOURCES_INFO, createDataverseAdapter, listSystemUsers, withTimeout, type DataAdapter, type SdkClient } from "../dataverse.js";
import samplePortfolio from "../../../app/data/portfolio.json";
import { COLLECTIONS, normalizePortfolio, type Portfolio, type User } from "../domain/types.ts";

export interface Source {
  kind: "dataverse" | "sample";
  adapter: DataAdapter;
  badge: { label: string; title: string };
  /** The signed-in user's display name, when the host knows it. */
  user(): Promise<string | undefined>;
  /** The environment's user directory (M365): who can be assigned things. */
  users(): Promise<User[]>;
}

const HOST_TIMEOUT_MS = 10_000;

export function pickSource(): Source {
  const forced = new URLSearchParams(location.search).get("source");
  let framed = true;
  try { framed = window.self !== window.top; } catch { framed = true; }
  const kind = forced === "sample" || forced === "dataverse" ? forced : framed ? "dataverse" : "sample";
  return kind === "dataverse" ? dataverseSource() : sampleSource();
}

function dataverseSource(): Source {
  type Sdk = { getContext: () => Promise<{ user?: { fullName?: string; userPrincipalName?: string } }>; client: SdkClient };
  let sdk: Sdk | undefined;
  let ready: Promise<Sdk> | undefined;
  const ensureHost = (): Promise<Sdk> => (ready ??= (async () => {
    if (!sdk) {
      const [app, data] = await Promise.all([import("@microsoft/power-apps/app"), import("@microsoft/power-apps/data")]);
      sdk = {
        getContext: app.getContext as Sdk["getContext"],
        client: data.getClient(DATA_SOURCES_INFO as Parameters<typeof data.getClient>[0]) as unknown as SdkClient
      };
    }
    await withTimeout(sdk.getContext(), HOST_TIMEOUT_MS, "Connecting to the Power Apps host");
    return sdk;
  })().catch((e: Error) => {
    ready = undefined;
    throw Object.assign(new Error(e.message), {
      hint: "This page isn't running inside Power Apps. Open Gallery Portfolio from make.powerapps.com, or add ?source=sample for the demo data."
    });
  }));
  const client = {} as SdkClient;
  for (const m of ["retrieveMultipleRecordsAsync", "createRecordAsync", "updateRecordAsync", "deleteRecordAsync"] as const) {
    (client as unknown as Record<string, unknown>)[m] = async (...args: unknown[]) =>
      ((await ensureHost()).client[m] as (...a: unknown[]) => Promise<unknown>)(...args);
  }
  return {
    kind: "dataverse",
    adapter: createDataverseAdapter(client, { before: ensureHost }),
    badge: { label: "Live", title: "Reading and saving the muse_ tables in this environment's Dataverse" },
    async user() {
      const ctx = await (await ensureHost()).getContext();
      return ctx?.user?.fullName || ctx?.user?.userPrincipalName;
    },
    async users() {
      try {
        return await listSystemUsers(client);
      } catch {
        return []; // the systemusers data source may not be wired yet; pickers degrade to free text
      }
    }
  };
}

/** The sample simulates the environment's M365 directory: the gallery PMO team. */
export const SAMPLE_TEAM: User[] = [
  { id: "u-avery", name: "Avery Chen", title: "Curatorial" },
  { id: "u-priya", name: "Priya Raghavan", title: "Registrar" },
  { id: "u-marcus", name: "Marcus Webb", title: "Preparator" },
  { id: "u-elena", name: "Elena Ortiz", title: "Collection care" },
  { id: "u-jules", name: "Jules Moreau", title: "AV & media" },
  { id: "u-sana", name: "Sana Iqbal", title: "Finance" },
  { id: "u-tom", name: "Tom Nakamura", title: "Operations" }
];

const sampleUser = () => new URLSearchParams(location.search).get("user") ?? "Sana Iqbal";

const SAMPLE_KEY = "gallery-portfolio.sample.v4";

/** The seeded sample, with edits kept in this browser's storage (it may be unavailable: then edits last the session). */
export function createSampleAdapter(seed: Portfolio = normalizePortfolio(samplePortfolio as never), storage: Storage | undefined = safeStorage()): DataAdapter & { reset(): void } {
  let data: Portfolio = structuredClone(seed);
  try {
    const saved = storage?.getItem(SAMPLE_KEY);
    if (saved) data = normalizePortfolio(JSON.parse(saved));
  } catch { /* fall back to the seed */ }
  const save = () => { try { storage?.setItem(SAMPLE_KEY, JSON.stringify(data)); } catch { /* session only */ } };
  const list = (c: string) => {
    if (!COLLECTIONS.includes(c as never)) throw new Error("Unknown collection " + c);
    return (data as unknown as Record<string, Array<Record<string, unknown>>>)[c];
  };
  return {
    kind: "sample",
    label: "Sample data",
    async load() { return structuredClone(data); },
    async create(c, record) { list(c).push(structuredClone(record)); save(); return { id: String(record.id) }; },
    async update(c, id, patch) {
      const row = list(c).find((r) => r.id === id);
      if (!row) throw new Error(`No ${c} record ${id}`);
      for (const [k, v] of Object.entries(patch)) if (v === undefined || v === null) delete row[k]; else row[k] = v;
      save();
    },
    async remove(c, id) {
      const l = list(c);
      const i = l.findIndex((r) => r.id === id);
      if (i >= 0) l.splice(i, 1);
      save();
    },
    reset() { data = structuredClone(seed); try { storage?.removeItem(SAMPLE_KEY); } catch { /* ignore */ } }
  };
}

function safeStorage(): Storage | undefined {
  try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; }
}

function sampleSource(): Source {
  return {
    kind: "sample",
    adapter: createSampleAdapter(),
    badge: { label: "Sample data", title: "Not running inside Power Apps: edits are kept in this browser only" },
    user: async () => sampleUser(),
    users: async () => SAMPLE_TEAM
  };
}
