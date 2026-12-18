/** Choice values from schema/model.json. The integers are the contract; labels may change. */

export const RecordStatus = { NotStarted: 100000000, InProgress: 100000001, AtRisk: 100000002, Complete: 100000003, Unconfirmed: 100000004 } as const;
export const GateStatus = { Upcoming: 100000000, InReview: 100000001, Passed: 100000002, Failed: 100000003 } as const;
export const GateDecisionValue = { Approved: 100000000, Conditional: 100000001, Hold: 100000002, Recycle: 100000003 } as const;
/** A gate requirement's status (muse_criterionstatus). Submitted is legacy (the old submit step) and reads as Open. */
export const CriterionStatus = { Pending: 100000000, Met: 100000001, NotMet: 100000002, Waived: 100000003, Submitted: 100000004 } as const;
/** One acceptance criterion's check, set by the reviewer (muse_checkstatus). */
export const CheckStatus = { Open: 100000000, Met: 100000001, NotMet: 100000002, NotApplicable: 100000003 } as const;
export const RaidStatus = { Open: 100000000, InProgress: 100000001, Closed: 100000002 } as const;
export const RaidType = { Risk: 100000000, Action: 100000001, Issue: 100000002, Decision: 100000003 } as const;
export const Priority = { High: 100000000, Medium: 100000001, Low: 100000002 } as const;
export const ExpenseStatus = { Submitted: 100000000, InReview: 100000001, Approved: 100000002, Returned: 100000003 } as const;
/** What a project is. Almost every project in the programme is an exhibition. */
/** What a key date marks on the roadmap. */
export const KeyDateType = { Closure: 100000000, Holiday: 100000001, SpecialEvent: 100000002, Other: 100000003 } as const;
/** Traveller was "Exhibition" (same value): a show with a public run. Only a permanent project has no closing. */
export const ProjectType = { Traveller: 100000000, Permanent: 100000001, Capital: 100000002, Other: 100000003 } as const;
/** The order project types are offered in. */
export const PROJECT_TYPE_ORDER: number[] = [ProjectType.Traveller, ProjectType.Capital, ProjectType.Permanent, ProjectType.Other];
/** The museum's canonical phases, in order. The public run is not a phase: it is the project's opening→closing.
 *  A permanent project has no run — its single opening milestone is the last gate + the opening date. */
export const PhaseType = {
  IdeaDevelopment: 100000000, ContentDevelopment: 100000001, DesignDevelopment: 100000002,
  Implementation: 100000003, Deinstall: 100000004
} as const;
/** The canonical phase plan, in order. */
export const PHASE_ORDER: number[] = [
  PhaseType.IdeaDevelopment, PhaseType.ContentDevelopment, PhaseType.DesignDevelopment, PhaseType.Implementation, PhaseType.Deinstall
];

/** The two user-facing key-date categories. Closure (100000000) and Other (100000003) are retired, not renumbered:
 *  Closure reads as Non-working day (100000001) and Other reads as Special event (100000002). */
export const KEY_DATE_TYPE_LABEL: Record<number, string> = {
  [KeyDateType.Holiday]: "Non-working day", [KeyDateType.SpecialEvent]: "Special event"
};
export const keyDateKind = (type: number | undefined): number | undefined => {
  if (type === undefined) return undefined;
  if (type === KeyDateType.Closure || type === KeyDateType.Holiday) return KeyDateType.Holiday;
  return KeyDateType.SpecialEvent;
};
export const isNonWorkingKeyDate = (k: { type?: number }): boolean => keyDateKind(k.type) === KeyDateType.Holiday;
export const RECORD_STATUS_LABEL: Record<number, string> = {
  [RecordStatus.NotStarted]: "Not started", [RecordStatus.InProgress]: "In progress", [RecordStatus.AtRisk]: "At risk",
  [RecordStatus.Complete]: "Complete", [RecordStatus.Unconfirmed]: "Unconfirmed"
};
export const GATE_STATUS_LABEL: Record<number, string> = {
  [GateStatus.Upcoming]: "Upcoming", [GateStatus.InReview]: "In review", [GateStatus.Passed]: "Passed", [GateStatus.Failed]: "Failed"
};
/** What the committee can decide (the choices in the decision dialog). */
export const DECISION_LABEL: Record<number, string> = {
  [GateDecisionValue.Approved]: "Pass", [GateDecisionValue.Conditional]: "Pass with conditions",
  [GateDecisionValue.Hold]: "Hold", [GateDecisionValue.Recycle]: "Send back"
};
/** A recorded decision, as the history reads it. */
export const DECIDED_LABEL: Record<number, string> = {
  [GateDecisionValue.Approved]: "Passed", [GateDecisionValue.Conditional]: "Passed with conditions",
  [GateDecisionValue.Hold]: "On hold", [GateDecisionValue.Recycle]: "Sent back"
};
export const CRITERION_LABEL: Record<number, string> = {
  [CriterionStatus.Pending]: "Open", [CriterionStatus.Submitted]: "Open", [CriterionStatus.Met]: "Complete", [CriterionStatus.NotMet]: "Incomplete",
  [CriterionStatus.Waived]: "Waived"
};
export const CHECK_LABEL: Record<number, string> = {
  [CheckStatus.Open]: "Open", [CheckStatus.Met]: "Complete", [CheckStatus.NotMet]: "Incomplete", [CheckStatus.NotApplicable]: "N/A"
};

