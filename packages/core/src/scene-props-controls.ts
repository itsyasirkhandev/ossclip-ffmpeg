import { z } from "zod/v4";
import { SCENE_REGISTRY } from "./scene-registry";
import type { SceneComponentId } from "./scene-schema";
import type { AddedOffered } from "./added-scenes";

/**
 * The Inspector's controls for a scene's non-text props, derived from the
 * component's own schema (§153).
 */
export type PropControl = {
  key: string;
  kind: "boolean" | "enum";
  /** The schema's own default — what the scene renders as when unset. */
  fallback?: boolean;
  options?: string[];
};

type JsonSchemaProp = {
  type?: string;
  enum?: unknown[];
  default?: unknown;
};

export function scalarPropControls(component: SceneComponentId): PropControl[] {
  const meta = SCENE_REGISTRY[component];
  if (!meta) return [];
  const schema = z.toJSONSchema(meta.propsSchema) as {
    properties?: Record<string, JsonSchemaProp>;
  };
  const controls: PropControl[] = [];
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    if (Array.isArray(prop.enum) && prop.enum.every((v) => typeof v === "string")) {
      controls.push({ key, kind: "enum", options: prop.enum });
      continue;
    }
    if (prop.type === "boolean") {
      controls.push({ key, kind: "boolean", fallback: prop.default === true });
    }
  }
  return controls;
}

/**
 * One field of the add gesture's short form (editor-added-graphics §5, step 2).
 */
export type AddFormField =
  | { kind: "text"; key: string; label: string; max: number }
  | {
      kind: "list";
      key: string;
      label: string;
      min: number;
      max: number;
      itemMax: number;
      item: "string" | "text-object";
    }
  | {
      kind: "messages";
      key: "messages";
      min: number;
      max: number;
      itemMax: number;
      from: readonly string[];
    }
  | { kind: "choice"; key: string; label: string; options: readonly string[] }
  | { kind: "number"; key: string; label: string; min: number; max: number };

type AddFieldSpec =
  | { kind: "text" | "choice" | "number"; key: string; label: string }
  | { kind: "list"; key: string; label: string; item: "string" | "text-object" }
  | { kind: "messages"; key: "messages" };

const ADD_FORM: Record<AddedOffered, readonly AddFieldSpec[]> = {
  TitleCard: [{ kind: "text", key: "title", label: "Title" }],
  StatCard: [
    { kind: "text", key: "value", label: "Value" },
    { kind: "text", key: "label", label: "Label" },
  ],
  RuleCard: [
    { kind: "text", key: "kicker", label: "Kicker" },
    { kind: "text", key: "text", label: "Text" },
  ],
  StrikethroughReveal: [{ kind: "list", key: "lines", label: "Lines", item: "text-object" }],
  BulletList: [{ kind: "list", key: "items", label: "Items", item: "string" }],
  FlowDiagram: [{ kind: "list", key: "nodes", label: "Steps", item: "string" }],
  ChatMock: [{ kind: "messages", key: "messages" }],
  TechBadge: [
    { kind: "text", key: "title", label: "Title" },
    { kind: "choice", key: "icon", label: "Icon" },
  ],
  ValidationChecklist: [
    { kind: "text", key: "title", label: "Title" },
    { kind: "list", key: "items", label: "Items", item: "text-object" },
  ],
  UploadProgress: [
    { kind: "text", key: "title", label: "Title" },
    { kind: "number", key: "percent", label: "Percent" },
  ],
  CodeCard: [
    { kind: "text", key: "title", label: "Filename" },
    { kind: "list", key: "lines", label: "Lines", item: "text-object" },
  ],
  KeyShortcut: [
    { kind: "text", key: "label", label: "Action" },
    { kind: "list", key: "keys", label: "Keys", item: "string" },
  ],
  SplitCompare: [
    { kind: "text", key: "leftTitle", label: "Left heading" },
    { kind: "text", key: "rightTitle", label: "Right heading" },
    { kind: "list", key: "leftItems", label: "Left items", item: "string" },
    { kind: "list", key: "rightItems", label: "Right items", item: "string" },
  ],
  AnnotationSpotlight: [
    { kind: "text", key: "label", label: "Callout label" },
    { kind: "choice", key: "variant", label: "Style" },
  ],
  MetricChart: [
    { kind: "text", key: "title", label: "Title" },
    { kind: "choice", key: "chartType", label: "Chart type" },
    { kind: "number", key: "counterTarget", label: "Counter target" },
  ],
};

