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
