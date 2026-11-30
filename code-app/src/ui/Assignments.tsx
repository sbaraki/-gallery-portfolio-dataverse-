/** Portfolio assignments hook: computes everyone's assignments across projects for PortfolioScreen.
 *  Rules: domain/assignments.ts. */
import { useMemo } from "react";
import { assignments, type Assignment } from "../domain/assignments.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Portfolio } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";

/** Every assignment in the (filtered or unfiltered) portfolio. */
export function useAssignments(ctx: Ctx, data: Portfolio): Assignment[] {
  return useMemo(() => {
    const ix = indexPortfolio(data);
    return assignments(data, data.projects.map((p) => planProject(p, ix, ctx.today)), ctx.today);
  }, [data, ctx.today]);
}
