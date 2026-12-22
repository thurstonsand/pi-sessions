import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Context, withTicks } from "@earendil-works/pi-roam/v1";
import { inputAuthor, type ModelChoice, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { chord, type EntryRecord, type RunEndApi } from "@earendil-works/pi-roam/v1/worker";
import type { Holding } from "@earendil-works/pi-roam/v1/worker/harness";
import { Type } from "typebox";
import { resolveAutoRetitleStatus } from "../extensions/session-auto-title/controller.ts";
import {
  normalizeGeneratedAutoTitle,
  titlePrompts,
} from "../extensions/session-auto-title/prompt.ts";
import {
  AUTO_TITLE_STATE_SCHEMA,
  createAutoTitleState,
} from "../extensions/session-auto-title/state.ts";
import { AutoTitleConfig, resolveAutoTitleSettings } from "../extensions/shared/title-settings.ts";
import { parseTypeBoxValue } from "../extensions/shared/typebox.ts";

const Settings = Type.Object({
  sessions: Type.Optional(Type.Object({ autoTitle: Type.Optional(AutoTitleConfig) })),
});
const State = Type.Object({ turns: Type.Integer(), state: AUTO_TITLE_STATE_SCHEMA });

function said(entry: EntryRecord) {
  const message = entry.model?.[0];
  const content = message?.role === "user" ? message.content : undefined;
  if (inputAuthor(entry)?.kind !== "person" || !content || typeof content === "string") return;
  const first = saidParts(content, entry)[0];
  return first?.type === "text" ? first.text.replace(/[\s\p{Cc}]+/gu, " ").trim() : undefined;
}

function firstName(text: string) {
  return text
    .slice(0, 100)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
}

export function titleCommand(text: string) {
  return /^\/title(?:\s+this)?\s*$/.test(text);
}

export async function retitle(
  dir: string,
  here: Holding["here"],
  choice: ModelChoice | null,
  input: EntryRecord,
  answer: EntryRecord,
  api: RunEndApi,
  ctx: Context,
) {
  const rename = withTicks(here, "rename");
  const text = said(input);
  const response = answer.model?.[0];
  if (!rename || !text || response?.role !== "assistant") return;
  const settingsPath = join(
    process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi/agent"),
    "settings.json",
  );
  const config = existsSync(settingsPath)
    ? parseTypeBoxValue(Settings, JSON.parse(readFileSync(settingsPath, "utf8")), settingsPath)
        .sessions?.autoTitle
    : undefined;
  if (config?.enable === false) return;
  const settings = resolveAutoTitleSettings(config);
  const path = join(dir, "pi-sessions-title.json");
  const read = () =>
    existsSync(path)
      ? parseTypeBoxValue(State, JSON.parse(readFileSync(path, "utf8")), path)
      : undefined;
  const previous = read();
  const state = previous?.state ?? createAutoTitleState();
  const turns = (previous?.turns ?? 0) + 1;
  const save = () => {
    writeFileSync(`${path}.next`, JSON.stringify({ turns, state }));
    renameSync(`${path}.next`, path);
  };
  const current = here.info.value.name;
  const manual = titleCommand(text);
  if (!manual) {
    if (state.mode === "paused_manual") return;
    if (!previous) {
      const first = (await api.entries({ order: "ascending" }, 20, undefined, ctx)).items.find(
        (e) => inputAuthor(e),
      );
      if (!first || firstName(said(first) ?? "") !== current) return;
      state.lastAutoTitle = current;
    }
    if (state.lastAutoTitle !== current) {
      state.mode = "paused_manual";
      return save();
    }
  }
  save();
  if (!manual && !resolveAutoRetitleStatus(settings.refreshTurns, turns, current, state).reason)
    return;
  const trigger = manual ? "manual" : state.lastTrigger ? "periodic" : "initial";
  const available = await api.models.getAvailable();
  const model =
    available.find((m) => `${m.provider}/${m.id}` === settings.model) ??
    (choice && api.models.getModel(choice.provider, choice.model));
  if (!model) return;
  const recent = (
    await api.entries({ order: "descending" }, 100, undefined, ctx)
  ).items.toReversed();
  const lines = recent.flatMap((entry) => {
    const message = entry.model?.[0];
    const user = said(entry);
    if (user && !titleCommand(user)) return [`User: ${user.slice(0, 1500)}`];
    if (message?.role !== "assistant" || (manual && entry.id === answer.id)) return [];
    return message.content.flatMap((p) =>
      p.type === "text" ? [`Assistant: ${p.text.slice(0, 1500)}`] : [],
    );
  });
  if (!lines.length) return;
  const { systemPrompt, userPrompt } = titlePrompts(
    {
      cwd: undefined,
      currentTitle: current,
      conversationText: lines.slice(-12).join("\n"),
      userTurnCount: turns,
      assistantTurnCount: turns,
    },
    trigger,
    settings.prompt,
  );
  const timestamp = api.now();
  const result = await api.models.completeSimple(
    model,
    {
      messages: [
        { role: "system", content: systemPrompt, timestamp },
        { role: "user", content: userPrompt, timestamp },
      ],
    },
    {
      maxTokens: settings.tokenBudget,
      signal: AbortSignal.timeout(settings.timeoutMs),
      ...(settings.thinkingLevel && settings.thinkingLevel !== "off"
        ? { reasoning: settings.thinkingLevel }
        : {}),
    },
  );
  const raw = result.content
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();
  const name = normalizeGeneratedAutoTitle(raw);
  if (result.stopReason !== "stop" || !name || /[\r\n]/.test(raw) || raw.length > 80) return;
  if (here.info.value.name !== current || read()?.turns !== turns) return;
  await chord((scope) => rename.setName({ name }, scope), ctx);
  Object.assign(
    state,
    createAutoTitleState({
      lastAutoTitle: name,
      lastAppliedUserTurnCount: turns,
      lastTrigger: trigger,
    }),
  );
  save();
}