/** Work is under way or done: what a locked phase may not be. */
export const isStartedStatus = (s: number | undefined): boolean =>
  s === RecordStatus.InProgress || s === RecordStatus.AtRisk || s === RecordStatus.Complete;

export const RAID_TYPE_LABEL: Record<number, string> = {
  [RaidType.Risk]: "Risk", [RaidType.Action]: "Action", [RaidType.Issue]: "Issue", [RaidType.Decision]: "Decision"
};
/** Active Log types offered for new items (Actions live as Subtasks under Scope deliverables; legacy Action rows stay readable). */
export const RAID_TYPE_ORDER: number[] = [RaidType.Risk, RaidType.Issue, RaidType.Decision];
export const RAID_STATUS_LABEL: Record<number, string> = {
  [RaidStatus.Open]: "Open", [RaidStatus.InProgress]: "In progress", [RaidStatus.Closed]: "Closed"
};
export const PRIORITY_LABEL: Record<number, string> = { [Priority.High]: "High", [Priority.Medium]: "Medium", [Priority.Low]: "Low" };
export const PROJECT_TYPE_LABEL: Record<number, string> = {
  [ProjectType.Traveller]: "Traveller", [ProjectType.Permanent]: "Permanent", [ProjectType.Capital]: "Capital", [ProjectType.Other]: "Other"
};
export const PHASE_TYPE_LABEL: Record<number, string> = {
  [PhaseType.IdeaDevelopment]: "Idea development", [PhaseType.ContentDevelopment]: "Content development",
  [PhaseType.DesignDevelopment]: "Design development", [PhaseType.Implementation]: "Implementation",
  [PhaseType.Deinstall]: "Deinstall"
};
/** Cost categories (muse_budgetline), named as on the approval template. */
export const BUDGET_LINE_LABEL: Record<number, string> = {
  100000000: "Fabrication", 100000001: "AVIT", 100000002: "Loans & shipping",
  100000003: "Graphics", 100000004: "Insurance", 100000005: "Objects & conservation", 100000006: "Other",
  100000007: "Base building", 100000008: "Media production", 100000009: "General supplies",
  100000010: "Licensing, Editing, and Translation", 100000011: "Engagement"
};
/** The categories a new deliverable or spending request can pick, in display order.
 *  Insurance (100000004) stays retired: old rows keep it and still show its label, new records can't choose it. */
