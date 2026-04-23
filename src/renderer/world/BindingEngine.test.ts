import { describe, expect, it } from "vitest";
import { defaultEngineSnapshot, defaultMasterControls, defaultPatch } from "../app/defaults";
import type {
  BeatDivision,
  Binding,
  EngineSnapshot,
  LaneEvent,
  LaneSnapshot,
  WorldPatch
} from "../app/types";
import { BindingEngine } from "./BindingEngine";

describe("BindingEngine (hit-only)", () => {
  it("fires every hit-reactive binding on the same lane from one hit event", () => {
    const engine = new BindingEngine();
    const eventTime = 1_000;
    const event: LaneEvent = {
      laneId: "kick-id",
      timestampMs: eventTime,
      type: "hit",
      strength: 0.9
    };
    const snapshot = buildSnapshot([
      laneSnapshot("kick-id", "Kick Lane", [event])
    ]);
    const patch = withBindings([
      binding({ id: "ring", laneName: "Kick Lane", behaviorKey: "ringEmanator" }),
      binding({ id: "halo", laneName: "Kick Lane", behaviorKey: "glowHalo" }),
      binding({ id: "particles", laneName: "Kick Lane", behaviorKey: "softFlutter" })
    ]);

    const activations = engine.update(snapshot, patch, 1 / 60);

    expect(activations).toHaveLength(3);
    for (const activation of activations) {
      expect(activation.trigger).not.toBeNull();
      expect(activation.trigger?.timestampMs).toBe(eventTime);
      expect(activation.trigger?.strength).toBeGreaterThan(0);
      expect(activation.hitCount).toBe(1);
    }

    // A second tick with no new event should not re-fire any binding.
    const followup = engine.update(snapshot, patch, 1 / 60);
    for (const activation of followup) {
      expect(activation.trigger).toBeNull();
    }
  });

  it("beat-division=2 fires trigger only on every other hit", () => {
    const engine = new BindingEngine();
    const patch = withBindings([
      binding({
        id: "ring",
        laneName: "Kick Lane",
        behaviorKey: "ringEmanator",
        beatDivision: 2
      })
    ]);

    // Five hits in sequence.
    const hits: LaneEvent[] = Array.from({ length: 5 }, (_, i) => ({
      laneId: "kick-id",
      timestampMs: 1_000 + i * 500,
      type: "hit",
      strength: 0.8
    }));

    const firedHits: number[] = [];
    for (const hit of hits) {
      const snapshot = buildSnapshot([laneSnapshot("kick-id", "Kick Lane", [hit])]);
      const [activation] = engine.update(snapshot, patch, 1 / 60);
      if (activation.trigger) {
        firedHits.push(activation.trigger.timestampMs);
      }
    }

    // Division 2 + 5 hits → counter goes 1,2,3,4,5 → fires on 2 and 4. Two fires.
    expect(firedHits).toHaveLength(2);
    expect(firedHits).toEqual([hits[1].timestampMs, hits[3].timestampMs]);
  });

  it("value decays to near zero after decayMs × 3", () => {
    const engine = new BindingEngine();
    const decayMs = 200;
    const patch = withBindings([
      binding({
        id: "halo",
        laneName: "Kick Lane",
        behaviorKey: "glowHalo",
        decayMs
      })
    ]);
    const hit: LaneEvent = {
      laneId: "kick-id",
      timestampMs: 1_000,
      type: "hit",
      strength: 1.0
    };

    // Fire hit.
    let snapshot = buildSnapshot([laneSnapshot("kick-id", "Kick Lane", [hit])]);
    engine.update(snapshot, patch, 1 / 60);

    // Advance with no new hit. After ~3× decayMs of sim time the value should be < 0.05.
    snapshot = buildSnapshot([laneSnapshot("kick-id", "Kick Lane", [])]);
    const totalSteps = Math.ceil((decayMs * 3) / (1000 / 60));
    let final = 0;
    for (let i = 0; i < totalSteps; i += 1) {
      const [activation] = engine.update(snapshot, patch, 1 / 60);
      final = activation.value;
    }
    expect(final).toBeLessThan(0.05);
  });

  it("does not fire a binding on a disconnected lane", () => {
    const engine = new BindingEngine();
    const patch = withBindings([
      binding({ id: "ring", laneName: "Kick Lane", behaviorKey: "ringEmanator" })
    ]);
    const hit: LaneEvent = {
      laneId: "kick-id",
      timestampMs: 1_000,
      type: "hit",
      strength: 1.0
    };
    const snapshot = buildSnapshot([
      laneSnapshot("kick-id", "Kick Lane", [hit], /* connected */ false)
    ]);
    const [activation] = engine.update(snapshot, patch, 1 / 60);
    expect(activation.trigger).toBeNull();
  });
});

function withBindings(bindings: Binding[]): WorldPatch {
  return {
    ...structuredClone(defaultPatch),
    master: { ...defaultMasterControls },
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
  recentEvents: LaneEvent[] = [],
  connected = true
): LaneSnapshot {
  return {
    info: {
      laneId,
      laneName,
      role: "lane",
      trackName: laneName,
      connected,
      lastSeenMs: Date.now()
    },
    frame: null,
    recentEvents
  };
}
