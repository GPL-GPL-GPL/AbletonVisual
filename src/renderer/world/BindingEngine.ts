import type {
  Binding,
  BindingActivation,
  BindingTrigger,
  EngineSnapshot,
  LaneEvent,
  WorldPatch
} from "../app/types";

interface BindingState {
  value: number;
  hitCount: number;
  lastFiredMs: number;
}

export class BindingEngine {
  private readonly states = new Map<string, BindingState>();

  reset() {
    this.states.clear();
  }

  update(snapshot: EngineSnapshot, patch: WorldPatch, dt: number): BindingActivation[] {
    const liveIds = new Set<string>();
    const activations: BindingActivation[] = [];
    const intensity = clamp(patch.master.intensity, 0, 2);

    for (const binding of patch.bindings) {
      liveIds.add(binding.id);
      const state =
        this.states.get(binding.id) ??
        ({ value: 0, hitCount: 0, lastFiredMs: 0 } satisfies BindingState);

      const lane = snapshot.lanes.find((entry) => entry.info.laneName === binding.laneName) ?? null;
      const sensitivity = clamp(binding.sensitivity, 0, 2);
      const decayMs = clamp(binding.decayMs, 50, 3000);
      const division = Math.max(1, Math.round(binding.beatDivision));
      const decayRate = 1000 / decayMs;

      let trigger: BindingTrigger | null = null;

      if (lane && lane.info.connected) {
        const newHits: LaneEvent[] = lane.recentEvents.filter(
          (event) => event.type === "hit" && event.timestampMs > state.lastFiredMs
        );
        for (const hit of newHits) {
          state.hitCount += 1;
          state.lastFiredMs = hit.timestampMs;
          if (state.hitCount % division === 0) {
            const strength = clamp(hit.strength * sensitivity * intensity, 0, 2);
            trigger = { timestampMs: hit.timestampMs, strength };
            state.value = Math.max(state.value, strength);
          }
        }
      }

      state.value = approach(state.value, 0, dt, decayRate);

      this.states.set(binding.id, state);
      activations.push({
        bindingId: binding.id,
        behaviorKey: binding.behaviorKey,
        laneName: binding.laneName,
        sensitivity,
        color: binding.color,
        value: clamp(state.value, 0, 2),
        accent: clamp(state.value * state.value, 0, 2),
        hitCount: state.hitCount,
        trigger
      });
    }

    for (const id of Array.from(this.states.keys())) {
      if (!liveIds.has(id)) {
        this.states.delete(id);
      }
    }

    return activations;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function approach(current: number, target: number, dt: number, rate: number): number {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export type { Binding };
