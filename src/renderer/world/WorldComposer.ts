import { defaultWorldFrame } from "../app/defaults";
import type { EngineSnapshot, ModuleFrame, WorldFrame, WorldPatch } from "../app/types";

export class WorldComposer {
  private time = 0;
  private hueBase = defaultWorldFrame.hueBase;
  private hueAccent = defaultWorldFrame.hueAccent;
  private sectionBlend = 0;
  private readonly seedHue: number;

  constructor(paletteSeed: number) {
    this.seedHue = fract(Math.sin(paletteSeed * 12.9898) * 43758.5453123);
  }

  reset(paletteSeed: number) {
    this.time = 0;
    this.hueBase = defaultWorldFrame.hueBase;
    this.hueAccent = defaultWorldFrame.hueAccent;
    this.sectionBlend = 0;
    const reseeded = fract(Math.sin(paletteSeed * 12.9898) * 43758.5453123);
    (this as { seedHue: number }).seedHue = reseeded;
  }

  update(snapshot: EngineSnapshot, patch: WorldPatch, modules: ModuleFrame, dt: number): WorldFrame {
    const masterLane = snapshot.lanes.find((lane) => lane.info.role === "master")?.frame ?? null;
    const averageLevel = averageConnectedLevel(snapshot);
    const sectionTarget = snapshot.transport.sectionProgress;
    const paletteEnergy = modules.palette.energy;
    const pulseEnergy = modules.pulse.energy + modules.pulse.hit * 0.65;
    const totalEnergy = averageModuleEnergy(modules);
    const ambientLevel = clamp(0.18 + (1 - totalEnergy) * 0.62, 0.12, 0.86);

    this.time += dt * (0.18 + patch.master.evolutionSpeedCeiling * 0.82 + averageLevel * 0.25);
    this.sectionBlend = damp(this.sectionBlend, sectionTarget, dt, 2.4);

    const targetHueBase = fract(
      this.seedHue +
        this.sectionBlend * 0.18 +
        paletteEnergy * 0.22 +
        (masterLane?.centroid ?? averageLevel) * 0.08 +
        this.time * 0.012
    );
    this.hueBase = dampAngle(this.hueBase, targetHueBase, dt, 1.3 + patch.master.sceneSmoothing * 2.1);

    const targetHueAccent = fract(
      this.hueBase +
        0.19 +
        modules.palette.warmth * 0.14 +
        modules.bloom.shimmer * 0.06 +
        pulseEnergy * 0.04
    );
    this.hueAccent = dampAngle(this.hueAccent, targetHueAccent, dt, 1.8 + patch.master.moduleGlue * 2.4);

    const masterIntensity = clamp(
      patch.master.globalIntensity * (0.82 + (masterLane?.level ?? averageLevel) * 0.42),
      0.2,
      1.4
    );

    return {
      time: this.time,
      hueBase: this.hueBase,
      hueAccent: this.hueAccent,
      pulse: clamp(pulseEnergy * masterIntensity, 0, 1.5),
      aura: clamp(modules.aura.energy * masterIntensity, 0, 1.3),
      bloom: clamp(modules.bloom.energy * (0.7 + modules.bloom.shimmer * 0.5), 0, 1.4),
      particleDensity: clamp(
        modules.particles.density * patch.master.densityCeiling + ambientLevel * 0.18,
        0.08,
        1.3
      ),
      particleSparkle: clamp(modules.particles.sparkle * (0.6 + masterIntensity * 0.25), 0, 1.4),
      cameraOrbit: clamp(0.16 + modules.camera.energy * 0.58 + averageLevel * 0.14, 0.12, 1.25),
      cameraPunch: clamp(modules.camera.punch * masterIntensity, 0, 1.4),
      contour: clamp(0.18 + modules.pulse.flare * 0.3 + modules.bloom.shimmer * 0.26, 0, 1.3),
      contrast: clamp(0.24 + modules.palette.contrast * 0.55 + modules.camera.energy * 0.1, 0.1, 1.35),
      blend: clamp(patch.master.sceneBlend * 0.72 + totalEnergy * 0.24, 0.12, 1),
      idle: ambientLevel,
      sectionBlend: this.sectionBlend
    };
  }
}

function averageConnectedLevel(snapshot: EngineSnapshot) {
  const frames = snapshot.lanes
    .filter((lane) => lane.info.connected && lane.frame)
    .map((lane) => lane.frame!.level);
  if (frames.length === 0) {
    return 0;
  }
  return frames.reduce((sum, value) => sum + value, 0) / frames.length;
}

function averageModuleEnergy(modules: ModuleFrame) {
  const values = [
    modules.pulse.energy,
    modules.aura.energy,
    modules.bloom.energy,
    modules.particles.energy,
    modules.camera.energy,
    modules.palette.energy
  ];
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function damp(current: number, target: number, dt: number, rate: number) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

function dampAngle(current: number, target: number, dt: number, rate: number) {
  const delta = wrapSigned(target - current);
  return fract(current + delta * (1 - Math.exp(-rate * dt)));
}

function fract(value: number) {
  return value - Math.floor(value);
}

function wrapSigned(value: number) {
  if (value > 0.5) {
    return value - 1;
  }
  if (value < -0.5) {
    return value + 1;
  }
  return value;
}
