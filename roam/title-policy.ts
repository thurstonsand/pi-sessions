import type { ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import type { HeldThing } from "@earendil-works/pi-roam/v1/worker/harness";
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

export function claudeCodeOffer(
  things: readonly Pick<HeldThing, "kind" | "thing" | "granted">[],
  rows: readonly ProviderRows[],
  target: string,
) {
  const held = things.find(
    (item) => item.kind === "thurstonsand.doppelclaude.models" && item.granted.has("use"),
  );
  if (!held) return;
  const row = rows.find((r) => r.provider === held.thing);
  const offered = row?.models.find((m) => m.model === target);
  if (row && offered) return { kind: held.kind, provider: row.provider, model: offered.model };
}
