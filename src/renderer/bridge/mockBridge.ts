import { defaultEngineSnapshot } from "../app/defaults";
import type { EngineSnapshot, LaneEvent, LaneSnapshot } from "../app/types";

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
      ...structuredClone(defaultEngineSnapshot),
      lanes: [
        createLane("mock-kick", "Kick", "lane", "Kick Track"),
        createLane("mock-hats", "Hats", "lane", "Hat Track"),
        createLane("mock-bass", "Bass", "lane", "Bass Track")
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

  async discoverLanes(): Promise<void> {
    this.snapshot = {
      ...this.snapshot,
      lanes: []
    };
    this.emit();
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

    // Each lane gets its own independent hit cadence for realistic testing.
    const laneHitInterval: Record<string, number> = {
      Kick: 500,       // every half second
      Hats: 125,       // 16th notes at 120 BPM-ish
      Bass: 1000       // every second
    };
    const nextHitAt: Record<string, number> = {};

    const tick = () => {
      this.tickHandle = window.setTimeout(tick, 1000 / 30);
      const now = Date.now();
      let eventsThisTick = 0;

      const lanes = this.snapshot.lanes.map((lane) => {
        const name = lane.info.laneName;
        const interval = laneHitInterval[name] ?? 750;
        const nextAt = nextHitAt[name] ?? now + Math.random() * interval;
        const recentEvents: LaneEvent[] = lane.recentEvents.filter(
          (event) => now - event.timestampMs < 1500
        );
        if (now >= nextAt) {
          const strength = clamp(0.6 + Math.random() * 0.35, 0, 1);
          recentEvents.push({
            laneId: lane.info.laneId,
            timestampMs: now,
            type: "hit",
            strength
          });
          eventsThisTick += 1;
          nextHitAt[name] = now + interval * (0.85 + Math.random() * 0.3);
        } else if (!(name in nextHitAt)) {
          nextHitAt[name] = nextAt;
        }
        return {
          info: { ...lane.info, connected: true, lastSeenMs: now },
          frame: null,
          recentEvents
        } satisfies LaneSnapshot;
      });

      this.snapshot = {
        ...this.snapshot,
        timestampMs: now,
        lanes,
        debug: {
          ...this.snapshot.debug,
          packetCount: this.snapshot.debug.packetCount + eventsThisTick,
          laneCount: lanes.length,
          connectedLaneCount: lanes.length,
          laneEventCount: this.snapshot.debug.laneEventCount + eventsThisTick,
          registerCount: this.snapshot.debug.registerCount || lanes.length,
          lastSender: "127.0.0.1:mock",
          lastPacketMs: now
        },
        perf: {
          ...this.snapshot.perf,
          snapshotHz: 30,
          eventsPerSec: eventsThisTick * 30,
          packetsPerSec: eventsThisTick * 30
        }
      };
      this.emit();
    };

    tick();
  }
}

function createLane(laneId: string, laneName: string, role: "lane" | "master", trackName: string): LaneSnapshot {
  return {
    info: {
      laneId,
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

function cloneSnapshot(snapshot: EngineSnapshot): EngineSnapshot {
  return {
    ...snapshot,
    transport: { ...snapshot.transport },
    debug: {
      ...snapshot.debug,
      events: snapshot.debug.events.map((event) => ({ ...event }))
    },
    perf: { ...snapshot.perf },
    lanes: snapshot.lanes.map((lane) => ({
      info: { ...lane.info },
      frame: lane.frame ? { ...lane.frame } : null,
      recentEvents: lane.recentEvents.map((event) => ({ ...event }))
    }))
  };
}
