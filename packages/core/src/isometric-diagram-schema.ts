import { z } from "zod/v4";

export const ISOMETRIC_NODE_KINDS = [
  "server",
  "laptop",
  "docker",
  "browser",
  "mail",
  "database",
  "token",
  "orchestrator",
  "speaker",
  "globe",
  "server-stack",
  "decision-model",
  "caller",
  "paper-stack",
  "chip",
] as const;

export const IsometricNodeKindSchema = z.enum(ISOMETRIC_NODE_KINDS);
export type IsometricNodeKind = z.infer<typeof IsometricNodeKindSchema>;

export const ISOMETRIC_ACCENTS = ["teal", "amber", "coral", "slate", "blue", "red"] as const;

export const IsometricAccentSchema = z.enum(ISOMETRIC_ACCENTS);
export type IsometricAccent = z.infer<typeof IsometricAccentSchema>;

export const IsometricCustomIconSchema = z.object({
  paths: z.array(z.string().min(1).max(320)).min(1).max(12),
  fill: z.boolean().default(false),
});
export type IsometricCustomIcon = z.infer<typeof IsometricCustomIconSchema>;

export const IsometricNodeKeyframeSchema = z.object({
  atSec: z.number().finite().nonnegative(),
  accent: IsometricAccentSchema.optional(),
  active: z.number().finite().min(0).max(1).optional(),
  pulse: z.number().finite().min(0).max(1).optional(),
  progress: z.number().finite().min(0).max(1).optional(),
});
export type IsometricNodeKeyframe = z.infer<typeof IsometricNodeKeyframeSchema>;

export const IsometricEdgeKeyframeSchema = z.object({
  atSec: z.number().finite().nonnegative(),
  accent: IsometricAccentSchema.optional(),
  active: z.number().finite().min(0).max(1).optional(),
  dashed: z.boolean().optional(),
});
export type IsometricEdgeKeyframe = z.infer<typeof IsometricEdgeKeyframeSchema>;

export const IsometricNodeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  sublabel: z.string().optional(),
  kind: IsometricNodeKindSchema,
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().finite().default(0),
  accent: IsometricAccentSchema.default("teal"),
  step: z.number().int().nonnegative().default(0),
  customIcon: IsometricCustomIconSchema.optional(),
  scale: z.number().finite().positive().optional(),
  labelPosition: z.enum(["bottom", "left"]).default("bottom"),
  keyframes: z.array(IsometricNodeKeyframeSchema).optional(),
});
export type IsometricNode = z.infer<typeof IsometricNodeSchema>;

export const IsometricEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
  dashed: z.boolean().default(false),
  accent: IsometricAccentSchema.default("teal"),
  step: z.number().int().nonnegative().default(0),
  curve: z.enum(["auto", "cubic"]).default("auto"),
  keyframes: z.array(IsometricEdgeKeyframeSchema).optional(),
});
export type IsometricEdge = z.infer<typeof IsometricEdgeSchema>;

export const IsometricCalloutSchema = z.object({
  targetNodeId: z.string().min(1),
  text: z.string().min(1),
  accent: IsometricAccentSchema.default("amber"),
  step: z.number().int().nonnegative().default(0),
});
export type IsometricCallout = z.infer<typeof IsometricCalloutSchema>;

export const IsometricChatTurnSchema = z.object({
  atSec: z.number().finite().nonnegative(),
  untilSec: z.number().finite().nonnegative().optional(),
  text: z.string(),
  icon: z.enum(["dots", "user", "bot"]).default("dots"),
});
export type IsometricChatTurn = z.infer<typeof IsometricChatTurnSchema>;

export const IsometricChatBubbleSchema = z.object({
  targetNodeId: z.string().min(1),
  align: z.enum(["top", "left"]).default("top"),
  offsetX: z.number().finite().default(0),
  offsetY: z.number().finite().default(-84),
  turns: z.array(IsometricChatTurnSchema).min(1),
});
export type IsometricChatBubble = z.infer<typeof IsometricChatBubbleSchema>;

export const IsometricConfidenceKeyframeSchema = z.object({
  atSec: z.number().finite().nonnegative(),
  value: z.number().finite().min(0).max(100),
});
export type IsometricConfidenceKeyframe = z.infer<typeof IsometricConfidenceKeyframeSchema>;

export const IsometricConfidenceMeterSchema = z.object({
  label: z.string().default("confidence"),
  targetLabel: z.string().min(1),
  thresholdPct: z.number().finite().min(0).max(100).default(90),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  width: z.number().finite().positive().default(366),
  height: z.number().finite().positive().default(176),
  keyframes: z.array(IsometricConfidenceKeyframeSchema).min(1),
});
export type IsometricConfidenceMeter = z.infer<typeof IsometricConfidenceMeterSchema>;

export const IsometricTravelingBadgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  startSec: z.number().finite().nonnegative(),
  endSec: z.number().finite().nonnegative(),
  icon: z.enum(["phone", "packet"]).default("phone"),
  accent: IsometricAccentSchema.default("blue"),
});
export type IsometricTravelingBadge = z.infer<typeof IsometricTravelingBadgeSchema>;

export const IsometricHudChipSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  icon: z.enum(["doc", "code", "lock"]).default("code"),
  x: z.number().finite(),
  y: z.number().finite(),
  connectFrom: z.string().min(1).optional(),
  activeAtSec: z.number().finite().nonnegative().optional(),
});
export type IsometricHudChip = z.infer<typeof IsometricHudChipSchema>;

