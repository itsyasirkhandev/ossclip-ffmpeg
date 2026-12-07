import { readFile } from "node:fs/promises";
import { z } from "zod/v4";
import {
  mergeRedactions,
  RedactionSchema,
  type Redaction,
} from "./redactions-schema";
import {
  mergeScreenFocus,
  ScreenFocusCueSchema,
  type ScreenFocusCue,
} from "./screen-focus";

export const ScreenPlanSchema = z.object({
  focus: z.array(ScreenFocusCueSchema).default([]),
  redactions: z.array(RedactionSchema).default([]),
});
export type ScreenPlan = z.infer<typeof ScreenPlanSchema>;

export interface MergedScreenPlan {
  focus: ScreenFocusCue[];
  redactions: Redaction[];
}

function formatZodIssues(issues: readonly z.core.$ZodIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "<root>";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}

export async function loadScreenPlan(filePath: string): Promise<ScreenPlan> {
  let rawText: string;
  try {
    rawText = await readFile(filePath, "utf8");
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to read screen plan at "${filePath}": ${detail}`, {
      cause: err,
    });
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawText);
  } catch (err: unknown) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid JSON in screen plan "${filePath}": ${detail}`, {
      cause: err,
    });
  }

  const parsed = ScreenPlanSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new Error(
      `Invalid screen plan in "${filePath}": ${formatZodIssues(parsed.error.issues)}`,
    );
  }
  return parsed.data;
}

export function mergeScreenPlanWithExisting(
  plan: ScreenPlan,
  existingFocus: readonly ScreenFocusCue[],
  existingRedactions: readonly Redaction[],
): MergedScreenPlan {
  const planFocus: ScreenFocusCue[] = plan.focus.map((cue) =>
    cue.source === undefined ? { ...cue, source: "manual" } : cue,
  );
  const planRedactions: Redaction[] = plan.redactions.map((box) =>
    box.source === undefined ? { ...box, source: "manual" } : box,
  );

  const focus = mergeScreenFocus(existingFocus, planFocus).sort(
    (a, b) =>
      a.srcStart - b.srcStart || a.srcEnd - b.srcEnd || a.id.localeCompare(b.id),
  );
  const redactions = mergeRedactions(existingRedactions, planRedactions).sort(
    (a, b) =>
      a.srcStart - b.srcStart || a.srcEnd - b.srcEnd || a.id.localeCompare(b.id),
  );

  return { focus, redactions };
}
