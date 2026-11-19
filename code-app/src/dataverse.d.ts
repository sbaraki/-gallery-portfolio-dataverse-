/* Types for the plain-JS Dataverse adapter (src/dataverse.js), shared with its Node tests. */
import type { Portfolio, User } from "./domain/types.ts";

export interface SdkClient {
  retrieveMultipleRecordsAsync(table: string, opts: unknown): Promise<unknown>;
  createRecordAsync(table: string, body: unknown): Promise<unknown>;
  updateRecordAsync(table: string, id: string, body: unknown): Promise<unknown>;
  deleteRecordAsync(table: string, id: string): Promise<unknown>;
}

export interface DataAdapter {
  kind: string;
  label: string;
  load(): Promise<Portfolio & { dropped?: number }>;
  create(collection: string, record: Record<string, unknown>): Promise<{ id: string } | null>;
  update(collection: string, id: string, patch: Record<string, unknown>): Promise<void>;
  remove(collection: string, id: string): Promise<void>;
}

export const DATA_SOURCES_INFO: Record<string, unknown>;

/** How one app collection maps to its Dataverse table: columns, primary key, and FK lookups
 *  (app field -> [navigation property, parent table]). Mirror of WRITE_MAP in dataverse.js. */
export interface WriteMapEntry {
  table: string;
  pk: string;
  fields: Record<string, string>;
  lookups?: Record<string, [string, string]>;
}
export const WRITE_MAP: Record<string, WriteMapEntry>;
/** App record/patch -> Dataverse body (columns and @odata.bind lookups). */
export function toDataverse(collection: string, patch: Record<string, unknown>): Record<string, unknown>;
export function createDataverseAdapter(client: SdkClient, opts?: { timeoutMs?: number; before?: () => Promise<unknown> }): DataAdapter;
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T>;
export function describeError(err: unknown): string;

/** The environment's user directory (M365): who can be assigned things. */
export function listSystemUsers(client: SdkClient, opts?: { timeoutMs?: number }): Promise<User[]>;
