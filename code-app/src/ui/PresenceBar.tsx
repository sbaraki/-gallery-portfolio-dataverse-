import { useEffect, useState } from "react";
import {
  Avatar,
  AvatarGroup,
  AvatarGroupItem,
  AvatarGroupPopover,
  Popover,
  PopoverSurface,
  PopoverTrigger,
  Tooltip,
} from "@fluentui/react-components";
import { formatPresenceRecency, partitionPresence, type ActiveUser } from "../domain/presence.ts";

interface PresenceBarProps {
  users: ActiveUser[];
  nowMs: number;
}

function useCompactPresence(): boolean {
  const [compact, setCompact] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 640px)").matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia("(max-width: 640px)");
    const onChange = (e: MediaQueryListEvent) => setCompact(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  return compact;
}

export function PresenceBar({ users, nowMs }: PresenceBarProps) {
  const compact = useCompactPresence();
  const [listOpen, setListOpen] = useState(false);

  if (users.length === 0) return null;

  const maxVisible = compact ? 2 : 4;
  const { visible, overflow } = partitionPresence(users, maxVisible);
  const label = `Active now: ${users.length} ${users.length === 1 ? "colleague" : "colleagues"}`;

  return (
    <div className="gp-presence" role="region" aria-label={label}>
      <Popover open={listOpen} onOpenChange={(_, data) => setListOpen(data.open)} positioning="below-end">
        <PopoverTrigger disableButtonEnhancement>
          <span className="gp-presence-cluster">
            <AvatarGroup layout="stack" size={24} className="gp-presence-group">
              {visible.map((u) => {
                const recency = formatPresenceRecency(u.lastSeen, nowMs);
                const toneClass = `gp-presence-avatar gp-presence-tone-${u.toneIndex + 1}`;
                return (
                  <Tooltip key={u.userObjectId} content={`${u.displayName} · ${recency}`} relationship="label">
                    <AvatarGroupItem
                      name={u.displayName}
                      initials={u.initials}
                      className={toneClass}
                      aria-label={`${u.displayName}, ${recency}`}
                      badge={{ status: "available" }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setListOpen((prev) => !prev);
                      }}
                    />
                  </Tooltip>
                );
              })}
              {overflow.length > 0 && (
                <AvatarGroupPopover
                  indicator="count"
                  triggerButton={{ "aria-label": `${overflow.length} more active colleagues` }}
                >
                  {overflow.map((u) => {
                    const recency = formatPresenceRecency(u.lastSeen, nowMs);
                    return (
                      <div key={u.userObjectId} className="gp-presence-row">
                        <Avatar
                          name={u.displayName}
                          initials={u.initials}
                          size={24}
                          className={`gp-presence-avatar gp-presence-tone-${u.toneIndex + 1}`}
                          badge={{ status: "available" }}
                        />
                        <div className="gp-presence-meta">
                          <span className="gp-presence-name">{u.displayName}</span>
                          <span className="gp-presence-recency">{recency}</span>
                        </div>
                      </div>
                    );
                  })}
                </AvatarGroupPopover>
              )}
            </AvatarGroup>
          </span>
        </PopoverTrigger>
        <PopoverSurface className="gp-presence-popover" aria-label={label}>
          <div className="gp-presence-popover-head">{label}</div>
          <div className="gp-presence-list">
            {users.map((u) => {
              const recency = formatPresenceRecency(u.lastSeen, nowMs);
              return (
                <div key={u.userObjectId} className="gp-presence-row">
                  <Avatar
                    name={u.displayName}
                    initials={u.initials}
                    size={24}
                    className={`gp-presence-avatar gp-presence-tone-${u.toneIndex + 1}`}
                    badge={{ status: "available" }}
                  />
                  <div className="gp-presence-meta">
                    <span className="gp-presence-name">{u.displayName}</span>
                    <span className="gp-presence-recency">{recency}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </PopoverSurface>
      </Popover>
    </div>
  );
}
