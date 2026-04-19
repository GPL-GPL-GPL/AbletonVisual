import { defaultEngineSnapshot, defaultModuleFrame, defaultPatch, defaultWorldFrame } from "./defaults";
import { SnapshotStore } from "./SnapshotStore";
import type {
  EngineSnapshot,
  MasterControls,
  ModuleFrame,
  ModuleKey,
  ModuleSettings,
  RouteResolutionSummary,
  RouteConnection,
  WorldFrame,
  WorldPatch
} from "./types";
import { buildRouteDiagnostics } from "./routeDiagnostics";
import { createSignalBridge } from "../bridge/tauriBridge";
import { Hud } from "../ui/Hud";
import { ModuleEngine } from "../world/ModuleEngine";
import { WorldComposer } from "../world/WorldComposer";
import { WorldScene } from "../world/WorldScene";

const WORKING_PATCH_NAME = "Current World";

export class App {
  private readonly root: HTMLElement;
  private readonly bridge = createSignalBridge();
  private readonly store = new SnapshotStore();
  private readonly world = new WorldScene();
  private readonly moduleEngine = new ModuleEngine();
  private composer = new WorldComposer(defaultPatch.paletteSeed);
  private readonly hud: Hud;
  private snapshot: EngineSnapshot = defaultEngineSnapshot;
  private moduleFrame: ModuleFrame = defaultModuleFrame;
  private worldFrame: WorldFrame = defaultWorldFrame;
  private workingPatch: WorldPatch = this.loadWorkingPatch();
  private routeDiagnostics: RouteResolutionSummary = buildRouteDiagnostics(defaultPatch, defaultEngineSnapshot);
  private lastAnimationMs = 0;
  private lastHudRenderMs = 0;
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
      updateModule: (key, patch) => this.updateModule(key, patch),
      addRoute: (moduleKey) => this.addRoute(moduleKey),
      updateRoute: (routeId, patch) => this.updateRoute(routeId, patch),
      removeRoute: (routeId) => this.removeRoute(routeId),
      saveSnapshot: (name) => this.saveSnapshot(name),
      loadSnapshot: (name) => this.loadSnapshot(name)
    });
    this.root.appendChild(this.hud.element);

    window.addEventListener("keydown", (event) => {
      if (event.key.toLowerCase() === "d") {
        this.hud.toggleSection("inspector", true);
      }
    });
  }

  async start() {
    if (!this.store.load(WORKING_PATCH_NAME)) {
      this.persistWorkingPatch();
    }

    await this.attachBridge();
    this.renderHud(true);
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
    } catch (error) {
      if (source === "initial") {
        this.snapshot = defaultEngineSnapshot;
      }
      this.bridgeState.lastError = `snapshot ${source} failed: ${String(error)}`;
    }
  }

  private loadWorkingPatch() {
    const stored = this.store.load(WORKING_PATCH_NAME);
    if (stored) {
      return structuredClone(stored);
    }
    return structuredClone(defaultPatch);
  }

  private persistWorkingPatch() {
    this.store.save({ ...this.workingPatch, name: WORKING_PATCH_NAME });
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
    this.renderHud(true);
  }

  private updateModule(key: ModuleKey, patch: Partial<ModuleSettings>) {
    this.workingPatch = {
      ...this.workingPatch,
      modules: {
        ...this.workingPatch.modules,
        [key]: {
          ...this.workingPatch.modules[key],
          ...patch
        }
      }
    };
    this.persistWorkingPatch();
    this.renderHud(true);
  }

  private addRoute(targetModule: ModuleKey) {
    const preferredLane = preferredLaneName(this.snapshot);
    const sourceSignal = targetModule === "pulse"
      ? "hit"
      : targetModule === "aura"
        ? "sustain"
        : targetModule === "camera"
          ? "bass"
          : targetModule === "palette"
            ? "centroid"
            : targetModule === "particles"
              ? "highMid"
              : "presence";
    const mode = targetModule === "pulse" ? "event" : targetModule === "aura" ? "gate" : "continuous";

    this.workingPatch = {
      ...this.workingPatch,
      routes: [
        ...this.workingPatch.routes,
        {
          id: crypto.randomUUID(),
          sourceLane: preferredLane,
          sourceSignal,
          targetModule,
          amount: 0.8,
          smoothing: 0.4,
          mode
        }
      ]
    };
    this.persistWorkingPatch();
    this.renderHud(true);
  }

  private updateRoute(routeId: string, patch: Partial<RouteConnection>) {
    this.workingPatch = {
      ...this.workingPatch,
      routes: this.workingPatch.routes.map((route) =>
        route.id === routeId ? { ...route, ...patch } : route
      )
    };
    this.persistWorkingPatch();
    this.renderHud(true);
  }

  private removeRoute(routeId: string) {
    this.workingPatch = {
      ...this.workingPatch,
      routes: this.workingPatch.routes.filter((route) => route.id !== routeId)
    };
    this.persistWorkingPatch();
    this.renderHud(true);
  }

  private saveSnapshot(name: string) {
    const trimmed = name.trim();
    if (!trimmed) {
      return;
    }
    this.store.save({
      ...structuredClone(this.workingPatch),
      name: trimmed
    });
    this.renderHud(true);
  }

  private loadSnapshot(name: string) {
    const snapshot = this.store.load(name);
    if (!snapshot) {
      return;
    }
    this.workingPatch = {
      ...structuredClone(snapshot),
      name: WORKING_PATCH_NAME
    };
    this.moduleEngine.reset();
    this.composer = new WorldComposer(this.workingPatch.paletteSeed);
    this.persistWorkingPatch();
    this.renderHud(true);
  }

  private buildInspectorText() {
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
        debug: {
          packetCount: this.snapshot.debug.packetCount,
          laneCount: this.snapshot.debug.laneCount,
          connectedLaneCount: this.snapshot.debug.connectedLaneCount,
          laneFrameCount: this.snapshot.debug.laneFrameCount,
          laneEventCount: this.snapshot.debug.laneEventCount,
          registerCount: this.snapshot.debug.registerCount,
          lastSender: this.snapshot.debug.lastSender,
          lastPacketMs: this.snapshot.debug.lastPacketMs,
          lastRegistration: this.snapshot.debug.lastRegistration,
          lastLaneEvent: this.snapshot.debug.lastLaneEvent
        },
        routing: {
          activeMasterLane: this.routeDiagnostics.activeMasterLaneName,
          unresolvedCount: this.routeDiagnostics.unresolvedCount,
          warningCount: this.routeDiagnostics.warningCount,
          entries: this.routeDiagnostics.entries.map((entry) => ({
            routeId: entry.routeId,
            targetModule: entry.targetModule,
            requestedLane: entry.requestedLane,
            resolvedLaneName: entry.resolvedLaneName,
            resolutionKind: entry.resolutionKind,
            warning: entry.warning
          }))
        },
        modules: this.moduleFrame,
        world: this.worldFrame,
        patch: this.workingPatch,
        recentDebug: this.snapshot.debug.events.slice(-18)
      },
      null,
      2
    );
  }

  private renderHud(force = false, now = performance.now()) {
    if (!force && now - this.lastHudRenderMs < 90) {
      return;
    }
    this.lastHudRenderMs = now;
    this.routeDiagnostics = buildRouteDiagnostics(this.workingPatch, this.snapshot);
    this.hud.render({
      snapshot: this.snapshot,
      patch: this.workingPatch,
      moduleFrame: this.moduleFrame,
      worldFrame: this.worldFrame,
      snapshots: this.store.list().filter((patch) => patch.name !== WORKING_PATCH_NAME),
      routeDiagnostics: this.routeDiagnostics,
      inspectorText: this.buildInspectorText()
    });
  }

  private animate = (now: number) => {
    const dt = Math.min(0.05, Math.max(1 / 120, (now - this.lastAnimationMs) / 1000 || 1 / 60));
    this.lastAnimationMs = now;

    this.moduleFrame = this.moduleEngine.update(this.snapshot, this.workingPatch, dt);
    this.worldFrame = this.composer.update(this.snapshot, this.workingPatch, this.moduleFrame, dt);
    this.world.tick(this.worldFrame, this.moduleFrame, this.snapshot);
    this.renderHud(false, now);

    requestAnimationFrame(this.animate);
  };
}

function preferredLaneName(snapshot: EngineSnapshot) {
  return snapshot.lanes.find((lane) => lane.info.role === "master" && lane.info.connected)?.info.laneName
    ?? snapshot.lanes.find((lane) => lane.info.connected)?.info.laneName
    ?? snapshot.lanes[0]?.info.laneName
    ?? "Master";
}
