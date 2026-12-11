/** M365 user photo fetcher backed by the Office 365 Users connector (`shared_office365users`).
 *  Loaded lazily on first photo lookup so the connector client stays out of the initial bundle. */
import { Office365UsersService } from "../generated/services/Office365UsersService";

/** Fetches a user's M365 profile photo as a data URI, or `undefined` when none is set. */
export async function fetchOffice365Photo(idOrEmail: string): Promise<string | undefined> {
  const res = await Office365UsersService.UserPhoto_V2(idOrEmail);
  if (!res.success || !res.data) return undefined;
  return res.data.startsWith("data:") ? res.data : `data:image/jpeg;base64,${res.data}`;
}
