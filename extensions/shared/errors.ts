import type { AgentMessage } from "@earendil-works/pi-agent-core";

export function formatError(error: unknown): string {
  return error instanceof Error && error.message.trim() ? error.message : String(error);
}

export function findProviderError(messages: readonly AgentMessage[]): string | undefined {
  const lastAssistant = messages.findLast((message) => message.role === "assistant");
  if (lastAssistant?.role !== "assistant" || lastAssistant.stopReason !== "error") {
    return undefined;
  }
  return lastAssistant.errorMessage || "the provider returned an error.";
}
