/* Choice value maps. Values (100000000+) are the contract from schema/model.json; labels may change. */

export const RECORD_STATUS = {
  100000000: { label: "Not started", color: "#616161", bg: "#F0F0F0", cls: "notstarted" },
  100000001: { label: "In progress", color: "#0F6CBD", bg: "#EBF3FC", cls: "inprogress" },
  100000002: { label: "At risk", color: "#B10E1C", bg: "#FDEBEC", cls: "atrisk" },
  100000003: { label: "Complete", color: "#0E700E", bg: "#E6F0E6", cls: "complete" },
  100000004: { label: "Upcoming", color: "#616161", bg: "#F0F0F0", cls: "upcoming" }
};

export const GATE_STATUS = {
  100000000: { label: "Upcoming", color: "#616161" },
  100000001: { label: "In review", color: "#0F6CBD" },
  100000002: { label: "Passed", color: "#0E700E" },
  100000003: { label: "Failed", color: "#B10E1C" }
};

export const GATE_DECISION = {
  100000000: "Approved",
  100000001: "Conditional go",
  100000002: "Hold",
  100000003: "Recycle"
};

export function recordStatus(v) {
  return v === undefined ? undefined : RECORD_STATUS[v];
}

export function gateStatus(v) {
  return v === undefined ? undefined : GATE_STATUS[v];
}

export function gateDecisionLabel(v) {
  return v === undefined ? undefined : GATE_DECISION[v];
}

/* Project workspace choices (RAID log, expenses). cls keys map to .gt-tag styles. */

export const RAID_TYPE = {
  100000000: { label: "Risk", plural: "Risks", cls: "risk" },
  100000001: { label: "Action", plural: "Actions", cls: "action" },
  100000002: { label: "Issue", plural: "Issues", cls: "issue" },
  100000003: { label: "Decision", plural: "Decisions", cls: "decision" }
};

export const RAID_STATUS = {
  100000000: { label: "Open", cls: "open" },
  100000001: { label: "In progress", cls: "prog" },
  100000002: { label: "Closed", cls: "closed" }
};

export const PRIORITY = {
  100000000: { label: "High", cls: "high", rank: 0 },
  100000001: { label: "Medium", cls: "medium", rank: 1 },
  100000002: { label: "Low", cls: "low", rank: 2 }
};

export const EXPENSE_STATUS = {
  100000000: { label: "Submitted", cls: "sub" },
  100000001: { label: "In review", cls: "pend" },
  100000002: { label: "Approved", cls: "appr" },
  100000003: { label: "Returned", cls: "ret" }
};

export const BUDGET_LINE = {
  100000000: "Fabrication",
  100000001: "AVIT",
  100000002: "Art handling & logistics",
  100000003: "Graphics",
  100000004: "Insurance",
  100000005: "Conservation",
  100000006: "Other",
  100000007: "Base building",
  100000008: "Media production",
  100000009: "General supplies",
  100000010: "Licensing and translation",
  100000011: "Engagement"
};

/** Approval steps 1-4 (muse_approvalstep); 0 = returned / not in the process. */
export const APPROVAL_STEPS = ["Request submitted", "Curator review", "Director approval", "Posted to budget"];
