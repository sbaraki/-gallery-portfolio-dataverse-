/** Bytes to the user: shown in a tab opened beforehand, or handed over as a download. */
import { storedFileName } from "../dataverse.ts";

/** Show a file in a browser tab opened beforehand (`win`, opened during the click so it isn't blocked as a pop-up).
 *  Opening it in the browser avoids Windows' "could harm your computer" preview block on downloaded files; when no
 *  tab could be opened it falls back to a download. */
export function showBytes(win: Window | null, bytes: Uint8Array, fileName: string, type = "application/pdf"): void {
  if (!win || win.closed) return downloadBytes(bytes, fileName, type);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  win.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

/** Hand a file to the browser as a download. The name is the one the store keeps, so what leaves the app and what
 *  it holds can't disagree. */
export function downloadBytes(bytes: Uint8Array, fileName: string, type = "application/pdf"): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = storedFileName(fileName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
