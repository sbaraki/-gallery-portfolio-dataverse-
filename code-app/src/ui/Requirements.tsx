/** Shared RefLink / linkName / safeHref / myName helpers. (The gate panel's requirements list was removed:
 *  gates hold decisions; Scope items and their subtasks live in the project workspace.) */
import { Attach16Regular, Document16Regular, Open12Regular } from "@fluentui/react-icons";
import { useState } from "react";
import type { Ctx } from "./ctx.ts";
import { InlineText } from "./InlineEdit.tsx";

/** Who is signed in, by display name: workplan items are assigned by name. */
export const myName = (ctx: Ctx): string | undefined => ctx.me.name?.trim() || ctx.user?.trim() || undefined;

/** A reference link on a work item: shows the file's short name when set; quiet "Add link" when empty. */
export function RefLink({ url, what, canEdit, onSave }: {
  url?: string; what: string; canEdit: boolean; label?: boolean; onSave(url: string): void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <InlineText initial={url ?? ""} label={`Reference link for ${what}`} optional
        placeholder="https://…" saveLabel="Save link"
        onSave={(v) => { onSave(v); setEditing(false); }} onCancel={() => setEditing(false)} />
    );
  }
  if (!url) {
    return canEdit ? (
      <button type="button" className="gp-req-chip gp-ref-add is-quiet" onClick={() => setEditing(true)} aria-label={`Add SPO link to ${what}`}>
        <Attach16Regular />
        <span>Add SPO link</span>
      </button>
    ) : null;
  }
  const safe = safeHref(url);
  const text = linkName(url);
  return (
    <span className="gp-ref">
      <span className="gp-ref-link">
        {safe ? (
          <a href={safe} target="_blank" rel="noopener noreferrer" title={url}>
            <Document16Regular aria-hidden="true" /><span>{text}</span><Open12Regular aria-hidden="true" />
          </a>
        ) : (
          <span className="gp-muted" title={url}>
            <Document16Regular aria-hidden="true" /> {text}
          </span>
        )}
      </span>
      {canEdit && (
        <button type="button" className="gp-link-btn gp-ref-edit" onClick={() => setEditing(true)} aria-label={`Edit link on ${what}`}>
          Edit
        </button>
      )}
    </span>
  );
}

/** Only https links become clickable anchors. */
export function safeHref(url: string): string | undefined {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" ? u.href : undefined;
  } catch { return undefined; }
}

/** A link's readable short name: the file name at the end of the path, or the host when it is a root URL. */
export function linkName(url: string): string {
  try {
    const u = new URL(url.trim());
    const seg = u.pathname.split("/").filter((s) => s).pop();
    return seg ? decodeURIComponent(seg) : u.hostname;
  } catch { return url; }
}
