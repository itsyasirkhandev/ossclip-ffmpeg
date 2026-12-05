import { flowMetrics } from "../fit";

export function flowLayout(
  nodes: readonly string[],
  widthPx = DEFAULT_FLOW_WIDTH_PX,
  heightPx?: number,
): { mode: "row" | "stack"; fontSize: number } {
  return flowMetrics(nodes, widthPx, heightPx);
}

/** Fallback when the stage isn't supplying a budget (tests, direct use). */
const DEFAULT_FLOW_WIDTH_PX = 864;
