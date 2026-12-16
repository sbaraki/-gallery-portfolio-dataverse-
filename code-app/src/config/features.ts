/**
 * Client-side feature flags for v1 rollout.
 * Non-v1 capabilities are parked here rather than deleting Dataverse schema, flows, or domain modules.
 */
export interface FeatureFlags {
  /** Spending requests, expense logging, and EO spending approval workflow. */
  spending: boolean;
  /** Outbound Outlook emails (assignment notifications and spending decision/EO emails). */
  emailAutomation: boolean;
}

export const FEATURES: FeatureFlags = {
  spending: false,
  emailAutomation: false
};
