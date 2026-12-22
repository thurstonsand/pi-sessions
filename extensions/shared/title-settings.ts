import { type Static, Type } from "typebox";
import { isThinkingLevel } from "./thinking-levels.ts";

export const DEFAULT_AUTO_TITLE_REFRESH_TURNS = 4;
export const DEFAULT_AUTO_TITLE_TIMEOUT_SECONDS = 15;
export const DEFAULT_AUTO_TITLE_TOKEN_BUDGET = 512;
export const DEFAULT_AUTO_TITLE_PROMPT = `Name this coding session (under 80 chars). Be specific to what is being discussed. Your exact output will be displayed to the user, so make sure that it contains ONLY the title itself and nothing else.`;

export const AutoTitleConfig = Type.Object({
  enable: Type.Optional(Type.Boolean()),
  refreshTurns: Type.Optional(Type.Integer({ minimum: 1 })),
  timeoutSecs: Type.Optional(Type.Integer({ minimum: 1 })),
  tokenBudget: Type.Optional(Type.Integer({ minimum: 1 })),
  model: Type.Optional(Type.String()),
  thinkingLevel: Type.Optional(Type.String()),
  prompt: Type.Optional(Type.String()),
  persistRuns: Type.Optional(Type.Boolean()),
});

export function resolveAgentModelSettings(value?: { model?: string; thinkingLevel?: string }) {
  const model = value?.model?.trim();
  const thinkingLevel = value?.thinkingLevel?.trim();
  return {
    ...(model ? { model } : {}),
    ...(isThinkingLevel(thinkingLevel) ? { thinkingLevel } : {}),
  };
}

export function resolveAutoTitleSettings(value?: Static<typeof AutoTitleConfig>) {
  return {
    ...resolveAgentModelSettings(value),
    refreshTurns: value?.refreshTurns ?? DEFAULT_AUTO_TITLE_REFRESH_TURNS,
    timeoutMs: (value?.timeoutSecs ?? DEFAULT_AUTO_TITLE_TIMEOUT_SECONDS) * 1000,
    tokenBudget: value?.tokenBudget ?? DEFAULT_AUTO_TITLE_TOKEN_BUDGET,
    prompt: value?.prompt?.trim() || DEFAULT_AUTO_TITLE_PROMPT,
    persistRuns: value?.persistRuns ?? false,
  };
}
