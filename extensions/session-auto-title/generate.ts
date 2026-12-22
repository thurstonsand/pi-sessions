import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, Model, TextContent, UserMessage } from "@earendil-works/pi-ai";
import type { ModelRegistry } from "@earendil-works/pi-coding-agent";
import type { AutoTitleContext } from "./context.ts";
import { normalizeGeneratedAutoTitle, titlePrompts } from "./prompt.ts";
import { type AutoTitleRun, startAutoTitleRun } from "./runs.ts";
import type { AutoTitleTrigger } from "./state.ts";

export interface AutoTitleFailure {
  at: string;
  trigger: AutoTitleTrigger;
  model: string;
  message: string;
}

export interface AutoTitleGeneration {
  systemPrompt: string;
  timeoutMs: number;
  tokenBudget: number;
  thinkingLevel: ThinkingLevel | undefined;
  persistRuns: boolean;
}

export type AutoTitleGenerationResult =
  | {
      ok: true;
      title: string;
    }
  | {
      ok: false;
      failure: AutoTitleFailure;
    };

export async function generateAutoTitle(
  modelRegistry: ModelRegistry,
  model: Model<Api>,
  context: AutoTitleContext,
  trigger: AutoTitleTrigger,
  generation: AutoTitleGeneration,
): Promise<AutoTitleGenerationResult> {
  if (!context.conversationText) {
    return {
      ok: false,
      failure: createAutoTitleFailure(
        trigger,
        model,
        "No conversation available for auto-title generation.",
      ),
    };
  }

  const { systemPrompt: resolvedSystemPrompt, userPrompt } = titlePrompts(
    context,
    trigger,
    generation.systemPrompt,
  );
  const message: UserMessage = {
    role: "user",
    content: [{ type: "text", text: userPrompt }],
    timestamp: Date.now(),
  };

  const abortController = new AbortController();
  const timeoutId = setTimeout(() => abortController.abort(), generation.timeoutMs);
  const thinkingLevel = generation.thinkingLevel;
  const run = generation.persistRuns
    ? startAutoTitleRun({
        cwd: context.cwd ?? process.cwd(),
        model,
        trigger,
        systemPrompt: resolvedSystemPrompt,
        tokenBudget: generation.tokenBudget,
        thinkingLevel,
        message,
      })
    : undefined;

  try {
    const response = await modelRegistry
      .streamSimple(
        model,
        {
          systemPrompt: resolvedSystemPrompt,
          messages: [message],
        },
        {
          maxTokens: generation.tokenBudget,
          ...(thinkingLevel && thinkingLevel !== "off" ? { reasoning: thinkingLevel } : {}),
          signal: abortController.signal,
          cacheRetention: "none",
          sessionId: context.sessionId,
        },
      )
      .result();
    run?.recordResponse(response);

    if (response.stopReason === "error" || response.stopReason === "aborted") {
      const fallbackMessage =
        response.stopReason === "aborted" ? "Request was aborted." : "Provider returned an error.";
      return failGeneration(run, trigger, model, response.errorMessage || fallbackMessage);
    }

    const normalizedTitle = normalizeGeneratedAutoTitle(extractResponseText(response.content));
    if (!normalizedTitle) {
      return failGeneration(
        run,
        trigger,
        model,
        describeEmptyTitle(response.stopReason === "length", generation.tokenBudget),
      );
    }

    return {
      ok: true,
      title: normalizedTitle,
    };
  } catch (error) {
    return failGeneration(run, trigger, model, extractErrorMessage(error));
  } finally {
    clearTimeout(timeoutId);
  }
}

export function createAutoTitleFailure(
  trigger: AutoTitleTrigger,
  model: Model<Api> | undefined,
  message: string,
): AutoTitleFailure {
  return {
    at: new Date().toISOString(),
    trigger,
    model: formatModelLabel(model),
    message,
  };
}

function failGeneration(
  run: AutoTitleRun | undefined,
  trigger: AutoTitleTrigger,
  model: Model<Api>,
  message: string,
): AutoTitleGenerationResult {
  run?.recordFailure(message);
  return {
    ok: false,
    failure: createAutoTitleFailure(trigger, model, message),
  };
}

function describeEmptyTitle(hitTokenBudget: boolean, tokenBudget: number): string {
  if (!hitTokenBudget) {
    return "Model returned an empty title.";
  }

  return `Model spent its ${tokenBudget}-token budget without producing a title. Raise sessions.autoTitle.tokenBudget if the model reasons before answering.`;
}

function extractResponseText(content: unknown[]): string {
  return content
    .filter(
      (part): part is TextContent =>
        isObject(part) && part.type === "text" && typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n");
}

function formatModelLabel(model: Model<Api> | undefined): string {
  if (!model) {
    return "(no model resolved)";
  }

  return `${model.provider}/${model.id}`;
}

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }

  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }

  return "Unknown provider error.";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
