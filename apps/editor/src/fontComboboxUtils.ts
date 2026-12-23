export interface FontOption {
  name: string;
  stack: string;
}

/**
 * The curated families — deliberately NOT a system-font enumeration.
 *
 * `document.fonts`/canvas measurement would hand every OS a different menu,
 * so the same project would offer different fonts on the laptop and on the
 * render box. The token is not just preview style either: burned-in
 * subtitles hand its FIRST family to ffmpeg as a single font name
 * (`packages/renderer/src/ffmpeg-renderer.ts`), which fontconfig then has to
 * resolve on whatever machine renders. A fixed list keeps the menu, the
 * preview and the render saying the same thing — and every stack below leads
 * with its own family so that first-family lookup finds it.
 */
export const FONT_OPTIONS: readonly FontOption[] = [
  // Inter's stack IS the default token, so re-picking Inter restores
  // `defaultTheme.fontDisplay` byte-for-byte instead of a near-miss.
  { name: "Inter", stack: "'Inter', 'Helvetica Neue', 'Arial Black', Arial, sans-serif" },
  { name: "Arial", stack: "Arial, sans-serif" },
  { name: "Helvetica", stack: "Helvetica, Arial, sans-serif" },
  { name: "Helvetica Neue", stack: "'Helvetica Neue', Helvetica, Arial, sans-serif" },
  { name: "Segoe UI", stack: "'Segoe UI', system-ui, sans-serif" },
  { name: "Roboto", stack: "Roboto, Arial, sans-serif" },
  { name: "Verdana", stack: "Verdana, Geneva, sans-serif" },
  { name: "Tahoma", stack: "Tahoma, Geneva, sans-serif" },
  { name: "Trebuchet MS", stack: "'Trebuchet MS', Helvetica, sans-serif" },
  { name: "Calibri", stack: "Calibri, 'Segoe UI', sans-serif" },
  { name: "system-ui", stack: "system-ui, sans-serif" },
  { name: "Georgia", stack: "Georgia, 'Times New Roman', serif" },
  { name: "Times New Roman", stack: "'Times New Roman', Times, serif" },
  { name: "Palatino Linotype", stack: "'Palatino Linotype', Palatino, serif" },
  { name: "Garamond", stack: "Garamond, Georgia, serif" },
  { name: "Cambria", stack: "Cambria, Georgia, serif" },
  { name: "Book Antiqua", stack: "'Book Antiqua', Palatino, serif" },
  { name: "Courier New", stack: "'Courier New', Courier, monospace" },
  { name: "Consolas", stack: "Consolas, monospace" },
  { name: "Menlo", stack: "Menlo, Consolas, monospace" },
  { name: "Monaco", stack: "Monaco, monospace" },
  { name: "Cascadia Code", stack: "'Cascadia Code', 'Cascadia Mono', monospace" },
  { name: "ui-monospace", stack: "ui-monospace, monospace" },
  { name: "Arial Black", stack: "'Arial Black', sans-serif" },
  { name: "Impact", stack: "Impact, sans-serif" },
  { name: "Comic Sans MS", stack: "'Comic Sans MS', cursive" },
];

/** The stack's first family, unquoted — the name ffmpeg gets handed. */
const firstFamily = (stack: string): string =>
  stack
    .split(",")[0]
    ?.trim()
    .replace(/^['"]|['"]$/g, "") ?? "";

export const optionFor = (stack: string): FontOption | undefined =>
  FONT_OPTIONS.find((o) => o.name.toLowerCase() === firstFamily(stack).toLowerCase());

/** What the field shows for a committed stack: the curated family name when
 *  the stack leads with one, the stack verbatim otherwise (a config-set
 *  font the list has never heard of stays visible, `soundOptions`' "not in
 *  the library any more" idiom). */
export const fontLabelFor = (stack: string): string => optionFor(stack)?.name ?? stack;
