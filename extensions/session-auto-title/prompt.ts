import type { AutoTitleContext } from "./context.ts";
import type { AutoTitleTrigger } from "./state.ts";

export function titlePrompts(
  context: Omit<AutoTitleContext, "sessionId">,
  trigger: AutoTitleTrigger,
  prompt: string,
) {
  const preserve = trigger === "periodic" && context.currentTitle?.trim();
  const systemPrompt = preserve
    ? `${prompt}\n\nPreserve the current title unless the conversation has meaningfully shifted.`
    : prompt;
  const sections = ["Generate the title from this session context.", "<session_context>"];
  if (context.cwd) sections.push(`<cwd>${context.cwd}</cwd>`);
  sections.push(
    `<counts>\nuser_turns: ${context.userTurnCount}\nassistant_turns: ${context.assistantTurnCount}\n</counts>`,
  );
  if (preserve) sections.push(`<current_title>${context.currentTitle}</current_title>`);
  sections.push(`<conversation>\n${context.conversationText || "(none)"}\n</conversation>`);
  sections.push("</session_context>");
  sections.push(`<title_instructions>\n${systemPrompt}\n</title_instructions>`);
  return { systemPrompt, userPrompt: sections.join("\n\n") };
}

export function normalizeGeneratedAutoTitle(value: string): string | undefined {
  const collapsed = value
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/g, "")
    .trim();
  return collapsed.slice(0, 80).trim() || undefined;
}
