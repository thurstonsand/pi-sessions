import type {
  ExtensionContext,
  ExtensionUIContext,
  KeybindingsManager,
  Theme,
} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  matchesKey,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {
  type LegendHit,
  type LegendItem,
  LegendPointer,
  layoutLegend,
  legendHitAt,
} from "../shared/legend.ts";
import { isTuiMode } from "../shared/pi-mode.ts";
import { renderStrongModal } from "./strong-modal.ts";

const PREVIEW_TIMEOUT_MS = 8_000;
const PREVIEW_BODY_LINE_LIMIT = 16;

type ReviewAction = "accept" | "edit" | "cancel";

export type HandoffReviewResult =
  | { action: "send"; prompt: string }
  | { action: "prefill"; prompt: string }
  | { action: "cancel" };

interface TimerHandle {
  stop(): void;
}

interface PreviewClock {
  now(): number;
  setInterval(callback: () => void, delayMs: number): TimerHandle;
}

const defaultPreviewClock: PreviewClock = {
  now() {
    return Date.now();
  },
  setInterval(callback, delayMs) {
    const timer = globalThis.setInterval(callback, delayMs);
    return {
      stop() {
        globalThis.clearInterval(timer);
      },
    };
  },
};

export interface HandoffPreviewOptions {
  timeoutMs?: number;
  clock?: PreviewClock;
}

export class HandoffPreviewComponent implements Component {
  private readonly draft: string;
  private readonly theme: Theme;
  private readonly onDone: (action: ReviewAction) => void;
  private readonly requestRender: () => void;
  private readonly deadlineAt: number;
  private readonly clock: PreviewClock;
  private readonly intervalHandle: TimerHandle;
  private isDone = false;
  private isTimerActive = true;
  private scrollOffset = 0;
  private previewWidth = 80;
  private legendRows = new Map<number, LegendHit[]>();
  private readonly legendPointer = new LegendPointer(() => this.requestRender());

  public constructor(
    draft: string,
    theme: Theme,
    private readonly keybindings: KeybindingsManager,
    requestRender: () => void,
    onDone: (action: ReviewAction) => void,
    options: HandoffPreviewOptions = {},
  ) {
    this.draft = draft;
    this.theme = theme;
    this.requestRender = requestRender;
    this.onDone = onDone;
    this.clock = options.clock ?? defaultPreviewClock;
    this.deadlineAt = this.clock.now() + (options.timeoutMs ?? PREVIEW_TIMEOUT_MS);
    this.intervalHandle = this.clock.setInterval(() => {
      if (this.isDone) {
        return;
      }

      if (!this.isTimerActive) {
        return;
      }

      if (this.clock.now() >= this.deadlineAt) {
        this.finish("accept");
        return;
      }

      this.requestRender();
    }, 200);
  }

  public handleInput(data: string): void {
    if (this.keybindings.matches(data, "tui.select.confirm")) {
      this.finish("accept");
      return;
    }

    if (this.keybindings.matches(data, "tui.select.cancel")) {
      this.finish("cancel");
      return;
    }

    if (this.keybindings.matches(data, "tui.select.down")) {
      this.disableTimer();
      this.scrollBy(1);
      return;
    }

    if (this.keybindings.matches(data, "tui.select.up")) {
      this.disableTimer();
      this.scrollBy(-1);
      return;
    }

    if (matchesKey(data, "e")) this.finish("edit");
  }

