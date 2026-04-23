import { describe, expect, it } from "vitest";
import { buildBindingDiagnostics } from "./bindingDiagnostics";
import { defaultEngineSnapshot, defaultPatch } from "./defaults";
import type { BeatDivision, Binding, EngineSnapshot, LaneSnapshot } from "./types";

describe("binding diagnostics", () => {
  it("marks a binding as active when its lane just emitted a hit", () => {
    const summary = buildBindingDiagnostics(
      withBindings([
        binding({ id: "kick-ring", laneName: "Kick Lane", behaviorKey: "ringEmanator" })
      ]),
      buildSnapshot([
        laneSnapshot("kick-id", "Kick Lane", [
          { laneId: "kick-id", timestampMs: Date.now(), type: "hit", strength: 0.9 }
        ])
      ])
    );

    expect(summary.entries).toHaveLength(1);
    expect(summary.entries[0].kind).toBe("active");
    expect(summary.warningCount).toBe(0);
  });

  it("warns when a binding's lane is not registered", () => {
    const summary = buildBindingDiagnostics(
      withBindings([
        binding({ id: "ghost", laneName: "Ghost Lane", behaviorKey: "softFlutter" })
      ]),
      buildSnapshot([laneSnapshot("hat-id", "Hat Lane", [])])
    );

    expect(summary.entries[0].kind).toBe("missingLane");
    expect(summary.entries[0].note).toContain("not registered");
    expect(summary.warningCount).toBe(1);
  });

  it("marks a registered lane with no recent hit as idle, not active", () => {
    const summary = buildBindingDiagnostics(
      withBindings([
        binding({ id: "silent", laneName: "Silent Lane", behaviorKey: "bassPush" })
      ]),
      buildSnapshot([laneSnapshot("silent-id", "Silent Lane", [])])
    );

    expect(summary.entries[0].kind).toBe("idle");
    expect(summary.warningCount).toBe(0);
  });
});

function withBindings(bindings: Binding[]) {
  return {
    ...structuredClone(defaultPatch),
    bindings
  };
}

function binding(
  partial: Partial<Binding> & Pick<Binding, "id" | "laneName" | "behaviorKey">
): Binding {
  return {
    color: "#66ddff",
    sensitivity: 1.0,
    decayMs: 900,
    beatDivision: 1 as BeatDivision,
    ...partial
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

function laneSnapshot(
  laneId: string,
  laneName: string,
  recentEvents: LaneSnapshot["recentEvents"] = []
): LaneSnapshot {
  return {
    info: {
      laneId,
      laneName,
      role: "lane",
      trackName: laneName,
      connected: true,
      lastSeenMs: Date.now()
    },
    frame: null,
    recentEvents
  };
}
