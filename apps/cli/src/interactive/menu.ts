import { assertInteractive, exitOnCancel } from "./prompts";
import { runMainMenuInk, type MainMenuChoice } from "../ui/ink/MainMenuApp";

export type MenuChoice = MainMenuChoice;

/**
 * What each menu entry runs. Produce and combine are exceptions — they need
 * answers before they have an argv, so they return null and the caller hands off
 * to their respective wizards.
 */
export function menuArgv(choice: MenuChoice): string[] | null {
  if (choice === "produce" || choice === "combine") return null;
  // Edit with NO argument is deliberate: that is the project picker over
  // recent runs (R17 §83), which is exactly what somebody who reached a menu
  // instead of typing a command needs.
  return [choice];
}

export async function chooseFromMenu(): Promise<MenuChoice> {
  assertInteractive("main menu");
  const choice = await runMainMenuInk();
  if (choice === null) return exitOnCancel();
  return choice;
}
