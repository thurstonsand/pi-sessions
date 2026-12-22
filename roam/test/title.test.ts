import { expect, it } from "vitest";
import { createAutoTitleState } from "../../extensions/session-auto-title/state.ts";
import { autoTrigger } from "../title-policy.ts";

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
