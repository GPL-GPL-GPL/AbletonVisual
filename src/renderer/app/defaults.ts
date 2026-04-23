import type {
  DebugSnapshot,
  EngineSnapshot,
  MasterControls,
  WorldFrame,
  WorldPatch
} from "./types";

export const CURRENT_SCHEMA = 5;

export const defaultMasterControls: MasterControls = {
  intensity: 1.0
};

export const defaultPatch: WorldPatch = {
  schema: CURRENT_SCHEMA,
  name: "Current World",
  worldSeed: 24031989,
  paletteSeed: 24031990,
  master: { ...defaultMasterControls },
  bindings: []
};

const defaultDebugSnapshot: DebugSnapshot = {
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
  session: {
    state: "idle",
    sessionId: "",
    schemaVersion: 0,
    peer: null,
    rejectReason: null,
    legacyMode: false,
    lastHelloMs: null,
    lastWelcomeMs: null
  },
  perf: {
    snapshotHz: 0,
    eventsPerSec: 0,
    packetsPerSec: 0,
    parseOkCount: 0,
    parseErrCount: 0
  },
  timestampMs: 0
};

export const defaultWorldFrame: WorldFrame = {
  time: 0,
  hueBase: 0.58,
  hueAccent: 0.08,
  aura: 0,
  bloom: 0,
  particleFlutter: 0,
  particleDensity: 0.16,
  cameraPush: 0,
  cameraOrbit: 0.14,
  idle: 0.4,
  sectionBlend: 0
};
