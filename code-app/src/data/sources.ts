/**
 * Where the data comes from:
 * - inside the Power Apps player (framed): live Dataverse through the Power Apps SDK, as the signed-in user;
 * - opened directly (vite dev / preview): the seeded sample (src/data/sample-portfolio.json) with edits kept in this browser.
 * Override with ?source=dataverse or ?source=sample.
 */
import { DATA_SOURCES_INFO, createDataverseAdapter, listSystemUsers, probeRole, withTimeout, type DataAdapter, type SdkClient } from "../dataverse.ts";
import { dataSourcesInfo as connectorSourcesInfo } from "../../.power/schemas/appschemas/dataSourcesInfo";
import type { Me, Role } from "../domain/access.ts";
import samplePortfolio from "./sample-portfolio.json";
import { COLLECTIONS, normalizePortfolio, type Portfolio, type User } from "../domain/types.ts";
import type { PresenceRecord } from "../domain/presence.ts";
import { SETTING } from "../domain/emailApproval.ts";
import { sampleMailbox } from "./sampleMail.ts";

export interface PresenceIdentity {
  userObjectId: string;
  displayName: string;
  email: string;
  sessionId?: string;
}

export interface Source {
  kind: "dataverse" | "sample";
  adapter: DataAdapter;
  badge: { label: string; title: string };
  /** The signed-in user's display name, when the host knows it. */
  user(): Promise<string | undefined>;
  /** The environment's user directory (M365): who can be assigned things. */
  users(): Promise<User[]>;
  /** Who is signed in and what Dataverse lets them do. Live: the security role decides (a failed check means
   *  the safer Member view); sample: ?role=member previews a member, ?user=<name> picks who. */
  access(): Promise<{ role: Role; me: Me }>;
  /** Identity for live presence heartbeats (Entra object ID, display name, email, session ID). */
  presenceIdentity?(): Promise<PresenceIdentity | null>;
  /** Decision emails go out as the signed-in user (live only). `dev` is true in the DEV environment, whose emails
   *  say [DEV] so test approvals stand apart in the mailbox. */
  mail?: Mailbox;
}

/** Sending mail (live: Outlook; sample: data/sampleMail.ts). */
export interface Mailbox {
  send(m: import("./mail.ts").OutgoingMail): Promise<void>;
  dev(): Promise<boolean>;
}

/** The DEV environment (power.config.json environmentId): the same build runs in DEV and PROD. */
const DEV_ENVIRONMENT_ID = "17188f6d-4198-eb4e-9baf-fcb9e49785f3";

const HOST_TIMEOUT_MS = 10_000;

export function pickSource(): Source {
  const forced = new URLSearchParams(location.search).get("source");
  let framed = true;
  try { framed = window.self !== window.top; } catch { framed = true; }
  const kind = forced === "sample" || forced === "dataverse" ? forced : framed ? "dataverse" : "sample";
  return kind === "dataverse" ? dataverseSource() : sampleSource();
}

