import { defaultWorldFrame } from "../app/defaults";
import type {
  BindingActivation,
  EngineSnapshot,
  WorldFrame,
  WorldPatch
} from "../app/types";

export class WorldComposer {
  private time = 0;
  private hueBase = defaultWorldFrame.hueBase;
  private hueAccent = defaultWorldFrame.hueAccent;
  private sectionBlend = 0;
  private idle = defaultWorldFrame.idle;
  private seedHue: number;

  constructor(paletteSeed: number) {
    this.seedHue = fract(Math.sin(paletteSeed * 12.9898) * 43758.5453123);
  }

  reset(paletteSeed: number) {
    this.time = 0;
    this.hueBase = defaultWorldFrame.hueBase;
    this.hueAccent = defaultWorldFrame.hueAccent;
    this.sectionBlend = 0;
    this.idle = defaultWorldFrame.idle;
    this.seedHue = fract(Math.sin(paletteSeed * 12.9898) * 43758.5453123);
  }

  update(
    snapshot: EngineSnapshot,
    _patch: WorldPatch,
    activations: BindingActivation[],
    dt: number
  ): WorldFrame {
    const sectionTarget = snapshot.transport.sectionProgress;
    this.sectionBlend = damp(this.sectionBlend, sectionTarget, dt, 2.4);

    let aura = 0;
    let bloom = 0;
    let particleFlutter = 0;
    let cameraPush = 0;
    let hueDrift = 0;
    let totalEnergy = 0;
    let activeCount = 0;

    for (const activation of activations) {
      totalEnergy += activation.value;
      if (activation.value > 0.04 || activation.trigger) {
        activeCount += 1;
      }
      switch (activation.behaviorKey) {
        case "glowHalo":
          aura += activation.value;
          break;
        case "bloomBreath":
          bloom += activation.value;
          break;
        case "softFlutter":
          particleFlutter += activation.value;
          break;
        case "bassPush":
          cameraPush += activation.value;
          break;
        case "hueDrift":
          hueDrift += activation.value;
          break;
        case "ringEmanator":
          // Rings spawn in WorldScene per-trigger; nothing to aggregate here.
          break;
      }
    }

    const idleTarget = activeCount === 0 ? 0.6 : clamp(0.4 - totalEnergy * 0.2, 0.05, 0.6);
    this.idle = damp(this.idle, idleTarget, dt, 1.2);
    this.time += dt * (0.18 + this.idle * 0.12 + Math.min(0.6, totalEnergy * 0.18));

    const targetHueBase = fract(this.seedHue + this.sectionBlend * 0.18 + hueDrift * 0.18 + this.time * 0.012);
    this.hueBase = dampAngle(this.hueBase, targetHueBase, dt, 2.1);

    const targetHueAccent = fract(this.hueBase + 0.19 + bloom * 0.06 + aura * 0.04);
    this.hueAccent = dampAngle(this.hueAccent, targetHueAccent, dt, 2.4);

    const cameraOrbit = clamp(0.14 + totalEnergy * 0.18, 0.12, 1.2);
    const particleDensity = clamp(0.16 + particleFlutter * 0.5 + aura * 0.1, 0.12, 1.2);

    return {
      time: this.time,
      hueBase: this.hueBase,
      hueAccent: this.hueAccent,
      aura: clamp(aura, 0, 1.5),
      bloom: clamp(bloom, 0, 1.5),
      particleFlutter: clamp(particleFlutter, 0, 1.5),
      particleDensity,
      cameraPush: clamp(cameraPush, 0, 1.5),
      cameraOrbit,
      idle: this.idle,
      sectionBlend: this.sectionBlend
    };
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function damp(current: number, target: number, dt: number, rate: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

function dampAngle(current: number, target: number, dt: number, rate: number): number {
  const delta = wrapSigned(target - current);
  return fract(current + delta * (1 - Math.exp(-rate * dt)));
}

function fract(value: number): number {
  return value - Math.floor(value);
}

function wrapSigned(value: number): number {
  if (value > 0.5) {
    return value - 1;
  }
  if (value < -0.5) {
    return value + 1;
  }
  return value;
}
