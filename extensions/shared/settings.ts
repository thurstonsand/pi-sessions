import os from "node:os";
import path from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";
import { getAgentDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import type { KeyId } from "@earendil-works/pi-tui";
import { type Static, Type } from "typebox";
import { type ModelSelection, parseModelSelection } from "./model.ts";
import {
  AutoTitleConfig,
  resolveAgentModelSettings,
  resolveAutoTitleSettings,
} from "./title-settings.ts";
import { parseTypeBoxValue } from "./typebox.ts";

export {
  DEFAULT_AUTO_TITLE_PROMPT,
  DEFAULT_AUTO_TITLE_REFRESH_TURNS,
  DEFAULT_AUTO_TITLE_TIMEOUT_SECONDS,
  DEFAULT_AUTO_TITLE_TOKEN_BUDGET,
} from "./title-settings.ts";

const SESSION_FILE_SETTINGS_SCHEMA = Type.Object({
  messaging: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
    }),
  ),
  subagents: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
      maxDepth: Type.Optional(Type.Integer({ minimum: 0 })),
      contextLimit: Type.Optional(Type.Integer({ minimum: 1 })),
      agentsDir: Type.Optional(Type.String()),
    }),
  ),
  handoff: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
      pickerShortcut: Type.Optional(Type.String()),
      persistRuns: Type.Optional(Type.Boolean()),
      model: Type.Optional(Type.String()),
      thinkingLevel: Type.Optional(Type.String()),
      roster: Type.Optional(Type.Array(Type.String())),
      deferred: Type.Optional(
        Type.Object({
          enable: Type.Optional(Type.Boolean()),
          copyToClipboard: Type.Optional(Type.Boolean()),
        }),
      ),
    }),
  ),
  search: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
    }),
  ),
  index: Type.Optional(
    Type.Object({
      dir: Type.Optional(Type.String()),
    }),
  ),
  autoTitle: Type.Optional(Type.Unsafe<AutoTitleConfig>(AutoTitleConfig)),
  recall: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
      model: Type.Optional(Type.String()),
      thinkingLevel: Type.Optional(Type.String()),
      persistRuns: Type.Optional(Type.Boolean()),
    }),
  ),
  hooks: Type.Optional(
    Type.Object({
      enable: Type.Optional(Type.Boolean()),
    }),
  ),
});
const ROOT_SETTINGS_SCHEMA = Type.Object({
  sessions: Type.Optional(SESSION_FILE_SETTINGS_SCHEMA),
});

export interface AgentModelSettings {
  model?: string | undefined;
  thinkingLevel?: ThinkingLevel | undefined;
}

export interface AutoTitleSettings extends AgentModelSettings {
  refreshTurns: number;
  timeoutMs: number;
  tokenBudget: number;
  prompt: string;
  persistRuns: boolean;
}

export interface RecallSettings extends AgentModelSettings {
  persistRuns: boolean;
}

export interface HandoffSettings extends AgentModelSettings {
  pickerShortcut: KeyId;
  persistRuns: boolean;
  /** Patterns naming the models a handoff may launch a child on. Empty means unrestricted. */
  roster: readonly ModelSelection[];
  deferred: {
    enable: boolean;
    copyToClipboard: boolean;
  };
}

export interface FeatureToggles {
  messaging: boolean;
  subagents: boolean;
  handoff: boolean;
  search: boolean;
  recall: boolean;
  autoTitle: boolean;
  hooks: boolean;
}

export interface SessionSettings {
  features: FeatureToggles;
  subagents: {
    maxDepth: number;
    /** Effective context window for a subagent, when smaller than its model's. */
    contextLimit?: number;
    /** Where agent profiles for subagent launches live. */
    agentsDir: string;
  };
  handoff: HandoffSettings;
  index: {
    path: string;
  };
  autoTitle: AutoTitleSettings;
  recall: RecallSettings;
}

type SessionFileSettings = Static<typeof SESSION_FILE_SETTINGS_SCHEMA>;

export function getDefaultIndexDir(): string {
  return path.join(getAgentDir(), "pi-sessions");
}

export function getSessionMessagingDir(): string {
  return (
    process.env.PI_SESSIONS_MESSAGING_DIR ?? path.join(getAgentDir(), "pi-sessions", "messaging")
  );
}

export function getDefaultAgentsDir(): string {
  return path.join(getAgentDir(), "agents");
}

export function getDefaultIndexPath(): string {
  return path.join(getDefaultIndexDir(), "index.sqlite");
}

export function getDefaultSessionRecallRunsDir(): string {
  return path.join(getDefaultIndexDir(), "session-recall");
}