export const IsometricStoryConfigSchema = z.object({
  theme: z.enum(["default", "dark-story"]).default("dark-story"),
  layoutMode: z.enum(["grid", "yoga-story"]).default("yoga-story"),
  chatBubbles: z.array(IsometricChatBubbleSchema).default([]),
  confidenceMeter: IsometricConfidenceMeterSchema.optional(),
  travelingBadges: z.array(IsometricTravelingBadgeSchema).default([]),
  hudChips: z.array(IsometricHudChipSchema).default([]),
});
export type IsometricStoryConfig = z.infer<typeof IsometricStoryConfigSchema>;

const IsometricDiagramBaseSchema = z.object({
  eyebrow: z.string().optional(),
  title: z.string().min(1),
  nodes: z.array(IsometricNodeSchema).min(1),
  edges: z.array(IsometricEdgeSchema).default([]),
  callouts: z.array(IsometricCalloutSchema).default([]),
  story: IsometricStoryConfigSchema.optional(),
  durationSec: z.number().finite().positive().default(6),
  fps: z.number().int().min(1).max(120).default(30),
  width: z.number().int().min(320).max(7680).default(1920),
  height: z.number().int().min(240).max(4320).default(1080),
  stepDurationSec: z.number().finite().positive().default(1),
});

type IsometricDiagramBase = z.infer<typeof IsometricDiagramBaseSchema>;

function collectUniqueNodeIds(
  nodes: readonly IsometricNode[],
  ctx: z.RefinementCtx,
): Set<string> {
  const nodeIds = new Set<string>();
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (!node) continue;
    if (nodeIds.has(node.id)) {
      ctx.addIssue({
        code: "custom",
        path: ["nodes", i, "id"],
        message: `Duplicate node id "${node.id}"`,
      });
    }
    nodeIds.add(node.id);
  }
  return nodeIds;
}

function validateEdgeReferences(
  edges: readonly IsometricEdge[],
  nodeIds: ReadonlySet<string>,
  ctx: z.RefinementCtx,
): void {
  for (let i = 0; i < edges.length; i += 1) {
    const edge = edges[i];
    if (!edge) continue;
    if (!nodeIds.has(edge.from)) {
      ctx.addIssue({
        code: "custom",
        path: ["edges", i, "from"],
        message: `Edge references unknown source node "${edge.from}"`,
      });
    }
    if (!nodeIds.has(edge.to)) {
      ctx.addIssue({
        code: "custom",
        path: ["edges", i, "to"],
        message: `Edge references unknown target node "${edge.to}"`,
      });
    }
  }
}

function validateCalloutReferences(
  callouts: readonly IsometricCallout[],
  nodeIds: ReadonlySet<string>,
  ctx: z.RefinementCtx,
): void {
  for (let i = 0; i < callouts.length; i += 1) {
    const callout = callouts[i];
    if (!callout) continue;
    if (!nodeIds.has(callout.targetNodeId)) {
      ctx.addIssue({
        code: "custom",
        path: ["callouts", i, "targetNodeId"],
        message: `Callout references unknown target node "${callout.targetNodeId}"`,
      });
    }
  }
}

function validateStoryReferences(
  story: IsometricStoryConfig | undefined,
  nodeIds: ReadonlySet<string>,
  ctx: z.RefinementCtx,
): void {
  if (!story) return;
  for (let i = 0; i < story.chatBubbles.length; i += 1) {
    const b = story.chatBubbles[i];
    if (b && !nodeIds.has(b.targetNodeId)) {
      ctx.addIssue({
        code: "custom",
        path: ["story", "chatBubbles", i, "targetNodeId"],
        message: `ChatBubble references unknown target node "${b.targetNodeId}"`,
      });
    }
  }
  for (let i = 0; i < story.travelingBadges.length; i += 1) {
    const badge = story.travelingBadges[i];
    if (!badge) continue;
    if (!nodeIds.has(badge.from)) {
      ctx.addIssue({
        code: "custom",
        path: ["story", "travelingBadges", i, "from"],
        message: `TravelingBadge references unknown source node "${badge.from}"`,
      });
    }
    if (!nodeIds.has(badge.to)) {
      ctx.addIssue({
        code: "custom",
        path: ["story", "travelingBadges", i, "to"],
        message: `TravelingBadge references unknown target node "${badge.to}"`,
      });
    }
  }
  for (let i = 0; i < story.hudChips.length; i += 1) {
    const chip = story.hudChips[i];
    if (chip?.connectFrom && !nodeIds.has(chip.connectFrom)) {
      ctx.addIssue({
        code: "custom",
        path: ["story", "hudChips", i, "connectFrom"],
        message: `HudChip references unknown source node "${chip.connectFrom}"`,
      });
    }
  }
}

function validateDiagramReferences(diagram: IsometricDiagramBase, ctx: z.RefinementCtx): void {
  const nodeIds = collectUniqueNodeIds(diagram.nodes, ctx);
  validateEdgeReferences(diagram.edges, nodeIds, ctx);
  validateCalloutReferences(diagram.callouts, nodeIds, ctx);
  validateStoryReferences(diagram.story, nodeIds, ctx);
}

export const IsometricDiagramSchema = IsometricDiagramBaseSchema.superRefine(
  validateDiagramReferences,
);

export type IsometricDiagram = z.infer<typeof IsometricDiagramSchema>;
export type IsometricDiagramInput = z.input<typeof IsometricDiagramSchema>;