type JsonSchemaNode = {
  type?: string;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  items?: JsonSchemaNode;
  properties?: Record<string, JsonSchemaNode>;
};

function bound<T>(value: T | undefined, where: string): T {
  if (value === undefined) throw new Error(`add form: ${where} has no bound in its schema`);
  return value;
}

function buildChoiceField(
  spec: { key: string; label: string },
  prop: JsonSchemaNode,
  at: string,
): AddFormField {
  const options = bound(prop.enum, at);
  if (!options.every((o) => typeof o === "string"))
    throw new Error(`add form: ${at} is not a string enum`);
  return { kind: "choice", key: spec.key, label: spec.label, options: options };
}

function buildListField(
  spec: { key: string; label: string; item: "string" | "text-object" },
  prop: JsonSchemaNode,
  at: string,
): AddFormField {
  const item = bound(prop.items, at);
  const text = spec.item === "text-object" ? bound(item.properties?.text, `${at}[].text`) : item;
  return {
    kind: "list",
    key: spec.key,
    label: spec.label,
    min: bound(prop.minItems, at),
    max: bound(prop.maxItems, at),
    itemMax: bound(text.maxLength, `${at}[]`),
    item: spec.item,
  };
}

function buildMessagesField(prop: JsonSchemaNode, at: string): AddFormField {
  const item = bound(prop.items, at);
  const from = bound(item.properties?.from?.enum, `${at}[].from`);
  return {
    kind: "messages",
    key: "messages",
    min: bound(prop.minItems, at),
    max: bound(prop.maxItems, at),
    itemMax: bound(item.properties?.text?.maxLength, `${at}[].text`),
    from: from as string[],
  };
}

function resolveAddFieldSpec(
  component: AddedOffered,
  spec: AddFieldSpec,
  props: Record<string, JsonSchemaNode>,
): AddFormField {
  const at = `${component}.${spec.key}`;
  const prop = bound(props[spec.key], at);
  switch (spec.kind) {
    case "text":
      return { kind: "text", key: spec.key, label: spec.label, max: bound(prop.maxLength, at) };
    case "choice":
      return buildChoiceField(spec, prop, at);
    case "number":
      return {
        kind: "number",
        key: spec.key,
        label: spec.label,
        min: bound(prop.minimum, at),
        max: bound(prop.maximum, at),
      };
    case "list":
      return buildListField(spec, prop, at);
    case "messages":
      return buildMessagesField(prop, at);
    default: {
      const exhaustive: never = spec;
      return exhaustive;
    }
  }
}

/** The fields of the add form for one offered type, in menu order. */
export function addFormFields(component: AddedOffered): AddFormField[] {
  const schema = z.toJSONSchema(SCENE_REGISTRY[component].propsSchema) as {
    properties?: Record<string, JsonSchemaNode>;
  };
  const props = schema.properties ?? {};
  return ADD_FORM[component].map((spec) => resolveAddFieldSpec(component, spec, props));
}

/**
 * The form's values as the props object `addScene` stores. Shaping only, never
 * repair: malformed values pass through so schema validation catches them.
 */
export function addFormProps(
  component: AddedOffered,
  values: Record<string, unknown>,
): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const spec of ADD_FORM[component]) {
    const value = values[spec.key];
    if (value === undefined) continue;
    props[spec.key] =
      spec.kind === "list" && spec.item === "text-object" && Array.isArray(value)
        ? value.map((v) => (typeof v === "string" ? { text: v } : v))
        : value;
  }
  return props;
}