function dataverseSource(): Source {
  type Sdk = {
    getContext: () => Promise<{
      app?: { environmentId?: string; dataverseOrgUrl?: string };
      host?: { sessionId?: string };
      user?: { fullName?: string; userPrincipalName?: string; systemUserId?: string; objectId?: string };
    }>;
    client: SdkClient;
  };
  let sdk: Sdk | undefined;
  let ready: Promise<Sdk> | undefined;
  const ensureHost = (): Promise<Sdk> => (ready ??= (async () => {
    if (!sdk) {
      const [app, data] = await Promise.all([import("@microsoft/power-apps/app"), import("@microsoft/power-apps/data")]);
      sdk = {
        getContext: app.getContext as Sdk["getContext"],
        // The SDK keeps the first data-source list it is given, so it must include the connectors too (Outlook).
        client: data.getClient({ ...connectorSourcesInfo, ...DATA_SOURCES_INFO } as Parameters<typeof data.getClient>[0]) as unknown as SdkClient
      };
    }
    await withTimeout(sdk.getContext(), HOST_TIMEOUT_MS, "Connecting to the Power Apps host");
    return sdk;
  })().catch((e: Error) => {
    ready = undefined;
    throw Object.assign(new Error(e.message), {
      hint: "This page isn't running inside Power Apps. Open Exhibitions Roadmap from make.powerapps.com, or add ?source=sample for the demo data."
    });
  }));
  const client = {} as SdkClient;
  for (const m of ["retrieveMultipleRecordsAsync", "createRecordAsync", "updateRecordAsync", "deleteRecordAsync", "uploadFileToRecord", "downloadFileFromRecord"] as const) {
    (client as unknown as Record<string, unknown>)[m] = async (...args: unknown[]) =>
      ((await ensureHost()).client[m] as (...a: unknown[]) => Promise<unknown>)(...args);
  }
  return {
    kind: "dataverse",
    adapter: createDataverseAdapter(client, { before: ensureHost }),
    badge: { label: "Live", title: "Connected to GoA Dataverse" },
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
    },
    mail: {
      async send(m) {
        await ensureHost();
        const { sendMail } = await import("./mail.ts");
        await sendMail(m);
      },
      async dev() {
        const app = (await (await ensureHost()).getContext())?.app ?? {};
        return app.environmentId?.toLowerCase() === DEV_ENVIRONMENT_ID || /-dev\./i.test(app.dataverseOrgUrl ?? "");
      }
    },
    async access() {
      const u = (await (await ensureHost()).getContext())?.user ?? {};
      const role: Role = await probeRole(client).catch((e: Error) => {
        console.warn("[exhibitions-roadmap] couldn't check your role, showing the member view: " + e.message);
        return "member" as const;
      });
      let id = u.systemUserId ? u.systemUserId.toLowerCase() : undefined;
      if (!id && u.objectId) {
        // Older hosts don't say which Dataverse user this is: find them in the directory by their Entra id.
        const oid = u.objectId.toLowerCase();
        id = (await listSystemUsers(client).catch(() => [] as User[])).find((x) => x.objectId === oid)?.id;
      }
      return { role, me: { id, name: u.fullName || u.userPrincipalName } };
    },
    async presenceIdentity() {
      const ctx = await (await ensureHost()).getContext();
      const u = ctx?.user;
      if (!u?.objectId) return null;
      return {
        userObjectId: u.objectId,
        displayName: u.fullName || u.userPrincipalName || "Active user",
        email: u.userPrincipalName || "",
        sessionId: ctx?.host?.sessionId
      };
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
  { id: "u-tom", name: "Tom Nakamura", title: "Operations" },
  // The sample's EO: the emailed approval route sends to them (Settings → Spending approvals).
  { id: "u-rowan", name: "Rowan Ellis", title: "Executive Director" }
].map((u) => ({ ...u, email: u.name.toLowerCase().replace(/\s+/g, ".") + "@example.org" }));

/** The sample starts with the EO set, so the approval route drafts to them first, and with the app's address, so
 *  the assignment email's button is there to click (it points at the dev server). */
const SAMPLE_SETTINGS = [
  { id: "set-eo", name: SETTING.eoEmail, value: "rowan.ellis@example.org" },
  { id: "set-pm", name: SETTING.pmEmail, value: "sana.iqbal@example.org" },
  { id: "set-app", name: SETTING.appUrl, value: "http://127.0.0.1:3000/" }
];

const sampleUser = () => new URLSearchParams(location.search).get("user") ?? "Sana Iqbal";

const SAMPLE_KEY = "exhibitions-roadmap.sample.v9"; // v9: museum team roles & sub-phases

/** The seeded sample, with edits kept in this browser's storage (it may be unavailable: then edits last the session). */
export function createSampleAdapter(seed: Portfolio = normalizePortfolio({ ...(samplePortfolio as unknown as Partial<Portfolio>), settings: SAMPLE_SETTINGS }), storage: Storage | undefined = safeStorage()): DataAdapter & { reset(): void } {
  let data: Portfolio = structuredClone(seed);
  /** Files (approval records) last the browser session: they're for trying the route, not keeping. */
  const files = new Map<string, Uint8Array>();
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
    async create(c, record) {
      const row = structuredClone(record);
      // Dataverse stamps a request's created-on day (submittedOn); the sample does the same.
      if (c === "expenses" && !row.submittedOn) row.submittedOn = new Date().toISOString().slice(0, 10);
      list(c).push(row); save(); return { id: String(record.id) };
    },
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
    hasField: () => true,
    async saveFile(c, id, column, _name, bytes) { files.set(`${c}/${id}/${column}`, bytes); },
    async readFile(c, id, column) { return files.get(`${c}/${id}/${column}`); },
    async heartbeatPresence() { return "sample-presence-self"; },
    async listActivePresence() {
      const mode = typeof location !== "undefined" ? new URLSearchParams(location.search).get("presence") : null;
      if (mode === "solo") return [];
      const selfName = typeof location !== "undefined" ? sampleUser().toLowerCase() : "sana iqbal";
      const now = Date.now();
      const others = SAMPLE_TEAM.filter((u) => u.name.toLowerCase() !== selfName);
      const extra: User[] = [
        { id: "u-nina", name: "Nina Lindqvist", title: "Lighting", email: "nina.lindqvist@example.org" },
        { id: "u-omar", name: "Omar Farooq", title: "Security", email: "omar.farooq@example.org" }
      ];
      const pool = mode === "many" ? [...others, ...extra].slice(0, 8) : others.slice(0, 3);
      return pool.map((u, idx): PresenceRecord => ({
        id: `sample-presence-${u.id}`,
        userObjectId: u.id,
        displayName: u.name,
        email: u.email ?? "",
        lastSeen: new Date(now - idx * 10_000).toISOString()
      }));
    },
    async clearPresence() {},
    reset() { data = structuredClone(seed); files.clear(); try { storage?.removeItem(SAMPLE_KEY); } catch { /* ignore */ } }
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
    users: async () => SAMPLE_TEAM,
    mail: sampleMailbox(),
    access: async () => {
      const name = sampleUser();
      const role: Role = new URLSearchParams(location.search).get("role") === "member" ? "member" : "admin";
      return { role, me: { id: SAMPLE_TEAM.find((u) => u.name.toLowerCase() === name.toLowerCase())?.id, name } };
    },
    presenceIdentity: async () => {
      const name = sampleUser();
      const u = SAMPLE_TEAM.find((x) => x.name.toLowerCase() === name.toLowerCase());
      return {
        userObjectId: u?.id ?? "sample-self",
        displayName: u?.name ?? name,
        email: u?.email ?? "sample@example.org",
        sessionId: "sample-session"
      };
    }
  };
}
