import { assertInteractive, exitOnCancel } from "./prompts";
import { runMainMenuInk, type MainMenuChoice } from "../ui/ink/MainMenuApp";

export type MenuChoice = MainMenuChoice;

/**
 * What each menu entry runs. Produce, combine, and analyze are exceptions —
 * they need answers before they have an argv, so they return null and the
 * caller hands off to their respective wizards.
 */
export function menuArgv(choice: MenuChoice): string[] | null {
  if (choice === "produce" || choice === "combine" || choice === "analyze") return null;
  // Edit and publish with NO argument are deliberate: edit opens the project
  // picker over recent runs (R17 §83), and publish resolves the run under cwd.
  return [choice];
}

export async function chooseFromMenu(): Promise<MenuChoice> {
  assertInteractive("main menu");
  const choice = await runMainMenuInk();
  if (choice === null) return exitOnCancel();
  return choice;
}
