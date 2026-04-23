import type { BindingActivation, EngineSnapshot, WorldPatch } from "../app/types";

export class DebugOverlay {
  readonly element: HTMLDivElement;

  private visible = false;
  private lastFrameAt = performance.now();
  private fpsBuffer: number[] = [];
  private bindingFireWindow = new Map<string, number[]>();

  constructor() {
    this.element = document.createElement("div");
    this.element.className = "debug-overlay";
    this.element.hidden = true;
  }

  toggle(force?: boolean) {
    this.visible = force ?? !this.visible;
    this.element.hidden = !this.visible;
  }

  tick(snapshot: EngineSnapshot, patch: WorldPatch, activations: BindingActivation[]) {
    if (!this.visible) {
      return;
    }

    const now = performance.now();
    const dt = (now - this.lastFrameAt) / 1000;
    this.lastFrameAt = now;
    const fps = dt > 0 ? 1 / dt : 60;
    this.fpsBuffer.push(fps);
    if (this.fpsBuffer.length > 60) {
      this.fpsBuffer.shift();
    }
    const avgFps = this.fpsBuffer.reduce((s, v) => s + v, 0) / this.fpsBuffer.length;

    for (const activation of activations) {
      if (activation.trigger) {
        const arr = this.bindingFireWindow.get(activation.bindingId) ?? [];
        arr.push(activation.trigger.timestampMs);
        this.bindingFireWindow.set(activation.bindingId, arr);
      }
    }
    const cutoff = Date.now() - 1000;
    for (const [id, arr] of Array.from(this.bindingFireWindow.entries())) {
      const filtered = arr.filter((t) => t > cutoff);
      if (filtered.length === 0) {
        this.bindingFireWindow.delete(id);
      } else {
        this.bindingFireWindow.set(id, filtered);
      }
    }

    const lines: string[] = [];
    lines.push("=== AbletonVisual debug (F12 to toggle) ===");
    lines.push(
      `fps: ${avgFps.toFixed(1)} · snapshot: ${snapshot.perf.snapshotHz.toFixed(0)} Hz · events: ${snapshot.perf.eventsPerSec.toFixed(1)}/s · packets: ${snapshot.perf.packetsPerSec.toFixed(0)}/s · parse ok/err: ${snapshot.perf.parseOkCount}/${snapshot.perf.parseErrCount}`
    );
    lines.push(
      `session: ${snapshot.session.state} · peer: ${snapshot.session.peer ?? "—"} · schema: ${snapshot.session.schemaVersion}${snapshot.session.rejectReason ? ` · reject: ${snapshot.session.rejectReason}` : ""}`
    );
    lines.push("");
    lines.push(`lanes (${snapshot.lanes.length}):`);
    for (const lane of snapshot.lanes) {
      const latestHit = [...lane.recentEvents].reverse().find((e) => e.type === "hit");
      const hitAge = latestHit ? `${Date.now() - latestHit.timestampMs}ms ago` : "—";
      lines.push(
        `  ${lane.info.connected ? "●" : "○"} ${lane.info.laneName} (${lane.info.role}) · events: ${lane.recentEvents.length} · last hit: ${hitAge}`
      );
    }
    lines.push("");
    lines.push(`bindings (${patch.bindings.length}):`);
    for (const binding of patch.bindings) {
      const activation = activations.find((a) => a.bindingId === binding.id);
      const fireRate = (this.bindingFireWindow.get(binding.id)?.length ?? 0);
      const valueBar = barString(activation?.value ?? 0, 2, 16);
      lines.push(
        `  ${binding.behaviorKey.padEnd(14)} → ${binding.laneName.padEnd(20)} ` +
          `sens:${binding.sensitivity.toFixed(2)} decay:${binding.decayMs}ms ÷${binding.beatDivision} · ` +
          `val ${valueBar} hits:${activation?.hitCount ?? 0} fire/s:${fireRate}`
      );
    }

    this.element.textContent = lines.join("\n");
  }
}

function barString(value: number, max: number, width: number): string {
  const ratio = Math.max(0, Math.min(1, value / max));
  const filled = Math.round(ratio * width);
  return "[" + "█".repeat(filled) + "·".repeat(width - filled) + "]";
}