export const BUDGET_LINE_ORDER: number[] = [
  100000007, 100000001, 100000008, 100000000, 100000003, 100000005, 100000002, 100000010, 100000011, 100000009, 100000006
];
/** How a request will be paid. */
export const PaymentMethod = { PO: 100000000, PCard: 100000001 } as const;
export const PAYMENT_METHOD_LABEL: Record<number, string> = { [PaymentMethod.PO]: "PO", [PaymentMethod.PCard]: "P-Card" };
/** Where an approval's paper trail has got to: the PDF saved on the request, then the email sent. */
export const ApprovalRecordStatus = { Pending: 100000000, Saved: 100000001, Emailed: 100000002, Failed: 100000003 } as const;
/** Exhibition role on a project team (ram2_role on muse_projectmember). */
export const ProjectRole = {
  ProjectCoordinator: 877640000,
  LeadCurator: 877640001,
  SubjectMatterExpert: 877640002,
  Conservator: 877640003,
  LeadTechnician: 877640004,
  MediaProducer: 877640005,
  InterpretivePlanner: 877640006,
  LeadTechnologist: 877640007,
  VisitorResearcher: 877640008,
  Technician: 877640009,
  Educator: 877640010,
  ExhibitDesigner: 877640011,
  GraphicDesigner: 877640012,
  GraphicTechnician: 877640013,
  Sponsor: 877640014
} as const;
export const PROJECT_ROLE_LABEL: Record<number, string> = {
  [ProjectRole.ProjectCoordinator]: "Project Coordinator",
  [ProjectRole.LeadCurator]: "Lead Curator",
  [ProjectRole.SubjectMatterExpert]: "Subject Matter Expert",
  [ProjectRole.Conservator]: "Conservator",
  [ProjectRole.LeadTechnician]: "Lead Technician",
  [ProjectRole.MediaProducer]: "Media Producer",
  [ProjectRole.InterpretivePlanner]: "Interpretive Planner",
  [ProjectRole.LeadTechnologist]: "Lead Technologist",
  [ProjectRole.VisitorResearcher]: "Visitor Researcher",
  [ProjectRole.Technician]: "Technician",
  [ProjectRole.Educator]: "Educator",
  [ProjectRole.ExhibitDesigner]: "Exhibit Designer",
  [ProjectRole.GraphicDesigner]: "Graphic Designer",
  [ProjectRole.GraphicTechnician]: "Graphic Technician",
  [ProjectRole.Sponsor]: "Sponsor"
};
export const PROJECT_ROLE_ORDER: readonly number[] = [
  ProjectRole.ProjectCoordinator,
  ProjectRole.LeadCurator,
  ProjectRole.SubjectMatterExpert,
  ProjectRole.Conservator,
  ProjectRole.LeadTechnician,
  ProjectRole.MediaProducer,
  ProjectRole.InterpretivePlanner,
  ProjectRole.LeadTechnologist,
  ProjectRole.VisitorResearcher,
  ProjectRole.Technician,
  ProjectRole.Educator,
  ProjectRole.ExhibitDesigner,
  ProjectRole.GraphicDesigner,
  ProjectRole.GraphicTechnician,
  ProjectRole.Sponsor
];
export function roleValueOf(label: string): number | undefined {
  const norm = label.trim().toLowerCase();
  for (const [val, text] of Object.entries(PROJECT_ROLE_LABEL)) {
    if (text.toLowerCase() === norm) return Number(val);
  }
  return undefined;
}
/** What kind of work item a comment belongs to (muse_commenttarget). */
export const CommentTarget = {
  Gate: 100000000,
  Requirement: 100000001,
  Milestone: 100000002,
  Raid: 100000003,
  SpendingRequest: 100000004
} as const;
export const COMMENT_TARGET_LABEL: Record<number, string> = {
  [CommentTarget.Gate]: "Gate",
  [CommentTarget.Requirement]: "Scope item",
  [CommentTarget.Milestone]: "Milestone",
  [CommentTarget.Raid]: "Log item",
  [CommentTarget.SpendingRequest]: "Spending request"
};
/** How a component will be produced (muse_buildroute). */
export const BuildRoute = {
  InHouse: 100000000,
  Vendor: 100000001,
  Hybrid: 100000002,
  TBD: 100000003
} as const;
export const BUILD_ROUTE_LABEL: Record<number, string> = {
  [BuildRoute.InHouse]: "In-House",
  [BuildRoute.Vendor]: "Vendor",
  [BuildRoute.Hybrid]: "Hybrid",
  [BuildRoute.TBD]: "TBD"
};
export const BUILD_ROUTE_ORDER: number[] = [BuildRoute.Vendor, BuildRoute.Hybrid, BuildRoute.InHouse, BuildRoute.TBD];
/** Where a Scope deliverable stands (muse_deliverablestatus). */
export const DeliverableStatus = {
  Open: 100000000,
  InProgress: 100000001,
  ReadyForProduction: 100000002,
  Complete: 100000003,
  NeedsTechnicalReview: 877640001
} as const;
export const DELIVERABLE_STATUS_LABEL: Record<number, string> = {
  [DeliverableStatus.Open]: "Open",
  [DeliverableStatus.InProgress]: "In Progress",
  [DeliverableStatus.NeedsTechnicalReview]: "Ready for Review",
  [DeliverableStatus.ReadyForProduction]: "Ready for Production",
  [DeliverableStatus.Complete]: "Complete"
};
export const DELIVERABLE_STATUS_ORDER: number[] = [
  DeliverableStatus.Open,
  DeliverableStatus.InProgress,
  DeliverableStatus.NeedsTechnicalReview,
  DeliverableStatus.ReadyForProduction,
  DeliverableStatus.Complete
];
/** Effective deliverable status: reads deliverableStatus when set, else derives from legacy CriterionStatus. */
export function deliverableStatusOf(c: { deliverableStatus?: number; status?: number }): number {
  if (c.deliverableStatus !== undefined && c.deliverableStatus in DELIVERABLE_STATUS_LABEL) {
    return c.deliverableStatus;
  }
  if (c.status === CriterionStatus.Met || c.status === CriterionStatus.Waived) {
    return DeliverableStatus.Complete;
  }
  return DeliverableStatus.Open;
}
export const isDeliverableComplete = (c: { deliverableStatus?: number; status?: number }): boolean =>
  deliverableStatusOf(c) === DeliverableStatus.Complete;
