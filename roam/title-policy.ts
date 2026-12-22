import { resolveAutoRetitleStatus } from "../extensions/session-auto-title/controller.ts";
import type { AutoTitlePersistedState } from "../extensions/session-auto-title/state.ts";

export function autoTrigger(
  refreshTurns: number,
  turns: number,
  current: string,
  state: AutoTitlePersistedState,
) {
  // The adopted first-message name guards against renames but isn't a generated title.
  if (!state.lastTrigger) return "initial";
  return resolveAutoRetitleStatus(refreshTurns, turns, current, state).reason;
}
