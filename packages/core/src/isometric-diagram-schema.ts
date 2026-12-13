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
] as const;

export const IsometricNodeKindSchema = z.enum(ISOMETRIC_NODE_KINDS);
export type IsometricNodeKind = z.infer<typeof IsometricNodeKindSchema>;

export const ISOMETRIC_ACCENTS = ["teal", "amber", "coral", "slate"] as const;

export const IsometricAccentSchema = z.enum(ISOMETRIC_ACCENTS);
export type IsometricAccent = z.infer<typeof IsometricAccentSchema>;

export const IsometricCustomIconSchema = z.object({
  paths: z.array(z.string().min(1).max(320)).min(1).max(12),
  fill: z.boolean().default(false),
});
export type IsometricCustomIcon = z.infer<typeof IsometricCustomIconSchema>;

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
});
export type IsometricNode = z.infer<typeof IsometricNodeSchema>;

export const IsometricEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().optional(),
  dashed: z.boolean().default(false),
  accent: IsometricAccentSchema.default("teal"),
  step: z.number().int().nonnegative().default(0),
});
export type IsometricEdge = z.infer<typeof IsometricEdgeSchema>;

export const IsometricCalloutSchema = z.object({
  targetNodeId: z.string().min(1),
  text: z.string().min(1),
  accent: IsometricAccentSchema.default("amber"),
  step: z.number().int().nonnegative().default(0),
});
export type IsometricCallout = z.infer<typeof IsometricCalloutSchema>;

const IsometricDiagramBaseSchema = z.object({
  eyebrow: z.string().optional(),
  title: z.string().min(1),
  nodes: z.array(IsometricNodeSchema).min(1),
  edges: z.array(IsometricEdgeSchema).default([]),
  callouts: z.array(IsometricCalloutSchema).default([]),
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

function validateDiagramReferences(diagram: IsometricDiagramBase, ctx: z.RefinementCtx): void {
  const nodeIds = collectUniqueNodeIds(diagram.nodes, ctx);
  validateEdgeReferences(diagram.edges, nodeIds, ctx);
  validateCalloutReferences(diagram.callouts, nodeIds, ctx);
}

export const IsometricDiagramSchema = IsometricDiagramBaseSchema.superRefine(
  validateDiagramReferences,
);

export type IsometricDiagram = z.infer<typeof IsometricDiagramSchema>;
export type IsometricDiagramInput = z.input<typeof IsometricDiagramSchema>;
