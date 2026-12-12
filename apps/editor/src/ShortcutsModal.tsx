import React from "react";
import { ModalShell } from "./ModalShell";

/** Static keybind reference maintained beside the editor shortcut handlers. */
const SECTIONS: Array<{ title: string; rows: Array<[keys: string, action: string]> }> = [
  {
    title: "Transport",
    rows: [
      ["space", "play / pause"],
      ["J / K / L", "reverse · pause · forward (tap again to speed up)"],
      ["← / →", "step one frame back / forward"],
      ["⌘/ctrl + ← / →", "jump to and select the previous / next scene"],
    ],
  },
  {
    title: "Selection",
    rows: [
      ["click", "select scene or element"],
      ["⌥ + ← / →", "select previous / next scene"],
      ["esc", "clear selection · close dialogs"],
    ],
  },
  {
    title: "Editing",
    rows: [
      ["⌘/ctrl + B", "split the scene at the playhead"],
      ["delete / backspace", "delete the selected scene (choose graphic or whole take)"],
      ["enter (in that dialog)", "confirm the highlighted option"],
      ["⌘/ctrl + Z", "undo"],
      ["⌘/ctrl + ⇧ + Z", "redo (⌘Y works too)"],
      ["⌘/ctrl + S", "save"],
      ["double-click caption word", "retype it in place"],
      ["drag element / corner handles", "move · resize"],
      ["drag picture", "pan the video framing"],
      [
        "drag a scene block / edge on the timeline",
        "snaps to scene edges + the playhead (hold ⌥ while dragging to disable)",
      ],
      [
        "drag a box on the stage",
        "snaps to centre / safe-area guides (hold ⌥ mid-drag to disable)",
      ],
    ],
  },
  {
    title: "View",
    rows: [
      ["⌘/ctrl + scroll on preview", "zoom the view (never edits)"],
      ["⌥-drag / middle-drag", "pan the zoomed view"],
      ["⌘/ctrl + scroll on timeline", "zoom the timeline"],
      ["?", "this reference"],
    ],
  },
];

export const ShortcutsModal: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <ModalShell
    instant
    onClose={onClose}
    title="Keyboard shortcuts"
    subtitle="Available commands and configured shortcuts"
    testId="shortcuts-modal"
    close="chip"
    closeLabel="esc close"
    mono
    width={620}
    panelStyle={{ maxHeight: "82dvh", padding: "20px 26px 26px" }}
  >
    {SECTIONS.map((s) => (
      <section key={s.title} style={{ marginTop: 18 }}>
        <h2 style={sectionTitle}>{s.title}</h2>
        {s.rows.map(([keys, action]) => (
          <div key={keys} className="ossclip-shortcut-row">
            <kbd className="ossclip-shortcut-key">{keys}</kbd>
            <span style={actionText}>{action}</span>
          </div>
        ))}
      </section>
    ))}
  </ModalShell>
);

const sectionTitle: React.CSSProperties = {
  margin: "0 0 8px",
  paddingBottom: 6,
  borderBottom: "1px solid var(--border-subtle)",
  fontSize: "0.875rem",
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: "var(--focus-ring)",
};

const actionText: React.CSSProperties = {
  color: "var(--text-secondary)",
  fontSize: 13,
};
