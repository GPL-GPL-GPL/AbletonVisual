import type {
  Binding,
  BindingStatus,
  BindingStatusSummary,
  EngineSnapshot,
  WorldPatch
} from "./types";

export function buildBindingDiagnostics(patch: WorldPatch, snapshot: EngineSnapshot): BindingStatusSummary {
  const entries = patch.bindings.map((binding) => classifyBinding(binding, snapshot));
  const warningCount = entries.filter((entry) => entry.kind === "missingLane").length;
  return { entries, warningCount };
}

function classifyBinding(binding: Binding, snapshot: EngineSnapshot): BindingStatus {
  const lane = snapshot.lanes.find((entry) => entry.info.laneName === binding.laneName) ?? null;
  if (!lane) {
    return {
      bindingId: binding.id,
      kind: "missingLane",
      note: `Lane ${binding.laneName} is not registered.`
    };
  }

  if (!lane.info.connected) {
    return {
      bindingId: binding.id,
      kind: "idle",
      note: `Lane ${lane.info.laneName} is registered but not currently sending.`
    };
  }

  const recentHit = [...lane.recentEvents].reverse().find((event) => event.type === "hit") ?? null;
  const active = recentHit !== null && Date.now() - recentHit.timestampMs < 1000;

  return {
    bindingId: binding.id,
    kind: active ? "active" : "idle",
    note: null
  };
}
