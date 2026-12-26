import type { KindName } from "@earendil-works/pi-roam/v1";
import type { ModelId, ProviderId, ProviderRows } from "@earendil-works/pi-roam/v1/providers";
import { expect, it } from "vitest";
import { createAutoTitleState } from "../../extensions/session-auto-title/state.ts";
import { autoTrigger, claudeCodeOffer } from "../title-policy.ts";

it("replaces Roam's first-message name on turn one and refreshes four turns later", () => {
  const current = "Explain why a lunar eclipse turns red";
  const adopted = createAutoTitleState({ lastAutoTitle: current });
  expect(autoTrigger(4, 1, current, adopted)).toBe("initial");
  const name = "Lunar eclipse colors";
  const titled = createAutoTitleState({
    lastAutoTitle: name,
    lastTrigger: "initial",
    lastAppliedUserTurnCount: 1,
  });
  expect(autoTrigger(4, 4, name, titled)).toBeUndefined();
  expect(autoTrigger(4, 5, name, titled)).toBe("periodic");
});

it.each(["pi.providers.zen", "pi.radius.models"])(
  "selects only Claude Code when %s lists Haiku first",
  (other) => {
    const model = "claude-haiku-5-5" as ModelId;
    const things = [other, "thurstonsand.doppelclaude.models"].map((kind, i) => ({
      kind: kind as KindName,
      thing: `provider-${i}` as ProviderId,
      granted: new Set(["use"]),
    }));
    const rows = things.map<ProviderRows>(({ thing }) => ({
      provider: thing,
      name: "Claude Code",
      providerName: "Claude Code",
      models: [
        {
          model,
          name: "Haiku",
          reasoning: true,
          thinkingLevels: ["off", "low", "medium", "high"],
          contextWindow: 1000000,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        },
      ],
    }));
    expect(claudeCodeOffer(things, rows, model)).toMatchObject({ provider: "provider-1", model });
    expect(claudeCodeOffer(things, rows.slice(0, 1), model)).toBeUndefined();
    expect(claudeCodeOffer(things.slice(0, 1), rows, model)).toBeUndefined();
  },
);
