import type { WorldPatch } from "./types";

const STORAGE_KEY = "v2.world-patches";

function readAll(): WorldPatch[] {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    return [];
  }

  try {
    const parsed = JSON.parse(raw) as WorldPatch[];
    return Array.isArray(parsed) ? parsed : [];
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
}

