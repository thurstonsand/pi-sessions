import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  type Api,
  type Context,
  type KindName,
  type Model,
  reportError,
  type TableItem,
  withTicks,
} from "@earendil-works/pi-roam/v1";
import { inputAuthor, type ModelChoice, saidParts } from "@earendil-works/pi-roam/v1/harness";
import { SessionModels } from "@earendil-works/pi-roam/v1/providers";
import {
  chord,
  createModels,
  type EntryRecord,
  type RunEndApi,
  type WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker";
import type { Holding } from "@earendil-works/pi-roam/v1/worker/harness";
import type { ModelProviderRequests } from "@earendil-works/pi-roam/v1/worker/providers";
import { Type } from "typebox";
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
import { autoTrigger } from "./title-policy.ts";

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

type Providers = ReadonlyMap<KindName, TableItem<ModelProviderRequests>>;

// Roam loads only chat models selected by a conversation. Fetch a title-only model
// from the session's catalog and use the held provider's authorization for this call.
async function titleModel(
  runtime: WorkerRuntime,
  holding: Holding,
  providers: Providers,
  models: RunEndApi["models"],
  configured: string,
  ctx: Context,
) {
  const exact = models.getModels().find((m) => `${m.provider}/${m.id}` === configured);
  if (exact) return { models, model: exact };
  const target = /^(?:anthropic|doppelclaude)\/(.+)$/.exec(configured)?.[1];
  if (!target) return;
  const held = Array.from(holding.things.values())
    .flat()
    .find((item) => item.kind === "thurstonsand.doppelclaude.models" && item.granted.has("use"));
  if (!held) return;
  const provider = models.getProvider(held.thing);
  const code = providers.get(held.kind)?.value;
  if (!provider || !code) return;
  return runtime.host.root(async (root) => {
    const catalog = withTicks(
      await root.get(SessionModels, { workspace: runtime.session, agents: "own" }),
      "worker",
    );
    if (!catalog) return;
    const row = (await catalog.list({}, root)).find((r) => r.provider === held.thing);
    const offered = row?.models.find((m) => m.model === target);
    if (!row || !offered) return;
    const model = (await catalog.definition(
      { provider: row.provider, model: offered.model },
      root,
    )) as Model<Api>;
    const isolated = createModels();
    isolated.setProvider({ ...(await code.load()), auth: provider.auth, getModels: () => [model] });
    return { models: isolated, model };
  }, ctx);
}

export async function retitle(
  runtime: WorkerRuntime,
  holding: Holding,
  providers: Providers,
  choice: ModelChoice | null,
  input: EntryRecord,
  answer: EntryRecord,
  api: RunEndApi,
  ctx: Context,
) {
  const { here } = holding;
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
  const path = join(runtime.dir, "pi-sessions-title.json");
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
  const trigger = manual ? "manual" : autoTrigger(settings.refreshTurns, turns, current, state);
  if (!trigger) return;
  const fail = (reason: string) =>
    reportError(`pi-sessions: ${runtime.session}: ${trigger} title failed`, reason, ctx);
  const selected = settings.model
    ? await titleModel(runtime, holding, providers, api.models, settings.model, ctx).catch(
        () => undefined,
      )
    : { models: api.models, model: choice && api.models.getModel(choice.provider, choice.model) };
  if (!selected?.model) return fail(`model unavailable: ${settings.model ?? "session model"}`);
  const { models, model } = selected;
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
  if (!lines.length) return fail("no conversation text");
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
  const route = `${model.api}/${model.id}`;
  const result = await models
    .completeSimple(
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
    )
    .catch(() => fail(`${route}: request failed`));
  if (!result) return;
  if (result.stopReason !== "stop") return fail(`${route}: stop reason ${result.stopReason}`);
  const raw = result.content
    .flatMap((p) => (p.type === "text" ? [p.text] : []))
    .join("\n")
    .trim();
  const name = normalizeGeneratedAutoTitle(raw);
  if (!name) return fail(`${route}: empty title`);
  if (/[\r\n]/.test(raw)) return fail(`${route}: multiline title`);
  if (raw.length > 80) return fail(`${route}: ${raw.length} characters exceeds 80`);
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
