import { behaviorRegistry } from "./behaviors";
import { buildBindingDiagnostics } from "./bindingDiagnostics";
import { CURRENT_SCHEMA, defaultEngineSnapshot, defaultPatch, defaultWorldFrame } from "./defaults";
import { SnapshotStore } from "./SnapshotStore";
import type {
  BehaviorKey,
  Binding,
  BindingActivation,
  BindingStatusSummary,
  EngineSnapshot,
  MasterControls,
  WorldFrame,
  WorldPatch
} from "./types";
import { createSignalBridge } from "../bridge/tauriBridge";
import { DebugOverlay } from "../ui/DebugOverlay";
import { Hud } from "../ui/Hud";
import { BindingEngine } from "../world/BindingEngine";
import { WorldComposer } from "../world/WorldComposer";
import { WorldScene } from "../world/WorldScene";

const WORKING_PATCH_NAME = "Current World";

export class App {
  private readonly root: HTMLElement;
  private readonly bridge = createSignalBridge();
  private readonly store = new SnapshotStore();
  private readonly world = new WorldScene();
  private readonly bindingEngine = new BindingEngine();
  private composer = new WorldComposer(defaultPatch.paletteSeed);
  private readonly hud: Hud;
  private readonly debugOverlay = new DebugOverlay();
  private snapshot: EngineSnapshot = defaultEngineSnapshot;
  private worldFrame: WorldFrame = defaultWorldFrame;
  private activations: BindingActivation[] = [];
  private workingPatch: WorldPatch = this.loadWorkingPatch();
  private diagnostics: BindingStatusSummary = buildBindingDiagnostics(this.workingPatch, defaultEngineSnapshot);
  private lastAnimationMs = 0;
  private lastStructureKey = "";
  private engineUnlisten: (() => void) | null = null;
  private snapshotPollHandle: number | null = null;
  private bridgeState = {
    listenerActive: false,
    pollActive: false,
    lastSnapshotMs: 0,
    lastError: null as string | null
  };

