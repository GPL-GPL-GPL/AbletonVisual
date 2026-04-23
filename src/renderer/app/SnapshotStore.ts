import { CURRENT_SCHEMA } from "./defaults";
import type { WorldPatch } from "./types";

const STORAGE_KEY = "av.world-patches";
const LEGACY_STORAGE_KEY = "v2.world-patches";

// One-time migration from the old "v2" key.
const legacyData = localStorage.getItem(LEGACY_STORAGE_KEY);
if (legacyData !== null && localStorage.getItem(STORAGE_KEY) === null) {
  localStorage.setItem(STORAGE_KEY, legacyData);
}
if (legacyData !== null) {
  localStorage.removeItem(LEGACY_STORAGE_KEY);
}

function readAll(): WorldPatch[] {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw) as WorldPatch[];
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((patch) => patch && patch.schema === CURRENT_SCHEMA);
  } catch {
    return [];
  }
}

function writeAll(patches: WorldPatch[]) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(patches));
}

export class SnapshotStore {
  list(): WorldPatch[] {
    return readAll();
  }

  save(patch: WorldPatch) {
    const patches = readAll().filter((entry) => entry.name !== patch.name);
    patches.unshift(patch);
    writeAll(patches.slice(0, 12));
  }

  load(name: string): WorldPatch | null {
    return readAll().find((entry) => entry.name === name) ?? null;
  }

  delete(name: string) {
    const patches = readAll().filter((entry) => entry.name !== name);
    writeAll(patches);
  }
}
