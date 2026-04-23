import type { BehaviorKey } from "./types";

export interface BehaviorDefinition {
  key: BehaviorKey;
  displayName: string;
  tagline: string;
  description: string;
  defaultDecayMs: number;
  defaultColor: string;
}

export const behaviorRegistry: Record<BehaviorKey, BehaviorDefinition> = {
  ringEmanator: {
    key: "ringEmanator",
    displayName: "Ring Emanator",
    tagline: "Rings expand outward on every hit",
    description: "Each hit spawns an expanding ring. Decay controls ring lifetime.",
    defaultDecayMs: 900,
    defaultColor: "#6fb8ff"
  },
  softFlutter: {
    key: "softFlutter",
    displayName: "Soft Flutter",
    tagline: "Particle burst on hit",
    description: "Each hit throws a puff of particles outward. Decay controls fade.",
    defaultDecayMs: 1200,
    defaultColor: "#d5a4ff"
  },
  glowHalo: {
    key: "glowHalo",
    displayName: "Glow Halo",
    tagline: "Halo pulse on hit",
    description: "Each hit pulses the ambient halo. Decay controls the aura fade.",
    defaultDecayMs: 600,
    defaultColor: "#ffd27a"
  },
  bloomBreath: {
    key: "bloomBreath",
    displayName: "Bloom Breath",
    tagline: "Scene bloom pulses on hit",
    description: "Each hit inflates the scene bloom. Decay controls the deflate time.",
    defaultDecayMs: 1500,
    defaultColor: "#ff7ac4"
  },
  bassPush: {
    key: "bassPush",
    displayName: "Bass Push",
    tagline: "Camera kick on hit",
    description: "Each hit pushes the camera toward the core. Decay controls return.",
    defaultDecayMs: 800,
    defaultColor: "#7affb8"
  },
  hueDrift: {
    key: "hueDrift",
    displayName: "Hue Drift",
    tagline: "Palette nudges on hit",
    description: "Each hit advances the scene hue by a small step. Decay controls smoothing.",
    defaultDecayMs: 2000,
    defaultColor: "#8aa4ff"
  }
};

export const behaviorList: BehaviorDefinition[] = [
  behaviorRegistry.ringEmanator,
  behaviorRegistry.softFlutter,
  behaviorRegistry.glowHalo,
  behaviorRegistry.bloomBreath,
  behaviorRegistry.bassPush,
  behaviorRegistry.hueDrift
];
