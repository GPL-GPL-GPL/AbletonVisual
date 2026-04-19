import { defaultModuleFrame } from "../app/defaults";
import { resolveRouteTarget } from "../app/routeDiagnostics";
import type {
  EngineSnapshot,
  LaneFrame,
  LaneSnapshot,
  MasterControls,
  ModuleFrame,
  ModuleKey,
  ModuleSettings,
  RouteConnection,
  SourceSignal,
  WorldPatch
} from "../app/types";

interface ConnectionState {
  value: number;
  lastEventMs: number;
}

interface ModuleAccumulator {
  sum: number;
  accent: number;
  connectionCount: number;
}

const moduleKeys: ModuleKey[] = ["pulse", "aura", "bloom", "particles", "camera", "palette"];

export class ModuleEngine {
  private readonly connectionStates = new Map<string, ConnectionState>();
  private readonly moduleEnergy = new Map<ModuleKey, number>();
  private readonly moduleAccent = new Map<ModuleKey, number>();
  private time = 0;

  constructor() {
    for (const key of moduleKeys) {
      this.moduleEnergy.set(key, 0);
      this.moduleAccent.set(key, 0);
    }
  }

  reset() {
    this.connectionStates.clear();
    this.time = 0;
    for (const key of moduleKeys) {
      this.moduleEnergy.set(key, 0);
      this.moduleAccent.set(key, 0);
    }
  }

  update(snapshot: EngineSnapshot, patch: WorldPatch, dt: number): ModuleFrame {
    this.time += dt;
    const accumulators = new Map<ModuleKey, ModuleAccumulator>();

    for (const key of moduleKeys) {
      accumulators.set(key, { sum: 0, accent: 0, connectionCount: 0 });
    }

    for (const route of patch.routes) {
      const resolution = resolveRouteTarget(route, snapshot);
      const lane = resolution.resolvedLaneName
        ? snapshot.lanes.find((entry) => entry.info.laneName === resolution.resolvedLaneName) ?? null
        : null;
      const accumulator = accumulators.get(route.targetModule)!;
      accumulator.connectionCount += 1;
      if (!lane?.info.connected) {
        continue;
      }

      const signal = this.resolveRouteSignal(route, lane, snapshot, dt);
      accumulator.sum += signal.value;
      accumulator.accent = Math.max(accumulator.accent, signal.accent);
    }

    const pulse = this.buildPulseFrame(accumulators.get("pulse")!, patch.modules.pulse, patch.master, dt);
    const aura = this.buildAuraFrame(accumulators.get("aura")!, patch.modules.aura, patch.master, dt);
    const bloom = this.buildBloomFrame(accumulators.get("bloom")!, patch.modules.bloom, patch.master, dt);
    const particles = this.buildParticlesFrame(accumulators.get("particles")!, patch.modules.particles, patch.master, dt);
    const camera = this.buildCameraFrame(accumulators.get("camera")!, patch.modules.camera, patch.master, dt);
    const palette = this.buildPaletteFrame(
      accumulators.get("palette")!,
      patch.modules.palette,
      patch.master,
      snapshot,
      dt
    );

    return {
      pulse,
      aura,
      bloom,
      particles,
      camera,
      palette,
      summaries: [
        summaryFor("pulse", pulse.energy, pulse.hit, patch.modules.pulse.enabled, pulse.connectionCount),
        summaryFor("aura", aura.energy, aura.sustain, patch.modules.aura.enabled, aura.connectionCount),
        summaryFor("bloom", bloom.energy, bloom.shimmer, patch.modules.bloom.enabled, bloom.connectionCount),
        summaryFor(
          "particles",
          particles.energy,
          particles.sparkle,
          patch.modules.particles.enabled,
          particles.connectionCount
        ),
        summaryFor("camera", camera.energy, camera.punch, patch.modules.camera.enabled, camera.connectionCount),
        summaryFor("palette", palette.energy, palette.hueShift, patch.modules.palette.enabled, palette.connectionCount)
      ]
    };
  }

