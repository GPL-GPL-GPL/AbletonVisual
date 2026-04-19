import { describe, expect, it } from "vitest";
import { defaultEngineSnapshot, defaultPatch } from "../app/defaults";
import type { EngineSnapshot, LaneSnapshot, RouteConnection } from "../app/types";
import { ModuleEngine } from "./ModuleEngine";

describe("ModuleEngine", () => {
  it("fires pulse only when a hit route actually receives hit events", () => {
    const engine = new ModuleEngine();
    const snapshot = buildSnapshot([
      laneWithEvent("Kick Lane", "lane", "Kick Track", "hit", 0.92)
    ]);
    const patch = withRoutes([
      {
        id: "pulse-hit",
        sourceLane: "Kick Lane",
        sourceSignal: "hit",
        targetModule: "pulse",
        amount: 1,
        smoothing: 0.2,
        mode: "event"
      }
    ]);

    const frame = engine.update(snapshot, patch, 1 / 30);
    expect(frame.pulse.hit).toBeGreaterThan(0.2);
    expect(frame.aura.energy).toBeLessThan(0.05);
  });

  it("lets bright continuous lanes drive bloom without inventing pulse hits", () => {
    const engine = new ModuleEngine();
    const snapshot = buildSnapshot([
      laneFrame("Hat Lane", "lane", "Hat Track", {
        level: 0.42,
        highMid: 0.88,
        presence: 0.74,
        air: 0.66,
        flux: 0.53
      })
    ]);
    const patch = withRoutes([
      {
        id: "bloom-high",
        sourceLane: "Hat Lane",
        sourceSignal: "highMid",
        targetModule: "bloom",
        amount: 1,
        smoothing: 0.2,
        mode: "continuous"
      }
    ]);

    let frame = engine.update(snapshot, patch, 1 / 30);
    for (let index = 0; index < 5; index += 1) {
      frame = engine.update(snapshot, patch, 1 / 30);
    }
    expect(frame.bloom.energy).toBeGreaterThan(0.2);
    expect(frame.pulse.hit).toBeLessThan(0.05);
  });

  it("lets Master routes fall back to a live lane when no master lane is present", () => {
    const engine = new ModuleEngine();
    const snapshot = buildSnapshot([
      laneWithEvent("Kick Lane", "lane", "Kick Track", "hit", 0.94)
    ]);
    const patch = withRoutes([
      {
        id: "pulse-master-fallback",
        sourceLane: "Master",
        sourceSignal: "hit",
        targetModule: "pulse",
        amount: 1,
        smoothing: 0.2,
        mode: "event"
      }
    ]);

    const frame = engine.update(snapshot, patch, 1 / 30);
    expect(frame.pulse.hit).toBeGreaterThan(0.2);
  });
});

function withRoutes(routes: RouteConnection[]) {
  return {
    ...structuredClone(defaultPatch),
    routes
  };
}

function buildSnapshot(lanes: LaneSnapshot[]): EngineSnapshot {
  return {
    ...structuredClone(defaultEngineSnapshot),
    timestampMs: Date.now(),
    lanes,
    debug: {
      ...structuredClone(defaultEngineSnapshot.debug),
      laneCount: lanes.length,
      connectedLaneCount: lanes.length
    }
  };
}

function laneFrame(
  laneName: string,
  role: "lane" | "master",
  trackName: string,
  values: Partial<NonNullable<LaneSnapshot["frame"]>>
): LaneSnapshot {
  return {
    info: {
      laneName,
      role,
      trackName,
      connected: true,
      lastSeenMs: Date.now()
    },
    frame: {
      laneName,
      timestampMs: Date.now(),
      level: 0,
      rms: 0,
      peak: 0,
      sub: 0,
      bass: 0,
      lowMid: 0,
      highMid: 0,
      presence: 0,
      air: 0,
      centroid: 0,
      flux: 0,
      gate: 0,
      sustain: 0,
      ...values
    },
    recentEvents: []
  };
}

function laneWithEvent(
  laneName: string,
  role: "lane" | "master",
  trackName: string,
  type: "attack" | "release" | "hit",
  strength: number
) {
  return {
    ...laneFrame(laneName, role, trackName, {
      level: strength,
      peak: strength,
      bass: strength
    }),
    recentEvents: [
      {
        laneName,
        timestampMs: Date.now(),
        type,
        strength
      }
    ]
  };
}
