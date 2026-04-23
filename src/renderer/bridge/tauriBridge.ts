import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { EngineSnapshot } from "../app/types";
import { MockBridge } from "./mockBridge";

type Unlisten = () => void;

export interface SignalBridge {
  getEngineSnapshot(): Promise<EngineSnapshot>;
  onEngineSnapshot(listener: (snapshot: EngineSnapshot) => void): Promise<Unlisten>;
  discoverLanes(): Promise<void>;
}

class TauriSignalBridge implements SignalBridge {
  async getEngineSnapshot(): Promise<EngineSnapshot> {
    return invoke<EngineSnapshot>("get_engine_snapshot");
  }

  async onEngineSnapshot(listener: (snapshot: EngineSnapshot) => void): Promise<Unlisten> {
    return listen<EngineSnapshot>("engine_snapshot", (event) => listener(event.payload));
  }

  async discoverLanes(): Promise<void> {
    await invoke("discover_lanes");
  }
}

export function createSignalBridge(): SignalBridge {
  if ((window as Record<string, unknown>).__TAURI_INTERNALS__) {
    return new TauriSignalBridge();
  }

  return new MockBridge();
}