  private resolveRouteSignal(
    route: RouteConnection,
    lane: LaneSnapshot,
    snapshot: EngineSnapshot,
    dt: number
  ) {
    const state = this.connectionStates.get(route.id) ?? { value: 0, lastEventMs: 0 };
    let accent = 0;
    let target = 0;

    if (route.mode === "event") {
      const matchingEvents = lane.recentEvents.filter(
        (event) => event.type === route.sourceSignal && event.timestampMs > state.lastEventMs
      );
      for (const event of matchingEvents) {
        accent = Math.max(accent, event.strength);
        state.lastEventMs = Math.max(state.lastEventMs, event.timestampMs);
      }
      if (accent > 0) {
        state.value = Math.max(state.value, accent * clamp(route.amount, 0, 1.5));
      }
      const decay = lerp(7.5, 1.6, clamp(route.smoothing, 0, 1));
      state.value = approach(state.value, 0, dt, decay);
      target = state.value;
    } else {
      const rawValue = resolveContinuousSignal(route.sourceSignal, lane.frame, snapshot);
      const weighted = clamp(rawValue, 0, 1.5) * clamp(route.amount, 0, 1.5);
      const response = lerp(8.5, 1.25, clamp(route.smoothing, 0, 1));
      state.value = damp(state.value, weighted, dt, response);
      target = state.value;
      accent = Math.max(0, weighted - state.value * 0.66);
    }

    this.connectionStates.set(route.id, state);
    return {
      value: clamp(target, 0, 1.5),
      accent: clamp(accent, 0, 1.5)
    };
  }

  private buildPulseFrame(acc: ModuleAccumulator, settings: ModuleSettings, master: MasterControls, dt: number) {
    const energy = this.updateModuleEnergy("pulse", acc, settings, master, dt);
    const hit = this.updateModuleAccent("pulse", acc.accent, settings, master, dt);
    return {
      enabled: settings.enabled,
      energy,
      hit,
      flare: clamp(energy * 0.6 + hit * 0.9 + master.moduleGlue * 0.15, 0, 1.5),
      connectionCount: acc.connectionCount
    };
  }

  private buildAuraFrame(acc: ModuleAccumulator, settings: ModuleSettings, master: MasterControls, dt: number) {
    const energy = this.updateModuleEnergy("aura", acc, settings, master, dt);
    const sustain = clamp(energy * 0.9 + acc.accent * 0.45, 0, 1.3);
    return {
      enabled: settings.enabled,
      energy,
      sustain,
      release: clamp(settings.release * (0.5 + master.releaseSoftness * 0.9), 0, 1.25),
      connectionCount: acc.connectionCount
    };
  }

  private buildBloomFrame(acc: ModuleAccumulator, settings: ModuleSettings, master: MasterControls, dt: number) {
    const energy = this.updateModuleEnergy("bloom", acc, settings, master, dt);
    return {
      enabled: settings.enabled,
      energy,
      shimmer: clamp(energy * 0.7 + acc.accent * 0.65 + master.sceneBlend * 0.12, 0, 1.3),
      connectionCount: acc.connectionCount
    };
  }

  private buildParticlesFrame(acc: ModuleAccumulator, settings: ModuleSettings, master: MasterControls, dt: number) {
    const energy = this.updateModuleEnergy("particles", acc, settings, master, dt);
    const sparkle = this.updateModuleAccent("particles", acc.accent * 1.1, settings, master, dt);
    return {
      enabled: settings.enabled,
      energy,
      sparkle,
      density: clamp(energy * 0.86 + sparkle * 0.32 + master.densityCeiling * 0.16, 0, 1.3),
      connectionCount: acc.connectionCount
    };
  }