  constructor(root: HTMLElement) {
    this.root = root;
    this.root.className = "app-shell";
    this.root.appendChild(this.world.element);
    this.hud = new Hud({
      updateMaster: (key, value) => this.updateMaster(key, value),
      addBinding: (laneName, behaviorKey) => this.addBinding(laneName, behaviorKey),
      updateBinding: (bindingId, patch) => this.updateBinding(bindingId, patch),
      removeBinding: (bindingId) => this.removeBinding(bindingId),
      saveSnapshot: (name) => this.saveSnapshot(name),
      loadSnapshot: (name) => this.loadSnapshot(name),
      deleteSnapshot: (name) => this.deleteSnapshot(name),
      discoverLanes: () => {
        void this.bridge.discoverLanes();
      }
    });
    this.root.appendChild(this.hud.element);
    this.root.appendChild(this.debugOverlay.element);

    window.addEventListener("keydown", (event) => {
      if (isFormElement(event.target)) {
        return;
      }
      if (event.key === "F12") {
        event.preventDefault();
        this.debugOverlay.toggle();
        return;
      }
      if (event.key.toLowerCase() === "d" && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        this.hud.toggleInspector();
        return;
      }
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "r") {
        event.preventDefault();
        void this.bridge.discoverLanes();
        return;
      }
      if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        this.dumpManualSnapshot();
        return;
      }
    });
  }

  private dumpManualSnapshot() {
    const payload = this.buildInspectorText();
    const blob = new Blob([payload], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `abletonvisual-snapshot-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async start() {
    if (!this.store.load(WORKING_PATCH_NAME)) {
      this.persistWorkingPatch();
    }
    await this.attachBridge();
    this.renderHud();
    this.animate(performance.now());
  }

  private async attachBridge() {
    await this.refreshSnapshot("initial");

    this.bridgeState.pollActive = true;
    if (this.snapshotPollHandle !== null) {
      window.clearInterval(this.snapshotPollHandle);
    }
    this.snapshotPollHandle = window.setInterval(() => {
      void this.refreshSnapshot("poll");
    }, 350);

    void this.bridge.onEngineSnapshot((snapshot) => {
      this.snapshot = snapshot;
      this.bridgeState.listenerActive = true;
      this.bridgeState.lastSnapshotMs = Date.now();
      this.bridgeState.lastError = null;
      this.maybeRenderFromSnapshot();
    }).then((unlisten) => {
      this.engineUnlisten = unlisten;
      this.bridgeState.listenerActive = true;
    }).catch((error) => {
      this.bridgeState.listenerActive = false;
      this.bridgeState.lastError = `event bridge failed: ${String(error)}`;
    });
  }

  private async refreshSnapshot(source: "initial" | "poll") {
    try {
      this.snapshot = await this.bridge.getEngineSnapshot();
      this.bridgeState.lastSnapshotMs = Date.now();
      this.bridgeState.lastError = null;
      this.maybeRenderFromSnapshot();
    } catch (error) {
      if (source === "initial") {
        this.snapshot = defaultEngineSnapshot;
      }
      this.bridgeState.lastError = `snapshot ${source} failed: ${String(error)}`;
    }
  }

  private computeStructureKey(snapshot: EngineSnapshot): string {
    const lanes = snapshot.lanes
      .map((lane) =>
        [lane.info.laneName, lane.info.role, lane.info.connected ? "1" : "0", lane.info.trackName ?? ""].join("|")
      )
      .sort()
      .join(";");
    const transport = `${snapshot.transport.isPlaying ? "1" : "0"}|${snapshot.transport.sectionName ?? ""}`;
    return `${lanes}@${transport}`;
  }

  private maybeRenderFromSnapshot() {
    const key = this.computeStructureKey(this.snapshot);
    if (key === this.lastStructureKey) {
      return;
    }
    this.lastStructureKey = key;
    this.renderHud();
  }

  private loadWorkingPatch(): WorldPatch {
    const stored = this.store.load(WORKING_PATCH_NAME);
    if (stored) {
      return structuredClone(stored);
    }
    return structuredClone(defaultPatch);
  }

  private persistWorkingPatch() {
    this.store.save({ ...this.workingPatch, name: WORKING_PATCH_NAME, schema: CURRENT_SCHEMA });
  }

  private updateMaster(key: keyof MasterControls, value: number) {
    this.workingPatch = {
      ...this.workingPatch,
      master: {
        ...this.workingPatch.master,
        [key]: value
      }
    };
    this.persistWorkingPatch();
    this.renderHud();
  }

  private addBinding(laneName: string, behaviorKey: BehaviorKey) {
    const definition = behaviorRegistry[behaviorKey];
    const binding: Binding = {
      id: crypto.randomUUID(),
      laneName,
      behaviorKey,
      color: definition.defaultColor,
      sensitivity: 1.0,
      decayMs: definition.defaultDecayMs,
      beatDivision: 1
    };
    this.workingPatch = {
      ...this.workingPatch,
      bindings: [...this.workingPatch.bindings, binding]
    };
    this.persistWorkingPatch();
    this.renderHud();
  }

  private updateBinding(bindingId: string, patch: Partial<Binding>) {
    this.workingPatch = {
      ...this.workingPatch,
      bindings: this.workingPatch.bindings.map((binding) =>
        binding.id === bindingId ? { ...binding, ...patch } : binding
      )
    };
    this.persistWorkingPatch();
    this.renderHud();
  }

  private removeBinding(bindingId: string) {
    this.workingPatch = {
      ...this.workingPatch,
      bindings: this.workingPatch.bindings.filter((binding) => binding.id !== bindingId)
    };
    this.persistWorkingPatch();
    this.renderHud();
  }

  private saveSnapshot(name: string) {
    const trimmed = name.trim();
    if (!trimmed || trimmed === WORKING_PATCH_NAME) {
      return;
    }
    this.store.save({
      ...structuredClone(this.workingPatch),
      name: trimmed,
      schema: CURRENT_SCHEMA
    });
    this.renderHud();
  }

  private loadSnapshot(name: string) {
    const stored = this.store.load(name);
    if (!stored) {
      return;
    }
    this.workingPatch = {
      ...structuredClone(stored),
      name: WORKING_PATCH_NAME
    };
    this.bindingEngine.reset();
    this.composer = new WorldComposer(this.workingPatch.paletteSeed);
    this.persistWorkingPatch();
    this.renderHud();
  }

  private deleteSnapshot(name: string) {
    if (name === WORKING_PATCH_NAME) {
      return;
    }
    this.store.delete(name);
    this.renderHud();
  }

  private buildInspectorText(): string {
    return JSON.stringify(
      {
        bridge: {
          listenerActive: this.bridgeState.listenerActive,
          pollActive: this.bridgeState.pollActive,
          lastSnapshotMs: this.bridgeState.lastSnapshotMs || null,
          lastError: this.bridgeState.lastError
        },
        transport: this.snapshot.transport,
        lanes: this.snapshot.lanes.map((lane) => ({
          info: lane.info,
          frame: lane.frame,
          recentEvents: lane.recentEvents.slice(-6)
        })),
        debug: this.snapshot.debug,
        diagnostics: this.diagnostics,
        activations: this.activations,
        world: this.worldFrame,
        patch: this.workingPatch
      },
      null,
      2
    );
  }

  private renderHud() {
    this.diagnostics = buildBindingDiagnostics(this.workingPatch, this.snapshot);
    this.hud.render({
      snapshot: this.snapshot,
      patch: this.workingPatch,
      snapshots: this.store.list().filter((patch) => patch.name !== WORKING_PATCH_NAME),
      diagnostics: this.diagnostics,
      inspectorText: this.buildInspectorText()
    });
  }

  private animate = (now: number) => {
    const dt = Math.min(0.05, Math.max(1 / 120, (now - this.lastAnimationMs) / 1000 || 1 / 60));
    this.lastAnimationMs = now;

    this.activations = this.bindingEngine.update(this.snapshot, this.workingPatch, dt);
    this.worldFrame = this.composer.update(this.snapshot, this.workingPatch, this.activations, dt);
    const decayByBinding = new Map(this.workingPatch.bindings.map((b) => [b.id, b.decayMs]));
    this.world.tick(this.worldFrame, this.activations, this.snapshot, decayByBinding);
    this.debugOverlay.tick(this.snapshot, this.workingPatch, this.activations);

    requestAnimationFrame(this.animate);
  };
}

function isFormElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}
