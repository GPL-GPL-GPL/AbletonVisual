export type LaneRole = "lane" | "master";
export type LaneEventType = "attack" | "release" | "hit";

export interface LaneInfo {
  laneId: string;
  laneName: string;
  role: LaneRole;
  trackName: string;
  connected: boolean;
  lastSeenMs: number | null;
}

export interface LaneFrame {
  laneId: string;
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
  laneId: string;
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

export interface SessionSnapshot {
  state: "idle" | "listening" | "welcomed" | "streaming" | "degraded";
  sessionId: string;
  schemaVersion: number;
  peer: string | null;
  rejectReason: string | null;
  legacyMode: boolean;
  lastHelloMs: number | null;
  lastWelcomeMs: number | null;
}

export interface PerfSnapshot {
  snapshotHz: number;
  eventsPerSec: number;
  packetsPerSec: number;
  parseOkCount: number;
  parseErrCount: number;
}

export interface EngineSnapshot {
  lanes: LaneSnapshot[];
  transport: TransportFrame;
  debug: DebugSnapshot;
  session: SessionSnapshot;
  perf: PerfSnapshot;
  timestampMs: number;
}

export type BehaviorKey =
  | "ringEmanator"
  | "softFlutter"
  | "glowHalo"
  | "bloomBreath"
  | "bassPush"
  | "hueDrift";

export type BeatDivision = 1 | 2 | 4 | 8 | 16;

export interface Binding {
  id: string;
  laneName: string;
  behaviorKey: BehaviorKey;
  color: string;
  sensitivity: number;
  decayMs: number;
  beatDivision: BeatDivision;
}

export type BindingStatusKind = "active" | "idle" | "missingLane" | "masterLane";

export interface BindingStatus {
  bindingId: string;
  kind: BindingStatusKind;
  note: string | null;
}

export interface BindingStatusSummary {
  entries: BindingStatus[];
  warningCount: number;
}

export interface BindingTrigger {
  timestampMs: number;
  strength: number;
}

export interface BindingActivation {
  bindingId: string;
  behaviorKey: BehaviorKey;
  laneName: string;
  sensitivity: number;
  color: string;
  value: number;
  accent: number;
  hitCount: number;
  trigger: BindingTrigger | null;
}

export interface MasterControls {
  intensity: number;
}

export interface WorldPatch {
  schema: number;
  name: string;
  worldSeed: number;
  paletteSeed: number;
  master: MasterControls;
  bindings: Binding[];
}

export interface WorldFrame {
  time: number;
  hueBase: number;
  hueAccent: number;
  aura: number;
  bloom: number;
  particleFlutter: number;
  particleDensity: number;
  cameraPush: number;
  cameraOrbit: number;
  idle: number;
  sectionBlend: number;
}