  private buildCameraFrame(acc: ModuleAccumulator, settings: ModuleSettings, master: MasterControls, dt: number) {
    const energy = this.updateModuleEnergy("camera", acc, settings, master, dt);
    const punch = this.updateModuleAccent("camera", acc.accent * 0.95, settings, master, dt);
    return {
      enabled: settings.enabled,
      energy,
      punch: clamp(punch * 0.9 + energy * 0.36, 0, 1.25),
      connectionCount: acc.connectionCount
    };
  }

  private buildPaletteFrame(
    acc: ModuleAccumulator,
    settings: ModuleSettings,
    master: MasterControls,
    snapshot: EngineSnapshot,
    dt: number
  ) {
    const energy = this.updateModuleEnergy("palette", acc, settings, master, dt);
    const sectionBias = snapshot.transport.sectionProgress;
    const warmth = clamp(0.5 + acc.accent * 0.3 + sectionBias * 0.25, 0, 1);
    return {
      enabled: settings.enabled,
      energy,
      hueShift: clamp(energy * 0.65 + warmth * 0.18, 0, 1),
      warmth,
      contrast: clamp(energy * 0.82 + master.moduleGlue * 0.24, 0, 1.2),
      connectionCount: acc.connectionCount
    };
  }

  private updateModuleEnergy(
    key: ModuleKey,
    acc: ModuleAccumulator,
    settings: ModuleSettings,
    master: MasterControls,
    dt: number
  ) {
    if (!settings.enabled || acc.connectionCount === 0) {
      const faded = approach(this.moduleEnergy.get(key) ?? 0, 0, dt, 2.2);
      this.moduleEnergy.set(key, faded);
      return faded;
    }

    const average = acc.sum / Math.max(1, acc.connectionCount);
    const shaped = softClip(average * (0.9 + settings.amount) + settings.bias * 0.45);
    const target = clamp(shaped * (0.6 + master.globalIntensity * 0.65), 0, 1.4);
    const current = this.moduleEnergy.get(key) ?? 0;
    const speed = target >= current
      ? lerp(6.8, 10.5, master.sceneSmoothing)
      : lerp(8.6, 1.9, clamp(settings.release * master.releaseSoftness, 0, 1));
    const next = damp(current, target, dt, speed);
    this.moduleEnergy.set(key, next);
    return next;
  }

  private updateModuleAccent(
    key: ModuleKey,
    accent: number,
    settings: ModuleSettings,
    master: MasterControls,
    dt: number
  ) {
    const current = this.moduleAccent.get(key) ?? 0;
    const boosted = settings.enabled ? Math.max(current, accent * (0.75 + settings.amount * 0.4)) : 0;
    const releaseRate = lerp(10.5, 2.4, clamp(settings.release * master.releaseSoftness, 0, 1));
    const next = approach(boosted, 0, dt, releaseRate);
    this.moduleAccent.set(key, next);
    return next;
  }
}

function resolveContinuousSignal(
  signal: SourceSignal,
  frame: LaneFrame | null,
  snapshot: EngineSnapshot
) {
  const transport = snapshot.transport;
  switch (signal) {
    case "beatPhase":
      return transport.beatPhase;
    case "barPhase":
      return transport.barPhase;
    case "sectionProgress":
      return transport.sectionProgress;
    case "attack":
    case "release":
    case "hit":
      return 0;
    default:
      return frame ? frame[signal] : 0;
  }
}

function summaryFor(
  key: ModuleKey,
  energy: number,
  accent: number,
  enabled: boolean,
  connectionCount: number
) {
  return {
    key,
    enabled,
    energy,
    primary: energy,
    accent,
    connectionCount
  };
}

function approach(current: number, target: number, dt: number, rate: number) {
  const delta = target - current;
  const maxStep = Math.abs(delta) * (1 - Math.exp(-rate * dt));
  if (Math.abs(delta) <= 0.0001) {
    return target;
  }
  return current + Math.sign(delta) * maxStep;
}

function damp(current: number, target: number, dt: number, rate: number) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function softClip(value: number) {
  return 1 - Math.exp(-Math.max(0, value));
}
