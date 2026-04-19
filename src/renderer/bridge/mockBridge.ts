import { defaultEngineSnapshot } from "../app/defaults";
import type { EngineSnapshot, LaneEvent, LaneFrame, LaneSnapshot } from "../app/types";

type EngineListener = (snapshot: EngineSnapshot) => void;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export class MockBridge {
  private readonly listeners = new Set<EngineListener>();
  private snapshot: EngineSnapshot = structuredClone(defaultEngineSnapshot);
  private tickHandle = 0;

  constructor() {
    this.snapshot = {
      ...defaultEngineSnapshot,
      lanes: [
        createLane("Master", "master", "Master"),
        createLane("Hats Bloom", "lane", "Hat Track"),
        createLane("Bass Aura", "lane", "Bass Track"),
        createLane("Kick Pulse", "lane", "Kick Track")
      ]
    };
    this.startTicker();
  }

  async getEngineSnapshot(): Promise<EngineSnapshot> {
    return cloneSnapshot(this.snapshot);
  }

  async onEngineSnapshot(listener: EngineListener): Promise<() => void> {
    this.listeners.add(listener);
    listener(cloneSnapshot(this.snapshot));
    return () => this.listeners.delete(listener);
  }

  private emit() {
    const snapshot = cloneSnapshot(this.snapshot);
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private startTicker() {
    if (this.tickHandle) {
      return;
    }

    let lastHitAt = performance.now();
    const tick = () => {
      this.tickHandle = window.setTimeout(tick, 1000 / 30);
      const now = performance.now();
      const seconds = now * 0.001;
      const bpm = 124;
      const beatDuration = 60 / bpm;
      const beatPhase = ((seconds / beatDuration) % 1 + 1) % 1;
      const barPhase = ((seconds / (beatDuration * 4)) % 1 + 1) % 1;
      const hitWindow = beatPhase < 0.075 && now - lastHitAt > beatDuration * 700;
      if (hitWindow) {
        lastHitAt = now;
      }

      const lanes = this.snapshot.lanes.map((lane) => {
        const isMaster = lane.info.role === "master";
        const base = lane.info.laneName.includes("Bass")
          ? 0.68
          : lane.info.laneName.includes("Hats")
            ? 0.42
            : lane.info.laneName.includes("Kick")
              ? 0.74
              : 0.52;
        const animated = isMaster
          ? 0.55 + Math.sin(seconds * 0.7) * 0.16 + (beatPhase < 0.1 ? 0.18 : 0)
          : lane.info.laneName.includes("Bass")
            ? 0.4 + Math.max(0, Math.sin(seconds * 1.1 + 0.4)) * 0.42
            : lane.info.laneName.includes("Hats")
              ? 0.16 + Math.max(0, Math.sin(seconds * 8.4)) * 0.46
              : 0.18 + (beatPhase < 0.08 ? 0.82 : 0.06);

        const frame = buildFrame(lane.info.laneName, Date.now(), base, animated, beatPhase, barPhase, isMaster);
        const recentEvents = updateEvents(lane.recentEvents, lane.info.laneName, frame, hitWindow, isMaster);
        return {
          info: {
            ...lane.info,
            connected: true,
            lastSeenMs: Date.now()
          },
          frame,
          recentEvents
        } satisfies LaneSnapshot;
      });

      this.snapshot = {
        timestampMs: Date.now(),
        lanes,
        transport: {
          bpm,
          beatPhase,
          barPhase,
          isPlaying: true,
          sectionName: barPhase < 0.5 ? "Verse Bloom" : "Drop Aura",
          sectionProgress: barPhase
        },
        debug: {
          packetCount: this.snapshot.debug.packetCount + lanes.length,
          laneCount: lanes.length,
          connectedLaneCount: lanes.length,
          laneFrameCount: this.snapshot.debug.laneFrameCount + lanes.length,
          laneEventCount: this.snapshot.debug.laneEventCount + (hitWindow ? 2 : 0),
          registerCount: this.snapshot.debug.registerCount || lanes.length,
          lastSender: "127.0.0.1:mock",
          lastPacketMs: Date.now(),
          lastRegistration: "Mock lanes seeded",
          lastLaneEvent: hitWindow ? "Kick Pulse hit 0.94" : this.snapshot.debug.lastLaneEvent,
          events: [
            ...this.snapshot.debug.events.slice(-23),
            {
              timestampMs: Date.now(),
              level: "debug",
              source: "mock",
              message: `heartbeat bpm=${bpm} section=${barPhase < 0.5 ? "Verse Bloom" : "Drop Aura"}`
            }
          ]
        }
      };
      this.emit();
    };

    tick();
  }
}

function createLane(laneName: string, role: "lane" | "master", trackName: string): LaneSnapshot {
  return {
    info: {
      laneName,
      role,
      trackName,
      connected: true,
      lastSeenMs: Date.now()
    },
    frame: null,
    recentEvents: []
  };
}

function buildFrame(
  laneName: string,
  timestampMs: number,
  base: number,
  animated: number,
  beatPhase: number,
  barPhase: number,
  isMaster: boolean
): LaneFrame {
  const sub = clamp(laneName.includes("Bass") ? animated : animated * 0.24, 0, 1);
  const bass = clamp(laneName.includes("Kick") ? animated : animated * 0.42, 0, 1);
  const highMid = clamp(laneName.includes("Hats") ? animated : animated * 0.25, 0, 1);
  const presence = clamp(laneName.includes("Hats") ? animated * 0.72 : animated * 0.28, 0, 1);
  const air = clamp(laneName.includes("Hats") ? animated * 0.65 : animated * 0.18, 0, 1);
  return {
    laneName,
    timestampMs,
    level: clamp(animated, 0, 1),
    rms: clamp(animated * 0.82, 0, 1),
    peak: clamp(animated * 0.94 + (beatPhase < 0.08 ? 0.1 : 0), 0, 1),
    sub,
    bass,
    lowMid: clamp(base * 0.35 + animated * 0.22, 0, 1),
    highMid,
    presence,
    air,
    centroid: clamp((air * 0.7 + presence * 0.4 + (isMaster ? barPhase : 0.15)) / 1.3, 0, 1),
    flux: clamp(Math.abs(Math.sin(timestampMs * 0.003 + base)), 0, 1),
    gate: animated > 0.24 ? 1 : 0,
    sustain: clamp(animated * 0.76, 0, 1)
  };
}

function updateEvents(
  existing: LaneEvent[],
  laneName: string,
  frame: LaneFrame,
  hitWindow: boolean,
  isMaster: boolean
) {
  const recent = existing.filter((event) => Date.now() - event.timestampMs < 1200);
  if (hitWindow && (laneName.includes("Kick") || isMaster)) {
    recent.push({
      laneName,
      timestampMs: Date.now(),
      type: "hit",
      strength: clamp(frame.peak, 0, 1)
    });
  } else if (frame.gate > 0.8 && laneName.includes("Bass") && Math.random() > 0.78) {
    recent.push({
      laneName,
      timestampMs: Date.now(),
      type: "attack",
      strength: frame.sustain
    });
  }
  return recent.slice(-12);
}

function cloneSnapshot(snapshot: EngineSnapshot): EngineSnapshot {
  return {
    ...snapshot,
    transport: { ...snapshot.transport },
    debug: {
      ...snapshot.debug,
      events: snapshot.debug.events.map((event) => ({ ...event }))
    },
    lanes: snapshot.lanes.map((lane) => ({
      info: { ...lane.info },
      frame: lane.frame ? { ...lane.frame } : null,
      recentEvents: lane.recentEvents.map((event) => ({ ...event }))
    }))
  };
}
