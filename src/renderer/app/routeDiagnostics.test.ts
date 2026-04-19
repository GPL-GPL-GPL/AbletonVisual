import { describe, expect, it } from "vitest";
import { defaultEngineSnapshot, defaultPatch } from "./defaults";
import { buildRouteDiagnostics } from "./routeDiagnostics";
import type { EngineSnapshot, LaneSnapshot, RouteConnection } from "./types";

describe("route diagnostics", () => {
  it("resolves Master routes to the live master lane when present", () => {
    const diagnostics = buildRouteDiagnostics(
      withRoutes([
        {
          id: "camera-master",
          sourceLane: "Master",
          sourceSignal: "bass",
          targetModule: "camera",
          amount: 1,
          smoothing: 0.3,
          mode: "continuous"
        }
      ]),
      buildSnapshot([
        laneFrame("Arrangement Master", "master", "Master Track", { bass: 0.76 }),
        laneFrame("Kick Lane", "lane", "Kick Track", { bass: 0.91 })
      ])
    );

    expect(diagnostics.entries[0].resolutionKind).toBe("master");
    expect(diagnostics.entries[0].resolvedLaneName).toBe("Arrangement Master");
    expect(diagnostics.entries[0].warning).toBeNull();
  });

  it("falls back Master routes to the first connected lane when no master lane is live", () => {
    const diagnostics = buildRouteDiagnostics(
      withRoutes([
        {
          id: "pulse-master-fallback",
          sourceLane: "Master",
          sourceSignal: "hit",
          targetModule: "pulse",
          amount: 1,
          smoothing: 0.2,
          mode: "event"
        }
      ]),
      buildSnapshot([
        laneFrame("Kick Lane", "lane", "Kick Track", { level: 0.82 })
      ])
    );

    expect(diagnostics.entries[0].resolutionKind).toBe("connectedFallback");
    expect(diagnostics.entries[0].resolvedLaneName).toBe("Kick Lane");
    expect(diagnostics.entries[0].warning).toContain("No live master lane");
  });

  it("warns when a named lane is missing and when transport signals have no master lane", () => {
    const diagnostics = buildRouteDiagnostics(
      withRoutes([
        {
          id: "ghost-bloom",
          sourceLane: "Ghost Lane",
          sourceSignal: "presence",
          targetModule: "bloom",
          amount: 1,
          smoothing: 0.2,
          mode: "continuous"
        },
        {
          id: "palette-master-section",
          sourceLane: "Master",
          sourceSignal: "sectionProgress",
          targetModule: "palette",
          amount: 1,
          smoothing: 0.2,
          mode: "continuous"
        }
      ]),
      buildSnapshot([
        laneFrame("Hat Lane", "lane", "Hat Track", { presence: 0.7 })
      ])
    );

    expect(diagnostics.unresolvedCount).toBe(1);
    expect(diagnostics.entries[0].warning).toContain("not registered");
    expect(diagnostics.entries[1].resolutionKind).toBe("connectedFallback");
    expect(diagnostics.entries[1].warning).toContain("sectionProgress");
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
      connectedLaneCount: lanes.filter((lane) => lane.info.connected).length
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
