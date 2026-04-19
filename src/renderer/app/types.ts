export type LaneRole = "lane" | "master";
export type LaneEventType = "attack" | "release" | "hit";
export type ModuleKey = "pulse" | "aura" | "bloom" | "particles" | "camera" | "palette";
export type ConnectionMode = "continuous" | "event" | "gate";
export type SourceSignal =
  | "level"
  | "rms"
  | "peak"
  | "sub"
  | "bass"
  | "lowMid"
  | "highMid"
  | "presence"
  | "air"
  | "centroid"
  | "flux"
  | "gate"
  | "sustain"
  | "attack"
  | "release"
  | "hit"
  | "beatPhase"
  | "barPhase"
  | "sectionProgress";

export interface LaneInfo {
  laneName: string;
  role: LaneRole;
  trackName: string;
  connected: boolean;
  lastSeenMs: number | null;
}

export interface LaneFrame {
  laneName: string;
  timestampMs: number;
  level: number;
  rms: number;
  peak: number;
  sub: number;
  bass: number;
  lowMid: number;
  highMid: number;
  presence: number;
  air: number;
  centroid: number;
  flux: number;
  gate: number;
  sustain: number;
}

export interface LaneEvent {
  laneName: string;
  timestampMs: number;
  type: LaneEventType;
  strength: number;
}

export interface TransportFrame {
  bpm: number | null;
  beatPhase: number;
  barPhase: number;
  isPlaying: boolean;
  sectionName: string | null;
  sectionProgress: number;
}

export interface DebugEvent {
  timestampMs: number;
  level: string;
  source: string;
  message: string;
}

export interface DebugSnapshot {
  packetCount: number;
  laneCount: number;
  connectedLaneCount: number;
  laneFrameCount: number;
  laneEventCount: number;
  registerCount: number;
  lastSender: string | null;
  lastPacketMs: number | null;
  lastRegistration: string | null;
  lastLaneEvent: string | null;
  events: DebugEvent[];
}

export interface LaneSnapshot {
  info: LaneInfo;
  frame: LaneFrame | null;
  recentEvents: LaneEvent[];
}

export interface EngineSnapshot {
  lanes: LaneSnapshot[];
  transport: TransportFrame;
  debug: DebugSnapshot;
  timestampMs: number;
}

export interface RouteConnection {
  id: string;
  sourceLane: string;
  sourceSignal: SourceSignal;
  targetModule: ModuleKey;
  amount: number;
  smoothing: number;
  mode: ConnectionMode;
}

export type RouteResolutionKind =
  | "exact"
  | "master"
  | "connectedFallback"
  | "registeredFallback"
  | "missingLane"
  | "noLanes";

export interface RouteStatusEntry {
  routeId: string;
  targetModule: ModuleKey;
  requestedLane: string;
  resolvedLaneName: string | null;
  resolutionKind: RouteResolutionKind;
  summary: string;
  warning: string | null;
}

export interface RouteResolutionSummary {
  hasActiveMasterLane: boolean;
  activeMasterLaneName: string | null;
  unresolvedCount: number;
  warningCount: number;
  entries: RouteStatusEntry[];
}

export interface ModuleSettings {
  enabled: boolean;
  amount: number;
  bias: number;
  release: number;
}

export type ModuleSettingsMap = Record<ModuleKey, ModuleSettings>;

export interface MasterControls {
  sceneSmoothing: number;
  globalIntensity: number;
  moduleGlue: number;
  releaseSoftness: number;
  evolutionSpeedCeiling: number;
  densityCeiling: number;
  sceneBlend: number;
}

export interface WorldPatch {
  version: number;
  name: string;
  worldSeed: number;
  paletteSeed: number;
  master: MasterControls;
  modules: ModuleSettingsMap;
  routes: RouteConnection[];
}

export interface ModuleSummary {
  key: ModuleKey;
  enabled: boolean;
  energy: number;
  primary: number;
  accent: number;
  connectionCount: number;
}

export interface ModuleFrame {
  pulse: { energy: number; hit: number; flare: number; connectionCount: number; enabled: boolean };
  aura: { energy: number; sustain: number; release: number; connectionCount: number; enabled: boolean };
  bloom: { energy: number; shimmer: number; connectionCount: number; enabled: boolean };
  particles: { energy: number; sparkle: number; density: number; connectionCount: number; enabled: boolean };
  camera: { energy: number; punch: number; connectionCount: number; enabled: boolean };
  palette: { energy: number; hueShift: number; warmth: number; contrast: number; connectionCount: number; enabled: boolean };
  summaries: ModuleSummary[];
}

export interface WorldFrame {
  time: number;
  hueBase: number;
  hueAccent: number;
  pulse: number;
  aura: number;
  bloom: number;
  particleDensity: number;
  particleSparkle: number;
  cameraOrbit: number;
  cameraPunch: number;
  contour: number;
  contrast: number;
  blend: number;
  idle: number;
  sectionBlend: number;
}
