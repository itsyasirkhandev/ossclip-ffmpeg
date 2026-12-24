import React, { useId } from "react";
import type { AddFormField } from "@clipyk/core/browser";
import { entryText, withEntryText } from "./graphicEditorModel";
import { GraphicEditorIcon } from "./GraphicEditorPreview";
import {
  GRAPHIC_EDITOR_ICONS,
  GRAPHIC_EDITOR_TOKENS,
  addItemBtn,
  countText,
  fieldInput,
  iconBtn,
  listRowGrid,
  mutedText,
  needText,
  rowNum,
  sectionHeading,
} from "./graphicEditorStyles";

const asString = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

const TextFieldInput: React.FC<{
  id: string;
  testid: string;
  max: number;
  value: unknown;
  onChange: (value: unknown) => void;
}> = ({ id, testid, max, value, onChange }) => {
  const text = typeof value === "string" ? value : "";
  return (
    <>
      <input
        id={id}
        data-testid={testid}
        dir="auto"
        aria-describedby={`${id}-count`}
        aria-invalid={text.trim() === "" || undefined}
        style={fieldInput}
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
      <span
        id={`${id}-count`}
        style={{
          ...countText,
          ...(text.length > max ? { color: GRAPHIC_EDITOR_TOKENS.danger } : {}),
        }}
      >
        {text.length}/{max}
      </span>
    </>
  );
};

const ChoiceFieldInput: React.FC<{
  id: string;
  testid: string;
  options: readonly string[];
  value: unknown;
  onChange: (value: unknown) => void;
}> = ({ id, testid, options, value, onChange }) => (
  <select
    id={id}
    data-testid={testid}
    style={fieldInput}
    value={typeof value === "string" ? value : ""}
    onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.value)}
  >
    <option value="">Choose…</option>
    {options.map((opt) => (
      <option key={opt} value={opt}>
        {opt}
      </option>
    ))}
  </select>
);

const NumberFieldInput: React.FC<{
  id: string;
  testid: string;
  min: number;
  max: number;
  value: unknown;
  onChange: (value: unknown) => void;
}> = ({ id, testid, min, max, value, onChange }) => (
  <>
    <input
      id={id}
      data-testid={testid}
      type="number"
      min={min}
      max={max}
      step={1}
      aria-describedby={`${id}-range`}
      style={fieldInput}
      value={typeof value === "number" && Number.isFinite(value) ? String(value) : ""}
      onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
    />
    <span id={`${id}-range`} style={countText}>
      {min}–{max}
    </span>
  </>
);

const ScalarField: React.FC<{
  field: Exclude<AddFormField, { kind: "list" | "messages" }>;
  value: unknown;
  onChange: (value: unknown) => void;
}> = ({ field, value, onChange }) => {
  const id = useId();
  const testid = `graphic-editor-field-${field.key}`;
  return (
    <div style={{ marginBottom: 10 }}>
      <h2 style={sectionHeading}>
        <label htmlFor={id}>{field.label}</label>
      </h2>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        {field.kind === "text" ? (
          <TextFieldInput
            id={id}
            testid={testid}
            max={field.max}
            value={value}
            onChange={onChange}
          />
        ) : field.kind === "choice" ? (
          <ChoiceFieldInput
            id={id}
            testid={testid}
            options={field.options}
            value={value}
            onChange={onChange}
          />
        ) : (
          <NumberFieldInput
            id={id}
            testid={testid}
            min={field.min}
            max={field.max}
            value={value}
            onChange={onChange}
          />
        )}
      </div>
    </div>
  );
};

const SenderSelect: React.FC<{
  index: number;
  options: readonly string[];
  entry: unknown;
  onChange: (index: number, from: string) => void;
}> = ({ index, options, entry, onChange }) => {
  const sender = asString((entry as Record<string, unknown>)?.from) ?? options[0] ?? "user";
  return (
    <select
      data-testid={`graphic-editor-from-${index}`}
      aria-label={`Message ${index + 1} sender`}
      style={{ ...fieldInput, width: "auto", flex: "none" }}
      value={sender}
      onChange={(e) => onChange(index, e.target.value)}
    >
      {options.map((opt) => (
        <option key={opt} value={opt}>
          {opt}
        </option>
      ))}
    </select>
  );
};

const itemInputStyle = (empty: boolean): React.CSSProperties =>
  empty ? { ...fieldInput, borderColor: GRAPHIC_EDITOR_TOKENS.danger } : fieldInput;

const deleteBtnStyle = (canDelete: boolean): React.CSSProperties =>
  canDelete ? iconBtn : { ...iconBtn, opacity: 0.35, cursor: "not-allowed" };

interface ListItemRowProps {
  field: AddFormField & { kind: "list" | "messages" };
  entry: unknown;
  index: number;
  noun: string;
  label: string;
  canDelete: boolean;
  onTextChange: (index: number, text: string) => void;
  onSenderChange: (index: number, from: string) => void;
  onDelete: (index: number) => void;
}