  public handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const hit =
      event.type === "press" && !this.isDone
        ? legendHitAt(this.legendRows.get(event.y) ?? [], event.x - 2)
        : undefined;
    const legend = this.legendPointer.handleMouse(event, hit);
    if (legend) {
      if (event.type === "press") this.disableTimer();
      return legend;
    }
    if (event.type === "wheel" && event.wheelDelta && !this.isDone) {
      this.disableTimer();
      this.scrollBy(event.wheelDelta);
      return { handled: true };
    }
    return undefined;
  }

  public render(width: number): string[] {
    this.legendRows.clear();
    const modalWidth = Math.max(24, width - 4);
    const promptBoxWidth = Math.max(20, modalWidth - 4);
    this.previewWidth = Math.max(16, promptBoxWidth - 4);

    const promptLines = renderPromptSection(
      this.buildPreviewLines(this.previewWidth),
      promptBoxWidth,
      this.theme,
    );

    const contentLines = [
      this.getTitleLine(),
      "",
      this.renderKeymapLine(
        3,
        width,
        {
          key: this.keybindings.getKeys("tui.select.confirm").join("/"),
          description: "start session",
          run: () => this.finish("accept"),
        },
        {
          key: this.keybindings.getKeys("tui.select.cancel").join("/"),
          description: "cancel",
          run: () => this.finish("cancel"),
        },
      ),
      this.renderKeymapLine(
        4,
        width,
        { key: "e", description: "edit prompt", run: () => this.finish("edit") },
        {
          key: [
            ...this.keybindings.getKeys("tui.select.up"),
            ...this.keybindings.getKeys("tui.select.down"),
          ].join("/"),
          description: "scroll",
        },
      ),
      "",
      ...promptLines,
    ];

    return renderStrongModal(contentLines, width, this.theme);
  }

  private renderKeymapLine(
    row: number,
    width: number,
    left: LegendItem,
    right: LegendItem,
  ): string {
    const legend = layoutLegend(this.theme, [left, right], {
      width: Math.max(20, width - 4),
      pressedId: this.legendPointer.pressedId,
      separator: " ".repeat(Math.max(0, 27 - visibleWidth(`${left.key} ${left.description}`))),
    });
    this.legendRows.set(row, legend.hits);
    return legend.text;
  }

  public invalidate(): void {}

  public stop(): void {
    this.intervalHandle.stop();
  }

  private buildPreviewLines(width: number): string[] {
    const wrappedLines = wrapTextWithAnsi(this.draft, Math.max(20, width));
    const maxOffset = Math.max(0, wrappedLines.length - PREVIEW_BODY_LINE_LIMIT);
    this.scrollOffset = Math.min(this.scrollOffset, maxOffset);

    return wrappedLines
      .slice(this.scrollOffset, this.scrollOffset + PREVIEW_BODY_LINE_LIMIT)
      .map((line) => truncateToWidth(line, width));
  }

  private finish(action: ReviewAction): void {
    if (this.isDone) {
      return;
    }

    this.isDone = true;
    this.intervalHandle.stop();
    this.onDone(action);
  }

  private scrollBy(delta: number): void {
    const wrappedLines = wrapTextWithAnsi(this.draft, Math.max(20, this.previewWidth));
    const maxOffset = Math.max(0, wrappedLines.length - PREVIEW_BODY_LINE_LIMIT);
    const nextOffset = Math.max(0, Math.min(maxOffset, this.scrollOffset + delta));
    if (nextOffset !== this.scrollOffset) {
      this.scrollOffset = nextOffset;
      this.requestRender();
    }
  }

  private disableTimer(): void {
    if (!this.isTimerActive) {
      return;
    }

    this.isTimerActive = false;
    this.requestRender();
  }

  private getTitleLine(): string {
    const title = this.theme.fg("accent", this.theme.bold("Handoff preview"));
    if (!this.isTimerActive) {
      return title;
    }

    return `${title}${this.theme.fg("dim", ` (autostart in ${this.getRemainingSeconds()}s)`)}`;
  }

  private getRemainingSeconds(): number {
    const remainingMs = Math.max(0, this.deadlineAt - this.clock.now());
    return Math.ceil(remainingMs / 1_000);
  }
}

function renderPromptSection(lines: string[], width: number, _theme: Theme): string[] {
  const innerWidth = Math.max(16, width - 4);
  const line = (left: string, text: string, right: string) => {
    const truncated = truncateToWidth(text, innerWidth, "…", true);
    const padding = Math.max(0, innerWidth - visibleWidth(truncated));
    return `${left} ${truncated}${" ".repeat(padding)} ${right}`;
  };

  return [
    `┌${"─".repeat(innerWidth + 2)}┐`,
    ...lines.map((text) => line("│", text, "│")),
    `└${"─".repeat(innerWidth + 2)}┘`,
  ];
}

export async function reviewHandoffDraftForSend(
  ctx: Pick<ExtensionContext, "ui" | "mode">,
  draft: string,
): Promise<HandoffReviewResult> {
  const { ui } = ctx;
  const action = isTuiMode(ctx)
    ? await runPreviewGate(ui, draft)
    : await selectPreviewAction(ui, draft);
  if (action === "cancel") {
    return { action: "prefill", prompt: draft };
  }

  if (action === "accept") {
    return { action: "send", prompt: draft };
  }

  const editedDraft = await ui.editor("Edit handoff prompt", draft);
  if (!editedDraft?.trim()) {
    return { action: "prefill", prompt: draft };
  }

  return { action: "send", prompt: editedDraft };
}

const PREVIEW_OPTIONS = {
  accept: "Start session",
  edit: "Edit prompt",
  cancel: "Put prompt in editor",
} as const satisfies Record<ReviewAction, string>;

// Pi resolves an expired dialog the same way as a dismissed one, so a deadline owned
// here tells the TUI-style autostart apart from an early dismissal.
async function selectPreviewAction(ui: ExtensionUIContext, draft: string): Promise<ReviewAction> {
  let expired = false;
  const deadline = setTimeout(() => {
    expired = true;
  }, PREVIEW_TIMEOUT_MS);
  const title = [
    "**Handoff preview**",
    "",
    `Starts automatically in ${PREVIEW_TIMEOUT_MS / 1_000}s.`,
    "",
    draft,
  ].join("\n");
  const choice = await ui
    .select(title, Object.values(PREVIEW_OPTIONS), { timeout: PREVIEW_TIMEOUT_MS })
    .finally(() => clearTimeout(deadline));
  const action = (Object.keys(PREVIEW_OPTIONS) as ReviewAction[]).find(
    (key) => PREVIEW_OPTIONS[key] === choice,
  );
  return action ?? (expired ? "accept" : "cancel");
}

async function runPreviewGate(ui: ExtensionUIContext, draft: string): Promise<ReviewAction> {
  return ui.custom<ReviewAction>(
    (tui, theme, keybindings, done) =>
      new HandoffPreviewComponent(draft, theme, keybindings, () => tui.requestRender(), done),
    {
      overlay: true,
      overlayOptions: {
        anchor: "center",
        width: "80%",
        maxHeight: "80%",
        margin: 2,
      },
    },
  );
}
