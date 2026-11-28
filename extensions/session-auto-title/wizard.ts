import type { Api, Model } from "@earendil-works/pi-ai";
import {
  copyToClipboard,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type KeybindingsManager,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import type { Focusable, TUI, TuiMouseEvent, TuiMouseEventResult } from "@earendil-works/pi-tui";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { LegendPointer } from "../shared/legend.ts";
import type { RetitleCommandOutcome, RetitleMode, RetitleScope } from "./command.ts";
import type { AutoRetitleStatus, SessionAutoTitleController } from "./controller.ts";
import type { AutoTitleFailure, AutoTitleGeneration } from "./generate.ts";
import {
  buildBulkRetitleMessage,
  buildRetitleScopeScan,
  buildScopeScanMessage,
  formatScopeLocation,
  getEligibleSessions,
  notifyBulkRetitleResult,
  type RetitleScopeScan,
  runBulkRetitle,
  runRetitlePlan,
  type StoredSessionTitleModel,
} from "./retitle.ts";

export interface RetitleWizardOptions {
  initialInvocation?: {
    scope: Exclude<RetitleScope, "this">;
    mode: RetitleMode;
  };
}

type RetitleWizardStep =
  | { kind: "scope" }
  | { kind: "scan"; scope: Exclude<RetitleScope, "this"> }
  | {
      kind: "empty";
      scan: RetitleScopeScan;
      mode?: RetitleMode;
    }
  | {
      kind: "confirm-mode";
      scan: RetitleScopeScan;
    }
  | {
      kind: "warning";
      scan: RetitleScopeScan;
    }
  | {
      kind: "running";
      message: string;
    };

export async function showRetitleWizard(
  pi: ExtensionAPI,
  controller: SessionAutoTitleController,
  ctx: ExtensionCommandContext,
  model: Model<Api> | undefined,
  storedTitleModel: StoredSessionTitleModel,
  getSessionEpoch: () => number,
  generation: AutoTitleGeneration,
  options?: RetitleWizardOptions,
): Promise<RetitleCommandOutcome> {
  return ctx.ui.custom<RetitleCommandOutcome>(
    (tui, theme, keybindings, done) =>
      new RetitleWizardPanel(
        tui,
        theme,
        keybindings,
        pi,
        controller,
        ctx,
        model,
        storedTitleModel,
        getSessionEpoch,
        generation,
        done,
        options,
      ),
    {
      overlay: true,
      overlayOptions: {
        anchor: "center",
        width: 88,
        margin: 1,
      },
    },
  );
}

class RetitleWizardPanel implements Focusable {
  focused = false;

  private mouseTargets: Array<{
    id: string;
    row: number;
    start: number;
    end: number;
    select: (() => void) | undefined;
    run: () => void;
  }> = [];
  private readonly pointer: LegendPointer;
  private pressedStep: RetitleWizardStep | undefined;
  private selectedIndex = 0;
  private step: RetitleWizardStep;

  constructor(
    private readonly tui: TUI,
    private readonly theme: Theme,
    private readonly keybindings: KeybindingsManager,
    private readonly pi: ExtensionAPI,
    private readonly controller: SessionAutoTitleController,
    private readonly ctx: ExtensionCommandContext,
    private readonly model: Model<Api> | undefined,
    private readonly storedTitleModel: StoredSessionTitleModel,
    private readonly getSessionEpoch: () => number,
    private readonly generation: AutoTitleGeneration,
    private readonly done: (result: RetitleCommandOutcome) => void,
    options?: RetitleWizardOptions,
  ) {
    this.pointer = new LegendPointer(() => this.requestRender());
    this.step = options?.initialInvocation
      ? { kind: "scan", scope: options.initialInvocation.scope }
      : { kind: "scope" };

    if (options?.initialInvocation) {
      void this.scanScope(options.initialInvocation.scope, options.initialInvocation.mode);
    }
  }

  invalidate(): void {}

  handleInput(data: string): void {
    if (this.keybindings.matches(data, "tui.select.cancel")) {
      this.done("cancelled");
      return;
    }

    switch (this.step.kind) {
      case "scope":
        this.handleScopeInput(data);
        return;
      case "confirm-mode":
        this.handleConfirmModeInput(data);
        return;
      case "warning":
        if (this.keybindings.matches(data, "tui.select.confirm")) {
          void this.runBulkRetitle(this.step.scan, "all");
        }
        return;
      case "empty":
        if (this.keybindings.matches(data, "tui.select.confirm")) {
          this.done("success");
        }
        return;
      case "scan":
      case "running":
        return;
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const target = this.mouseTargets.find(
      (target) => target.row === event.y && event.x >= target.start && event.x < target.end,
    );
    const result = this.pointer.handleMouse(event, target);
    if (event.type === "press") {
      this.pressedStep = this.step;
      if (result?.handled) target?.select?.();
    }
    if (result) return result;
    if (event.type === "wheel" && this.step.kind === "scope" && event.wheelDelta) {
      this.selectedIndex = Math.max(0, Math.min(2, this.selectedIndex + event.wheelDelta));
      this.requestRender();
      return { handled: true };
    }
    return undefined;
  }

  render(width: number): string[] {
    this.mouseTargets = [];
    const innerWidth = Math.max(1, width - 2);
    const lines: string[] = [this.theme.fg("border", `╭${"─".repeat(innerWidth)}╮`)];

    switch (this.step.kind) {
      case "scope":
        this.renderScopeStep(lines, innerWidth);
        break;
      case "scan":
        this.renderScanStep(lines, innerWidth, this.step.scope);
        break;
      case "empty":
        this.renderEmptyStep(lines, innerWidth, this.step.scan, this.step.mode);
        break;
      case "confirm-mode":
        this.renderConfirmModeStep(lines, innerWidth, this.step.scan);
        break;
      case "warning":
        this.renderWarningStep(lines, innerWidth, this.step.scan);
        break;
      case "running":
        this.renderRunningStep(lines, innerWidth, this.step.message);
        break;
    }

    lines.push(this.theme.fg("border", `╰${"─".repeat(innerWidth)}╯`));
    return lines;
  }

  private handleScopeInput(data: string): void {
    const options: RetitleScope[] = ["this", "folder", "global"];
    if (this.keybindings.matches(data, "tui.select.up")) {
      this.selectedIndex = Math.max(0, this.selectedIndex - 1);
      this.requestRender();
      return;
    }

    if (this.keybindings.matches(data, "tui.select.down")) {
      this.selectedIndex = Math.min(options.length - 1, this.selectedIndex + 1);
      this.requestRender();
      return;
    }

    if (this.keybindings.matches(data, "tui.select.confirm")) {
      const selected = options[this.selectedIndex];
      if (selected) this.chooseScope(selected);
      return;
    }

    if ((data === "y" || data === "Y") && this.controller.getLastFailure(this.ctx)) {
      void this.copyLastFailure();
      return;
    }

    if (data === "t" || data === "T") {
      void this.runCurrentSessionRetitle();
      return;
    }

    if (data === "f" || data === "F") {
      void this.scanScope("folder");
      return;
    }

    if (data === "p" || data === "P") {
      void this.scanScope("global");
    }
  }

  private chooseScope(scope: RetitleScope): void {
    if (scope === "this") void this.runCurrentSessionRetitle();
    else void this.scanScope(scope);
  }

  private handleConfirmModeInput(data: string): void {
    // RetitleWizardStep uses anonymous inline members; Extract narrows to the correct variant
    const { scan } = this.step as Extract<RetitleWizardStep, { kind: "confirm-mode" }>;

    if (this.keybindings.matches(data, "tui.select.confirm")) {
      void this.runBulkRetitle(scan, "backfill");
      return;
    }

    if (data === "a" || data === "A") {
      this.chooseRegenerateAll(scan);
    }
  }

  private chooseRegenerateAll(scan: RetitleScopeScan): void {
    if (scan.scope === "global") {
      this.step = { kind: "warning", scan };
      this.requestRender();
      return;
    }
    void this.runBulkRetitle(scan, "all");
  }

  private async runCurrentSessionRetitle(): Promise<void> {
    this.step = { kind: "running", message: "Generating title for this session..." };
    this.requestRender();
    await this.ctx.waitForIdle();

    const result = await runRetitlePlan({
      pi: this.pi,
      controller: this.controller,
      ctx: this.ctx,
      model: this.model,
      isManual: true,
      generation: this.generation,
      getSessionEpoch: this.getSessionEpoch,
    });
    if (result.ok) {
      this.done("success");
      return;
    }

    this.controller.handleTitleFailed(this.ctx, result.failure);
    this.step = { kind: "scope" };
    this.requestRender();
  }

  private async scanScope(
    scope: Exclude<RetitleScope, "this">,
    fixedMode?: RetitleMode,
  ): Promise<void> {
    this.step = { kind: "scan", scope };
    this.requestRender();

    try {
      const scan = await buildRetitleScopeScan(this.ctx, scope);
      if (scan.totalCount === 0) {
        this.step = { kind: "empty", scan };
        this.requestRender();
        return;
      }

      if (fixedMode && getEligibleSessions(scan.sessions, fixedMode).length === 0) {
        this.step = { kind: "empty", scan, mode: fixedMode };
        this.requestRender();
        return;
      }

      this.step = { kind: "confirm-mode", scan };
      this.requestRender();
    } catch {
      this.done("failed");
    }
  }

  private async runBulkRetitle(scan: RetitleScopeScan, mode: RetitleMode): Promise<void> {
    if (mode === "backfill" && getEligibleSessions(scan.sessions, "backfill").length === 0) {
      this.step = { kind: "empty", scan, mode: "backfill" };
      this.requestRender();
      return;
    }

    this.step = { kind: "running", message: buildBulkRetitleMessage(scan.scope, mode) };
    this.requestRender();
    await this.ctx.waitForIdle();

    const result = await runBulkRetitle(
      this.pi,
      this.controller,
      this.ctx,
      this.model,
      this.storedTitleModel,
      scan,
      mode,
      this.getSessionEpoch,
      this.generation,
    );
    notifyBulkRetitleResult(this.ctx, scan, mode, result);
    this.done(
      result.failed > 0 && result.retitled === 0 && result.unchanged === 0 ? "failed" : "success",
    );
  }

  private renderScopeStep(lines: string[], innerWidth: number): void {
    const autoRetitleStatus = this.controller.getAutoRetitleStatus(this.ctx);
    const failure = this.controller.getLastFailure(this.ctx);
    const options = [
      {
        key: "t",
        scope: "this",
        suffix:
          autoRetitleStatus.mode === "paused_manual"
            ? " Regenerate title for this session (restarts auto-updates)"
            : " Regenerate title for this session",
        selected: this.selectedIndex === 0,
      },
      {
        key: "f",
        scope: "folder",
        suffix: " Generate titles for all sessions in this folder",
        selected: this.selectedIndex === 1,
      },
      {
        key: "p",
        scope: "global",
        suffix: " Generate titles for all sessions of Pi",
        selected: this.selectedIndex === 2,
      },
    ] as const;

    lines.push(this.renderHeaderRow(innerWidth, "Session Titles"));
    lines.push(this.renderRow(innerWidth, ""));
    for (const titleLine of formatCurrentSessionTitleLines(
      this.theme,
      this.ctx.sessionManager.getSessionName(),
      innerWidth,
    )) {
      lines.push(this.renderRow(innerWidth, titleLine));
    }
    lines.push(
      this.renderRow(innerWidth, formatAutoRetitleStatusLine(this.theme, autoRetitleStatus)),
    );
    lines.push(this.renderRow(innerWidth, ""));

    for (const [index, option] of options.entries()) {
      const prefix = option.selected ? this.theme.fg("accent", "›") : " ";
      const text = `${this.theme.bold(option.key)}${option.suffix}`;
      const label = option.selected ? this.theme.fg("accent", text) : text;
      this.pushActionRow(
        lines,
        innerWidth,
        ` ${prefix} ${label}`,
        option.key,
        () => this.chooseScope(option.scope),
        2,
        () => {
          this.selectedIndex = index;
          this.requestRender();
        },
      );
    }

    if (failure) {
      lines.push(this.renderRow(innerWidth, ""));
      this.pushActionRow(
        lines,
        innerWidth,
        ` ${this.theme.fg("dim", this.theme.bold("y"))}${this.theme.fg("dim", " Copy last auto-title error")}`,
        "y",
        () => void this.copyLastFailure(),
      );
    }
    this.pushCancelRow(lines, innerWidth);
  }

  private renderScanStep(
    lines: string[],
    innerWidth: number,
    scope: Exclude<RetitleScope, "this">,
  ): void {
    lines.push(this.renderHeaderRow(innerWidth, "Session Titles"));
    lines.push(this.renderRow(innerWidth, ""));
    lines.push(this.renderRow(innerWidth, ` ${buildScopeScanMessage(scope)}`));
  }

  private renderEmptyStep(
    lines: string[],
    innerWidth: number,
    scan: RetitleScopeScan,
    mode?: RetitleMode,
  ): void {
    const location = formatScopeLocation(scan.scope);
    let message: string;
    if (scan.totalCount === 0) {
      message = `No sessions found ${location}.`;
    } else if (mode === "backfill") {
      message = `No untitled sessions found ${location}.`;
    } else {
      message = `No sessions matched ${location}.`;
    }

    lines.push(this.renderHeaderRow(innerWidth, "Session Titles"));
    lines.push(this.renderRow(innerWidth, ""));
    lines.push(this.renderRow(innerWidth, ` ${message}`));
    lines.push(this.renderRow(innerWidth, ""));
    this.pushBindingRow(lines, innerWidth, "tui.select.confirm", "close", () =>
      this.done("success"),
    );
    this.pushCancelRow(lines, innerWidth);
  }

  private renderConfirmModeStep(lines: string[], innerWidth: number, scan: RetitleScopeScan): void {
    const title = scan.scope === "folder" ? "In This Folder" : "All of Pi";
    lines.push(this.renderRow(innerWidth, ` ${this.theme.bold(this.theme.fg("accent", title))}`));
    lines.push(this.renderRow(innerWidth, ""));
    this.pushBindingRow(
      lines,
      innerWidth,
      "tui.select.confirm",
      `Generate missing titles (${scan.untitledCount})`,
      () => void this.runBulkRetitle(scan, "backfill"),
    );
    this.pushActionRow(
      lines,
      innerWidth,
      ` ${this.theme.bold("a")} Regenerate all sessions, even ones that already have titles (${scan.totalCount})`,
      "a",
      () => this.chooseRegenerateAll(scan),
    );
    this.pushCancelRow(lines, innerWidth);
  }

  private renderWarningStep(lines: string[], innerWidth: number, scan: RetitleScopeScan): void {
    lines.push(
      this.renderRow(innerWidth, ` ${this.theme.bold(this.theme.fg("error", "WARNING"))}`),
    );
    lines.push(this.renderRow(innerWidth, ""));
    lines.push(
      this.renderRow(
        innerWidth,
        ` This will retitle ${scan.totalCount} sessions across all of Pi.`,
      ),
    );
    lines.push(this.renderRow(innerWidth, " This may take some time and may be expensive."));
    lines.push(this.renderRow(innerWidth, ""));
    this.pushBindingRow(
      lines,
      innerWidth,
      "tui.select.confirm",
      "continue",
      () => void this.runBulkRetitle(scan, "all"),
    );
    this.pushCancelRow(lines, innerWidth);
  }

  private renderRunningStep(lines: string[], innerWidth: number, message: string): void {
    lines.push(this.renderHeaderRow(innerWidth, "Session Titles"));
    lines.push(this.renderRow(innerWidth, ""));
    lines.push(this.renderRow(innerWidth, ` ${message}`));
  }

  private async copyLastFailure(): Promise<void> {
    const failure = this.controller.getLastFailure(this.ctx);
    if (!failure) {
      return;
    }

    await copyToClipboard(formatFailureClipboardText(failure));
    this.ctx.ui.notify("Copied auto-title error to clipboard.", "info");
    this.done("success");
  }

  private renderHeaderRow(innerWidth: number, title: string): string {
    const left = ` ${this.theme.bold(this.theme.fg("accent", title))}`;
    const failure = this.controller.getLastFailure(this.ctx);
    if (!failure) {
      return this.renderRow(innerWidth, left);
    }

    const maxSummaryWidth = Math.max(0, innerWidth - visibleWidth(left) - 1);
    if (maxSummaryWidth < 8) {
      return this.renderRow(innerWidth, left);
    }

    const summaryText = truncateToWidth(failure.message, maxSummaryWidth, "…");
    const right = ` ${this.theme.fg("dim", summaryText)}`;
    const gap = Math.max(1, innerWidth - visibleWidth(left) - visibleWidth(right));
    return this.renderRow(innerWidth, `${left}${" ".repeat(gap)}${right}`);
  }

  private pushCancelRow(lines: string[], innerWidth: number): void {
    this.pushBindingRow(lines, innerWidth, "tui.select.cancel", "cancel", () =>
      this.done("cancelled"),
    );
  }

  private pushBindingRow(
    lines: string[],
    innerWidth: number,
    binding: "tui.select.cancel" | "tui.select.confirm",
    label: string,
    run: () => void,
  ): void {
    const keys = this.keybindings.getKeys(binding).join("/");
    const content = keys ? `${this.theme.fg("dim", keys)} ${label}` : label;
    this.pushActionRow(lines, innerWidth, ` ${content}`, binding, run);
  }

  private pushActionRow(
    lines: string[],
    innerWidth: number,
    content: string,
    key: string,
    run: () => void,
    start = 1,
    select?: () => void,
  ): void {
    const step = this.step;
    const visible = visibleWidth(content) <= innerWidth;
    if (visible) {
      this.mouseTargets.push({
        id: key,
        row: lines.length,
        start: start + 1,
        end: visibleWidth(content) + 1,
        select,
        run: () => {
          if (this.step === step) run();
        },
      });
    }
    const pressed =
      visible && !select && this.pressedStep === step && this.pointer.pressedId === key;
    lines.push(
      this.renderRow(
        innerWidth,
        pressed
          ? content.slice(0, start) + this.theme.bg("selectedBg", content.slice(start))
          : content,
      ),
    );
  }

  private renderRow(innerWidth: number, content: string): string {
    const text = truncateToWidth(content, innerWidth, "…");
    const pad = Math.max(0, innerWidth - visibleWidth(text));
    return `${this.theme.fg("border", "│")}${text}${" ".repeat(pad)}${this.theme.fg("border", "│")}`;
  }

  private requestRender(): void {
    this.tui.requestRender();
  }
}

function formatCurrentSessionTitleLines(
  theme: Theme,
  title: string | undefined,
  innerWidth: number,
): string[] {
  const prefix = "This session: ";
  const value = title?.trim() || "(untitled)";
  const availableTitleWidth = Math.max(1, innerWidth - visibleWidth(` ${prefix}`));
  const titleLines = wrapText(value, availableTitleWidth);

  return titleLines.map((line, index) => {
    if (index === 0) {
      return ` ${theme.fg("dim", prefix)}${line}`;
    }

    return ` ${" ".repeat(visibleWidth(prefix))}${line}`;
  });
}

function formatAutoRetitleStatusLine(theme: Theme, status: AutoRetitleStatus): string {
  return ` ${theme.fg("dim", describeAutoRetitleStatus(status))}`;
}

export function describeAutoRetitleStatus(status: AutoRetitleStatus): string {
  if (status.mode === "paused_manual") {
    return "(Auto-update disabled)";
  }

  if (status.turnsUntilAutoRetitle === 0) {
    return "(Auto-update due now)";
  }

  const turnLabel = status.turnsUntilAutoRetitle === 1 ? "turn" : "turns";
  return `(Auto-update in ${status.turnsUntilAutoRetitle} ${turnLabel})`;
}

export function formatFailureClipboardText(failure: AutoTitleFailure): string {
  const lines = [
    `model: ${failure.model}`,
    `trigger: ${failure.trigger}`,
    `time: ${failure.at}`,
    `error: ${failure.message}`,
  ];
  return lines.join("\n");
}

function wrapText(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return [""];
  }

  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    if (!currentLine) {
      currentLine = word;
      continue;
    }

    const nextLine = `${currentLine} ${word}`;
    if (visibleWidth(nextLine) <= width) {
      currentLine = nextLine;
      continue;
    }

    lines.push(...splitLongWord(currentLine, width));
    currentLine = word;
  }

  if (currentLine) {
    lines.push(...splitLongWord(currentLine, width));
  }

  return lines;
}

function splitLongWord(word: string, width: number): string[] {
  if (visibleWidth(word) <= width) {
    return [word];
  }

  const parts: string[] = [];
  let remaining = word;
  while (visibleWidth(remaining) > width) {
    parts.push(remaining.slice(0, width));
    remaining = remaining.slice(width);
  }

  if (remaining) {
    parts.push(remaining);
  }

  return parts;
}