const ListItemRow: React.FC<ListItemRowProps> = ({
  field,
  entry,
  index,
  noun,
  label,
  canDelete,
  onTextChange,
  onSenderChange,
  onDelete,
}) => {
  const text = entryText(entry);
  const empty = text.trim() === "";
  const capitalized = `${noun[0]?.toUpperCase() ?? ""}${noun.slice(1)}`;
  const deleteTitle = canDelete
    ? `Delete ${noun}`
    : `This graphic needs at least ${field.min} ${label.toLowerCase()}`;

  return (
    <>
      <div data-testid={`graphic-editor-row-${index}`} style={listRowGrid}>
        <span style={rowNum}>{index + 1}</span>
        <span style={{ display: "flex", gap: 6, minWidth: 0 }}>
          {field.kind === "messages" ? (
            <SenderSelect
              index={index}
              options={field.from}
              entry={entry}
              onChange={onSenderChange}
            />
          ) : null}
          <input
            data-testid={`graphic-editor-item-${index}`}
            aria-label={`${capitalized} ${index + 1} text`}
            aria-invalid={empty || undefined}
            aria-describedby={empty ? `graphic-editor-need-${index}` : undefined}
            dir="auto"
            style={itemInputStyle(empty)}
            value={text}
            onChange={(e) => onTextChange(index, e.target.value)}
          />
        </span>
        <button
          type="button"
          data-testid={`graphic-editor-delete-${index}`}
          style={deleteBtnStyle(canDelete)}
          aria-label={`Delete ${noun} ${index + 1}`}
          title={deleteTitle}
          disabled={!canDelete}
          onClick={() => onDelete(index)}
        >
          <GraphicEditorIcon paths={GRAPHIC_EDITOR_ICONS.x} />
        </button>
      </div>
      {empty ? (
        <div
          id={`graphic-editor-need-${index}`}
          data-testid={`graphic-editor-need-${index}`}
          style={needText}
        >
          Needs text
        </div>
      ) : null}
    </>
  );
};

function updateMessageSender(cur: unknown, from: string): Record<string, unknown> {
  if (cur !== null && typeof cur === "object") {
    return { ...(cur as Record<string, unknown>), from };
  }
  return { from, text: "" };
}

const ListFieldSection: React.FC<{
  field: AddFormField & { kind: "list" | "messages" };
  list: unknown[];
  itemIds: readonly number[];
  onEntryChange: (index: number, entry: unknown) => void;
  onDeleteRow: (index: number) => void;
  onAddRow: () => void;
}> = ({ field, list, itemIds, onEntryChange, onDeleteRow, onAddRow }) => {
  const listLabel = field.kind === "messages" ? "Messages" : field.label;
  const listNoun =
    field.kind === "messages" ? "message" : listLabel.toLowerCase().replace(/s$/, "");
  const rows = list.map((entry, idx) => {
    const fallbackKey = -(idx + 1);
    return { rowKey: itemIds[idx] ?? fallbackKey, entry, idx };
  });

  return (
    <>
      <h2 style={{ ...sectionHeading, marginTop: 14 }}>
        {listLabel}{" "}
        <span style={{ fontWeight: 500 }}>
          · {list.length} of {field.min}–{field.max}
        </span>
      </h2>
      {rows.map(({ rowKey, entry, idx }) => (
        <ListItemRow
          key={rowKey}
          field={field}
          entry={entry}
          index={idx}
          noun={listNoun}
          label={listLabel}
          canDelete={list.length > field.min}
          onTextChange={(k, text) => onEntryChange(k, withEntryText(list[k], text))}
          onSenderChange={(k, from) => onEntryChange(k, updateMessageSender(list[k], from))}
          onDelete={onDeleteRow}
        />
      ))}
      {list.length < field.max ? (
        <button
          type="button"
          data-testid="graphic-editor-add-item"
          style={addItemBtn}
          onClick={onAddRow}
        >
          <GraphicEditorIcon paths={GRAPHIC_EDITOR_ICONS.plus} /> Add {listNoun}
        </button>
      ) : (
        <p style={{ ...mutedText, margin: "6px 0 6px 30px" }}>
          {field.max} {listLabel.toLowerCase()} is the most this graphic holds.
        </p>
      )}
    </>
  );
};

export interface GraphicEditorFormProps {
  fields: readonly AddFormField[];
  listField: (AddFormField & { kind: "list" | "messages" }) | null;
  props: Record<string, unknown>;
  itemIds: readonly number[];
  onPropChange: (key: string, value: unknown) => void;
  onEntryChange: (index: number, entry: unknown) => void;
  onDeleteRow: (index: number) => void;
  onAddRow: () => void;
}

export const GraphicEditorForm: React.FC<GraphicEditorFormProps> = ({
  fields,
  listField,
  props,
  itemIds,
  onPropChange,
  onEntryChange,
  onDeleteRow,
  onAddRow,
}) => {
  const scalarFields = fields.filter(
    (f): f is Exclude<AddFormField, { kind: "list" | "messages" }> =>
      f.kind !== "list" && f.kind !== "messages",
  );
  const rawList = listField === null ? [] : props[listField.key];
  const list = Array.isArray(rawList) ? rawList : [];

  return (
    <>
      {scalarFields.map((field) => (
        <ScalarField
          key={field.key}
          field={field}
          value={props[field.key]}
          onChange={(val) => onPropChange(field.key, val)}
        />
      ))}
      {listField !== null ? (
        <ListFieldSection
          field={listField}
          list={list}
          itemIds={itemIds}
          onEntryChange={onEntryChange}
          onDeleteRow={onDeleteRow}
          onAddRow={onAddRow}
        />
      ) : null}
    </>
  );
};
