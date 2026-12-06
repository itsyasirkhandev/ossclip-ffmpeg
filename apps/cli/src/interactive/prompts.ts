import { existsSync } from "node:fs";
import { resolve } from "node:path";
/**
 * Re-export surface for clack, so every interactive module imports prompts
 * from one place and the dependency can be swapped without touching wizards.
 */
import { select, text } from "@clack/prompts";
import { unwrap } from "./tty";

export { confirm, intro, log, multiselect, select, text } from "@clack/prompts";
export { assertInteractive, exitOnCancel, isInteractive, unwrap } from "./tty";

export interface UnwrappedPrompts {
  select(opts: {
    message: string;
    options: { value: string; label: string; hint?: string }[];
  }): Promise<string>;
  text(opts: {
    message: string;
    initialValue?: string;
    placeholder?: string;
    validate?: (v: string | undefined) => string | undefined;
  }): Promise<string>;
}

/** Live clack-backed unwrapped prompts; tests inject a scripted replacement. */
export function clackUnwrappedPrompts(): UnwrappedPrompts {
  return {
    select: async (opts) => unwrap(await select(opts)) as string,
    text: async (opts) => unwrap(await text({ ...opts, defaultValue: "" })) as string,
  };
}

export async function promptExistingFilePath(
  message: string,
  placeholder: string,
): Promise<string | undefined> {
  const typed = unwrap(
    await text({
      message,
      placeholder,
      validate: (v) => (!v || !existsSync(v) ? "File does not exist" : undefined),
    }),
  ) as string;
  return typed ? resolve(typed) : undefined;
}