export function getDefaultHandoffRunsDir(): string {
  return path.join(getDefaultIndexDir(), "session-handoff");
}

export function getDefaultAutoTitleRunsDir(): string {
  return path.join(getDefaultIndexDir(), "session-auto-title");
}

function expandHome(rawPath: string): string {
  if (rawPath === "~") {
    return os.homedir();
  }

  if (rawPath.startsWith(`~${path.sep}`) || rawPath.startsWith("~/")) {
    return path.join(os.homedir(), rawPath.slice(2));
  }

  return rawPath;
}

function normalizeDir(value: string | undefined, defaultDir: string, key: string): string {
  if (value === undefined) {
    return defaultDir;
  }

  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return defaultDir;
  }

  const expanded = expandHome(trimmed);
  if (!path.isAbsolute(expanded)) {
    throw new Error(`${key} must be an absolute path or start with "~/".`);
  }

  return path.normalize(expanded);
}

function normalizePickerShortcut(value: string | undefined): KeyId {
  const trimmed = value?.trim();
  return (trimmed ? trimmed : "alt+o") as KeyId;
}

function normalizeRoster(value: readonly string[] | undefined): readonly ModelSelection[] {
  return (value ?? [])
    .map((pattern) => pattern.trim())
    .filter(Boolean)
    .map((pattern) => {
      try {
        return parseModelSelection(pattern);
      } catch (error) {
        throw new Error(`Invalid sessions.handoff.roster entry: ${(error as Error).message}`);
      }
    });
}

/**
 * pi's merged view: project `.pi/settings.json` deep-merged over the global file.
 * Extensions load before `pi.getSettings()` is bound, and the trust decision it
 * honors is not visible at load time, so project settings apply regardless of trust.
 */
function loadSessionFileSettings(): SessionFileSettings {
  const mergedSettings = SettingsManager.create(process.cwd()).getSettings();
  const parsed = parseTypeBoxValue(ROOT_SETTINGS_SCHEMA, mergedSettings, "Invalid settings");
  return parsed.sessions ?? {};
}

function resolveFeatureToggles(value: SessionFileSettings): FeatureToggles {
  return {
    messaging: value.messaging?.enable ?? true,
    subagents: value.subagents?.enable ?? true,
    handoff: value.handoff?.enable ?? true,
    search: value.search?.enable ?? true,
    recall: value.recall?.enable ?? true,
    autoTitle: value.autoTitle?.enable ?? true,
    hooks: value.hooks?.enable ?? true,
  };
}

function resolveSessionSettings(fileSettings: SessionFileSettings): SessionSettings {
  const indexDir = normalizeDir(
    fileSettings.index?.dir,
    getDefaultIndexDir(),
    "sessions.index.dir",
  );

  return {
    features: resolveFeatureToggles(fileSettings),
    subagents: {
      maxDepth: fileSettings.subagents?.maxDepth ?? 2,
      ...(fileSettings.subagents?.contextLimit === undefined
        ? {}
        : { contextLimit: fileSettings.subagents.contextLimit }),
      agentsDir: normalizeDir(
        fileSettings.subagents?.agentsDir,
        getDefaultAgentsDir(),
        "sessions.subagents.agentsDir",
      ),
    },
    handoff: {
      ...resolveAgentModelSettings(fileSettings.handoff),
      pickerShortcut: normalizePickerShortcut(fileSettings.handoff?.pickerShortcut),
      persistRuns: fileSettings.handoff?.persistRuns ?? false,
      roster: normalizeRoster(fileSettings.handoff?.roster),
      deferred: {
        enable: fileSettings.handoff?.deferred?.enable ?? true,
        copyToClipboard: fileSettings.handoff?.deferred?.copyToClipboard ?? true,
      },
    },
    index: {
      path: path.join(indexDir, "index.sqlite"),
    },
    autoTitle: resolveAutoTitleSettings(fileSettings.autoTitle),
    recall: {
      ...resolveAgentModelSettings(fileSettings.recall),
      persistRuns: fileSettings.recall?.persistRuns ?? false,
    },
  };
}

export function loadSettings(): SessionSettings {
  return resolveSessionSettings(loadSessionFileSettings());
}

/** pi's own compaction knobs, resolved rather than pi's all-optional `CompactionSettings`. */
export interface CompactionThresholdSettings {
  enabled: boolean;
  reserveTokens: number;
  keepRecentTokens: number;
}

/**
 * Read fresh so live settings edits apply mid-session, as they do for pi itself.
 * Takes the session's cwd rather than the process's, since compaction merges the
 * project's settings over the global ones.
 */
export function readCompactionSettings(cwd: string): CompactionThresholdSettings {
  return SettingsManager.create(cwd).getCompactionSettings();
}
