import type {
  DebugSnapshot,
  EngineSnapshot,
  MasterControls,
  ModuleFrame,
  ModuleKey,
  ModuleSettingsMap,
  RouteConnection,
  SourceSignal,
  WorldFrame,
  WorldPatch
} from "./types";

const moduleKeys: ModuleKey[] = ["pulse", "aura", "bloom", "particles", "camera", "palette"];

export const moduleOptions = moduleKeys;

export const sourceSignalOptions: Record<"continuous" | "event" | "gate", SourceSignal[]> = {
  continuous: [
    "level",
    "rms",
    "peak",
    "sub",
    "bass",
    "lowMid",
    "highMid",
    "presence",
    "air",
    "centroid",
    "flux",
    "beatPhase",
    "barPhase",
    "sectionProgress"
  ],
  event: ["attack", "release", "hit"],
  gate: ["gate", "sustain"]
};

export const defaultMasterControls: MasterControls = {
  sceneSmoothing: 0.42,
  globalIntensity: 0.92,
  moduleGlue: 0.48,
  releaseSoftness: 0.56,
  evolutionSpeedCeiling: 0.58,
  densityCeiling: 0.74,
  sceneBlend: 0.62
};

function defaultModuleSettings(): ModuleSettingsMap {
  return {
    pulse: { enabled: true, amount: 1, bias: 0, release: 0.28 },
    aura: { enabled: true, amount: 1, bias: 0.08, release: 0.62 },
    bloom: { enabled: true, amount: 0.96, bias: 0.04, release: 0.48 },
    particles: { enabled: true, amount: 0.88, bias: 0, release: 0.38 },
    camera: { enabled: true, amount: 0.72, bias: 0, release: 0.34 },
    palette: { enabled: true, amount: 0.7, bias: 0.12, release: 0.5 }
  };
}

export function createDefaultRouteConnection(targetModule: ModuleKey, sourceLane = "Master"): RouteConnection {
  return {
    id: crypto.randomUUID(),
    sourceLane,
    sourceSignal: targetModule === "pulse" ? "hit" : targetModule === "aura" ? "sustain" : "level",
    targetModule,
    amount: 0.8,
    smoothing: 0.4,
    mode: targetModule === "pulse" ? "event" : targetModule === "aura" ? "gate" : "continuous"
  };
}

export const defaultPatch: WorldPatch = {
  version: 2,
  name: "Current World",
  worldSeed: 24031989,
  paletteSeed: 24031990,
  master: { ...defaultMasterControls },
  modules: defaultModuleSettings(),
  routes: [
    { ...createDefaultRouteConnection("pulse", "Master"), sourceSignal: "hit", mode: "event", amount: 0.95 },
    { ...createDefaultRouteConnection("aura", "Master"), sourceSignal: "sustain", mode: "gate", amount: 0.75 },
    { ...createDefaultRouteConnection("bloom", "Master"), sourceSignal: "presence", mode: "continuous", amount: 0.65 },
    { ...createDefaultRouteConnection("particles", "Master"), sourceSignal: "highMid", mode: "continuous", amount: 0.58 },
    { ...createDefaultRouteConnection("camera", "Master"), sourceSignal: "bass", mode: "continuous", amount: 0.54 },
    { ...createDefaultRouteConnection("palette", "Master"), sourceSignal: "sectionProgress", mode: "continuous", amount: 0.52 }
  ]
};

export const defaultDebugSnapshot: DebugSnapshot = {
  packetCount: 0,
  laneCount: 0,
  connectedLaneCount: 0,
  laneFrameCount: 0,
  laneEventCount: 0,
  registerCount: 0,
  lastSender: null,
  lastPacketMs: null,
  lastRegistration: null,
  lastLaneEvent: null,
  events: []
};

export const defaultEngineSnapshot: EngineSnapshot = {
  lanes: [],
  transport: {
    bpm: null,
    beatPhase: 0,
    barPhase: 0,
    isPlaying: false,
    sectionName: null,
    sectionProgress: 0
  },
  debug: defaultDebugSnapshot,
  timestampMs: 0
};

export const defaultModuleFrame: ModuleFrame = {
  pulse: { enabled: true, energy: 0, hit: 0, flare: 0, connectionCount: 0 },
  aura: { enabled: true, energy: 0, sustain: 0, release: 0, connectionCount: 0 },
  bloom: { enabled: true, energy: 0, shimmer: 0, connectionCount: 0 },
  particles: { enabled: true, energy: 0, sparkle: 0, density: 0, connectionCount: 0 },
  camera: { enabled: true, energy: 0, punch: 0, connectionCount: 0 },
  palette: { enabled: true, energy: 0, hueShift: 0, warmth: 0, contrast: 0, connectionCount: 0 },
  summaries: moduleKeys.map((key) => ({
    key,
    enabled: true,
    energy: 0,
    primary: 0,
    accent: 0,
    connectionCount: 0
  }))
};

export const defaultWorldFrame: WorldFrame = {
  time: 0,
  hueBase: 0.58,
  hueAccent: 0.08,
  pulse: 0,
  aura: 0.16,
  bloom: 0.12,
  particleDensity: 0.2,
  particleSparkle: 0.1,
  cameraOrbit: 0.15,
  cameraPunch: 0,
  contour: 0.18,
  contrast: 0.3,
  blend: defaultMasterControls.sceneBlend,
  idle: 0.4,
  sectionBlend: 0
};
