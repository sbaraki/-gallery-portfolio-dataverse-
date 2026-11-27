/* Types for the plain-JS Dataverse adapter (src/dataverse.js), shared with its Node tests. */
import type { Collection, Portfolio, User } from "./domain/types.ts";

export interface SdkClient {
  retrieveMultipleRecordsAsync(table: string, opts: unknown): Promise<unknown>;
  createRecordAsync(table: string, body: unknown): Promise<unknown>;
  updateRecordAsync(table: string, id: string, body: unknown): Promise<unknown>;
  deleteRecordAsync(table: string, id: string): Promise<unknown>;
  /** File columns (the approval record PDF). */
  uploadFileToRecord?(table: string, id: string, column: string, fileName: string, data: Uint8Array): Promise<unknown>;
  downloadFileFromRecord?(table: string, id: string, column: string): Promise<unknown>;
}

/** modifiedon stamps per collection and row id. */
export type Versions = Partial<Record<Collection, Record<string, string>>>;

export interface DataAdapter {
  kind: string;
  label: string;
  load(): Promise<Portfolio & { dropped?: number; versions?: Versions; missing?: Partial<Record<Collection, Set<string>>>; skippedTables?: Collection[] }>;
  create(collection: string, record: Record<string, unknown>): Promise<{ id: string } | null>;
  update(collection: string, id: string, patch: Record<string, unknown>): Promise<void>;
  remove(collection: string, id: string): Promise<void>;
  /** Current change stamps for some rows (live only); a row missing from the answer was deleted. */
  versions?(collection: Collection, ids: string[]): Promise<Record<string, string>>;
  /** A file column on one row (live only): save replaces it, read gives undefined when it is empty. */
  saveFile?(collection: Collection, id: string, column: string, fileName: string, data: Uint8Array): Promise<void>;
  readFile?(collection: Collection, id: string, column: string): Promise<Uint8Array | undefined>;
  /** Whether this environment has a field's column (false for an optional column the schema doesn't have yet). */
  hasField?(collection: Collection, field: string): boolean;
}

export const DATA_SOURCES_INFO: Record<string, unknown>;

type Opts = { timeoutMs?: number; sleep?: (ms: number) => Promise<void> };
/** One spec per collection: logical name, entity set, order, fields [column, kind] and lookups [nav, parent, orphan rule]. */
export interface TableSpec {
  entity: string; set: string; order: string[]; unnamed: string;
  fields: Record<string, [string, "text" | "int" | "num" | "date"]>;
  lookups?: Record<string, [string, Collection | null, "drop" | "clear" | "keep"]>;
}
export const TABLES: Record<Collection, TableSpec>;
export const QUERIES: Record<Collection, { table: string; select: string[]; orderBy: string[] }>;
export const OPTIONAL_TABLES: Set<Collection>;
export type Loaded = Portfolio & { dropped: number; versions: Versions; missing?: Partial<Record<Collection, Set<string>>>; skippedTables?: Collection[] };
export function toPortfolio(raw: Partial<Record<Collection, Record<string, unknown>[]>>): Loaded;
export function loadPortfolio(client: Pick<SdkClient, "retrieveMultipleRecordsAsync">, opts?: Opts): Promise<Loaded>;
export function readVersions(client: Pick<SdkClient, "retrieveMultipleRecordsAsync">, collection: Collection, ids: string[], opts?: Opts): Promise<Record<string, string>>;

/** How one app collection maps to its Dataverse table: columns, primary key, and FK lookups
 *  (app field -> [navigation property, parent entity set]). Derived from TABLES in dataverse.js. */
export interface WriteMapEntry {
  table: string;
  pk: string;
  fields: Record<string, string>;
  lookups?: Record<string, [string, string]>;
}
export const WRITE_MAP: Record<string, WriteMapEntry>;
/** The collection only admins can read: whether it can be read decides the role. */
export const ADMIN_PROBE: Collection;
/** App record/patch -> Dataverse body (columns and @odata.bind lookups). */
export function toDataverse(collection: string, patch: Record<string, unknown>): Record<string, unknown>;
export function createDataverseAdapter(client: SdkClient, opts?: { timeoutMs?: number; before?: () => Promise<unknown>; sleep?: (ms: number) => Promise<void> }): DataAdapter;
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T>;
export function describeError(err: unknown): string;
export function isAccessDenied(err: unknown): boolean;
/** A file name Dataverse (and a browser download) will take: plain printable ASCII. */
export function storedFileName(name: string): string;

/** The environment's user directory (M365): who can be assigned things. */
export function listSystemUsers(client: Pick<SdkClient, "retrieveMultipleRecordsAsync">, opts?: Opts): Promise<User[]>;
/** "admin" when Dataverse lets this user read the admin-only table, "member" when it refuses; throws otherwise. */
export function probeRole(client: Pick<SdkClient, "retrieveMultipleRecordsAsync">, opts?: Opts): Promise<"admin" | "member">;
