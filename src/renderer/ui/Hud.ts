import { behaviorList, behaviorRegistry } from "../app/behaviors";
import type {
  BehaviorKey,
  BeatDivision,
  Binding,
  BindingStatusSummary,
  EngineSnapshot,
  LaneInfo,
  MasterControls,
  WorldPatch
} from "../app/types";

export interface HudCallbacks {
  updateMaster: (key: keyof MasterControls, value: number) => void;
  addBinding: (laneName: string, behaviorKey: BehaviorKey) => void;
  updateBinding: (bindingId: string, patch: Partial<Binding>) => void;
  removeBinding: (bindingId: string) => void;
  saveSnapshot: (name: string) => void;
  loadSnapshot: (name: string) => void;
  deleteSnapshot: (name: string) => void;
  discoverLanes: () => void;
}

const DISCOVERY_WAIT_MS = 1200;
const PICKER_OPEN_ATTR = "data-picker-open";
const BEAT_DIVISIONS: BeatDivision[] = [1, 2, 4, 8, 16];

export interface HudRenderState {
  snapshot: EngineSnapshot;
  patch: WorldPatch;
  snapshots: WorldPatch[];
  diagnostics: BindingStatusSummary;
  inspectorText: string;
}

export class Hud {
  readonly element: HTMLElement;

  private readonly drawer: HTMLElement;
  private readonly masterSection: HTMLElement;
  private readonly lanesSection: HTMLElement;
  private readonly snapshotsSection: HTMLElement;
  private readonly inspectorSection: HTMLElement;

  private masterKey = "";
  private lanesKey = "";
  private snapshotsKey = "";
  private inspectorOpen = false;
  private state: HudRenderState | null = null;
  private discovering = false;
  private discoveringTimeout: number | null = null;

  constructor(private readonly callbacks: HudCallbacks) {
    this.element = document.createElement("aside");
    this.element.className = "hud-shell";

    const handle = document.createElement("button");
    handle.className = "hud-handle";
    handle.type = "button";
    handle.textContent = "Drawer";
    handle.addEventListener("click", () => {
      this.element.classList.toggle("hud-collapsed");
    });
    this.element.appendChild(handle);

    this.drawer = document.createElement("div");
    this.drawer.className = "hud-drawer";
    this.element.appendChild(this.drawer);

    this.masterSection = createSection("Master");
    this.lanesSection = createSection("Lanes & Bindings");
    this.snapshotsSection = createSection("Snapshots");
    this.inspectorSection = createSection("Inspector");
    this.inspectorSection.classList.add("hud-section-inspector");
    this.inspectorSection.style.display = "none";

    this.drawer.append(this.masterSection, this.lanesSection, this.snapshotsSection, this.inspectorSection);
  }

  toggleInspector(force?: boolean) {
    this.inspectorOpen = force ?? !this.inspectorOpen;
    this.inspectorSection.style.display = this.inspectorOpen ? "" : "none";
    if (this.inspectorOpen && this.state) {
      this.renderInspector(this.state);
    }
  }

  render(state: HudRenderState) {
    this.state = state;
    const masterKey = `${state.patch.master.intensity}`;
    if (masterKey !== this.masterKey) {
      this.masterKey = masterKey;
      this.renderMaster(state);
    } else {
      this.refreshMasterReadout(state);
    }

    const lanesKey = computeLanesKey(state);
    if (lanesKey !== this.lanesKey) {
      this.lanesKey = lanesKey;
      this.renderLanes(state);
    }

    const snapshotsKey = computeSnapshotsKey(state);
    if (snapshotsKey !== this.snapshotsKey) {
      this.snapshotsKey = snapshotsKey;
      this.renderSnapshots(state);
    }

    if (this.inspectorOpen) {
      this.renderInspector(state);
    }
  }

  private renderMaster(state: HudRenderState) {
    const body = sectionBody(this.masterSection);
    body.replaceChildren();

    const intro = document.createElement("p");
    intro.className = "hud-hint";
    intro.textContent =
      "Global intensity multiplier. Each binding's own sensitivity and decay live on the binding.";
    body.appendChild(intro);

    body.appendChild(
      sliderField({
        label: "Intensity",
        hint: "Overall multiplier on every binding's hit response.",
        value: state.patch.master.intensity,
        min: 0,
        max: 2,
        step: 0.05,
        onInput: (value) => this.callbacks.updateMaster("intensity", value)
      })
    );

    const readout = document.createElement("div");
    readout.className = "hud-transport";
    readout.dataset.role = "transport";
    body.appendChild(readout);
    this.refreshMasterReadout(state);
  }

  private refreshMasterReadout(state: HudRenderState) {
    const body = sectionBody(this.masterSection);
    const readout = body.querySelector<HTMLElement>('[data-role="transport"]');
    if (!readout) {
      return;
    }
    const perf = state.snapshot.perf;
    readout.textContent = `${perf.packetsPerSec.toFixed(0)} pkt/s · ${perf.eventsPerSec.toFixed(1)} ev/s · ${perf.snapshotHz.toFixed(0)} Hz`;
  }

  private renderLanes(state: HudRenderState) {
    const body = sectionBody(this.lanesSection);
    body.replaceChildren();

    body.appendChild(this.renderDiscoveryToolbar());

    if (state.snapshot.lanes.length === 0) {
      const empty = document.createElement("p");
      empty.className = "hud-empty";
      empty.textContent = this.discovering
        ? "Discovering lanes…"
        : "No lanes registered yet. Drop an AbletonVisual sync device on a track and click Fetch Connections.";
      body.appendChild(empty);
    }

    const bindingsByLane = groupBindingsByLane(state.patch.bindings);
    const knownLanes = new Set(state.snapshot.lanes.map((lane) => lane.info.laneName));

    for (const lane of state.snapshot.lanes) {
      body.appendChild(this.renderLaneCard(lane.info, bindingsByLane.get(lane.info.laneName) ?? []));
    }

    const orphanBindings = state.patch.bindings.filter((binding) => !knownLanes.has(binding.laneName));
    if (orphanBindings.length > 0) {
      const block = document.createElement("div");
      block.className = "hud-orphan";
      const heading = document.createElement("h4");
      heading.textContent = "Bindings on missing lanes";
      block.appendChild(heading);
      for (const binding of orphanBindings) {
        block.appendChild(this.renderOrphanRow(binding));
      }
      body.appendChild(block);
    }
  }

  private renderDiscoveryToolbar(): HTMLElement {
    const toolbar = document.createElement("div");
    toolbar.className = "hud-toolbar";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "hud-fetch-connections primary";
    button.textContent = this.discovering ? "Resetting…" : "Reset lanes";
    button.disabled = this.discovering;
    button.addEventListener("click", () => this.triggerDiscovery());
    toolbar.appendChild(button);

    const hint = document.createElement("p");
    hint.className = "hud-hint subtle";
    hint.textContent = "Lanes auto-prune after 5s of silence or on peer disconnect. Press only if the list looks out of sync.";
    toolbar.appendChild(hint);

    return toolbar;
  }

  private triggerDiscovery() {
    if (this.discovering) {
      return;
    }
    this.discovering = true;
    this.callbacks.discoverLanes();
    this.lanesKey = "";
    if (this.state) {
      this.renderLanes(this.state);
    }
    if (this.discoveringTimeout !== null) {
      window.clearTimeout(this.discoveringTimeout);
    }
    this.discoveringTimeout = window.setTimeout(() => {
      this.discovering = false;
      this.discoveringTimeout = null;
      this.lanesKey = "";
      if (this.state) {
        this.renderLanes(this.state);
      }
    }, DISCOVERY_WAIT_MS);
  }

  private renderLaneCard(info: LaneInfo, bindings: Binding[]): HTMLElement {
    const card = document.createElement("article");
    card.className = `lane-card${info.connected ? " connected" : " stale"}`;

    const header = document.createElement("header");
    header.className = "lane-card-header";
    const title = document.createElement("h3");
    title.textContent = info.laneName;
    const dot = document.createElement("span");
    dot.className = `lane-dot${info.connected ? " live" : ""}`;
    dot.title = info.connected ? "Live" : "Stale";
    header.append(title, dot);
    card.appendChild(header);

    const meta = document.createElement("p");
    meta.className = "lane-meta";
    meta.textContent = `${info.role === "master" ? "Master lane" : "Track lane"} • ${info.trackName || "—"}`;
    card.appendChild(meta);

    if (bindings.length === 0) {
      const hint = document.createElement("p");
      hint.className = "hud-hint subtle";
      hint.textContent = "No bindings yet. Add one to make this lane visible.";
      card.appendChild(hint);
    } else {
      for (const binding of bindings) {
        card.appendChild(this.renderBindingRow(binding));
      }
    }

    card.appendChild(this.renderAddBinding(info.laneName));
    return card;
  }

  private renderBindingRow(binding: Binding): HTMLElement {
    const definition = behaviorRegistry[binding.behaviorKey];
    const row = document.createElement("div");
    row.className = "binding-row";

    const head = document.createElement("div");
    head.className = "binding-head";

    const color = document.createElement("input");
    color.type = "color";
    color.className = "color-inline";
    color.value = binding.color;
    color.title = "Effect color";
    color.addEventListener("input", () => {
      this.callbacks.updateBinding(binding.id, { color: color.value });
    });
    head.appendChild(color);

    const label = document.createElement("div");
    label.className = "binding-label";
    const labelTitle = document.createElement("strong");
    labelTitle.textContent = definition.displayName;
    const labelTagline = document.createElement("span");
    labelTagline.textContent = definition.tagline;
    label.append(labelTitle, labelTagline);
    head.appendChild(label);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button danger";
    remove.title = "Remove binding";
    remove.textContent = "×";
    remove.addEventListener("click", () => this.callbacks.removeBinding(binding.id));
    head.appendChild(remove);

    row.appendChild(head);

    const controls = document.createElement("div");
    controls.className = "binding-controls";

    // Sensitivity slider (0–2)
    controls.appendChild(
      inlineSlider({
        label: "Sensitivity",
        min: 0,
        max: 2,
        step: 0.05,
        value: binding.sensitivity,
        format: (v) => v.toFixed(2),
        onInput: (value) => this.callbacks.updateBinding(binding.id, { sensitivity: value })
      })
    );

    // Decay slider (50–3000 ms)
    controls.appendChild(
      inlineSlider({
        label: "Decay",
        min: 50,
        max: 3000,
        step: 10,
        value: binding.decayMs,
        format: (v) => `${Math.round(v)} ms`,
        onInput: (value) =>
          this.callbacks.updateBinding(binding.id, { decayMs: Math.round(value) })
      })
    );

    // Beat division selector
    const divSelect = document.createElement("select");
    divSelect.className = "division-select";
    for (const division of BEAT_DIVISIONS) {
      const option = document.createElement("option");
      option.value = String(division);
      option.textContent = `1/${division}`;
      if (division === binding.beatDivision) {
        option.selected = true;
      }
      divSelect.appendChild(option);
    }
    divSelect.addEventListener("change", () => {
      const value = Number(divSelect.value) as BeatDivision;
      this.callbacks.updateBinding(binding.id, { beatDivision: value });
    });
    controls.appendChild(labeledControl("Every hit", divSelect));

    row.appendChild(controls);
    return row;
  }

  private renderAddBinding(laneName: string): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "add-binding";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "add-binding-toggle";
    button.textContent = "+ Add effect";
    wrap.appendChild(button);

    const picker = document.createElement("div");
    picker.className = "behavior-picker";
    picker.hidden = true;

    button.addEventListener("click", () => {
      const open = wrap.hasAttribute(PICKER_OPEN_ATTR);
      if (open) {
        wrap.removeAttribute(PICKER_OPEN_ATTR);
        picker.hidden = true;
      } else {
        wrap.setAttribute(PICKER_OPEN_ATTR, "true");
        picker.hidden = false;
      }
    });

    for (const definition of behaviorList) {
      const option = document.createElement("button");
      option.type = "button";
      option.className = "behavior-option";
      const title = document.createElement("strong");
      title.textContent = definition.displayName;
      const tagline = document.createElement("span");
      tagline.textContent = definition.tagline;
      option.append(title, tagline);
      option.addEventListener("click", () => {
        this.callbacks.addBinding(laneName, definition.key);
        wrap.removeAttribute(PICKER_OPEN_ATTR);
        picker.hidden = true;
      });
      picker.appendChild(option);
    }
    wrap.appendChild(picker);
    return wrap;
  }

  private renderOrphanRow(binding: Binding): HTMLElement {
    const row = document.createElement("div");
    row.className = "binding-row orphan";

    const label = document.createElement("div");
    label.className = "binding-label";
    const title = document.createElement("strong");
    title.textContent = `${behaviorRegistry[binding.behaviorKey].displayName} → ${binding.laneName}`;
    const sub = document.createElement("span");
    sub.textContent = "Lane not registered";
    label.append(title, sub);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button danger";
    remove.title = "Remove orphaned binding";
    remove.textContent = "×";
    remove.addEventListener("click", () => this.callbacks.removeBinding(binding.id));

    row.append(label, remove);
    return row;
  }

  private renderSnapshots(state: HudRenderState) {
    const body = sectionBody(this.snapshotsSection);
    body.replaceChildren();

    const form = document.createElement("form");
    form.className = "snapshot-save";
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "Snapshot name";
    input.maxLength = 60;
    const save = document.createElement("button");
    save.type = "submit";
    save.className = "primary";
    save.textContent = "Save";
    form.append(input, save);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name) {
        return;
      }
      this.callbacks.saveSnapshot(name);
      input.value = "";
    });
    body.appendChild(form);

    if (state.snapshots.length === 0) {
      const empty = document.createElement("p");
      empty.className = "hud-empty subtle";
      empty.textContent = "No saved snapshots yet.";
      body.appendChild(empty);
      return;
    }

    const list = document.createElement("ul");
    list.className = "snapshot-list";
    for (const patch of state.snapshots) {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = patch.name;
      const load = document.createElement("button");
      load.type = "button";
      load.textContent = "Load";
      load.addEventListener("click", () => this.callbacks.loadSnapshot(patch.name));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "ghost";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => this.callbacks.deleteSnapshot(patch.name));
      item.append(name, load, remove);
      list.appendChild(item);
    }
    body.appendChild(list);
  }

  private renderInspector(state: HudRenderState) {
    const body = sectionBody(this.inspectorSection);
    body.replaceChildren();
    const pre = document.createElement("pre");
    pre.className = "inspector-body";
    pre.textContent = state.inspectorText;
    body.appendChild(pre);
  }
}

function createSection(label: string): HTMLElement {
  const section = document.createElement("section");
  section.className = "hud-section";
  const header = document.createElement("header");
  header.className = "hud-section-header";
  header.textContent = label;
  section.appendChild(header);
  const body = document.createElement("div");
  body.className = "hud-section-body";
  section.appendChild(body);
  return section;
}

function sectionBody(section: HTMLElement): HTMLElement {
  const body = section.querySelector<HTMLElement>(".hud-section-body");
  if (!body) {
    throw new Error("hud section missing body");
  }
  return body;
}

interface SliderConfig {
  label: string;
  hint?: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onInput: (value: number) => void;
}

function sliderField(config: SliderConfig): HTMLElement {
  const wrap = document.createElement("div");
  wrap.className = "slider-field";

  const head = document.createElement("div");
  head.className = "slider-head";
  const label = document.createElement("span");
  label.textContent = config.label;
  const value = document.createElement("strong");
  value.textContent = formatSliderValue(config.value);
  head.append(label, value);
  wrap.appendChild(head);

  const input = document.createElement("input");
  input.type = "range";
  input.min = String(config.min ?? 0);
  input.max = String(config.max ?? 1);
  input.step = String(config.step ?? 0.01);
  input.value = String(config.value);
  input.addEventListener("input", () => {
    const v = Number(input.value);
    value.textContent = formatSliderValue(v);
    config.onInput(v);
  });
  wrap.appendChild(input);

  if (config.hint) {
    const hint = document.createElement("p");
    hint.className = "slider-hint";
    hint.textContent = config.hint;
    wrap.appendChild(hint);
  }
  return wrap;
}

interface InlineSliderConfig {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onInput: (value: number) => void;
}

function inlineSlider(config: InlineSliderConfig): HTMLElement {
  const wrap = document.createElement("label");
  wrap.className = "control-field";
  const span = document.createElement("span");
  span.textContent = config.label;
  wrap.appendChild(span);

  const row = document.createElement("div");
  row.className = "slider-row";
  const input = document.createElement("input");
  input.type = "range";
  input.min = String(config.min);
  input.max = String(config.max);
  input.step = String(config.step);
  input.value = String(config.value);
  const readout = document.createElement("span");
  readout.className = "slider-readout";
  readout.textContent = config.format(config.value);
  input.addEventListener("input", () => {
    const v = Number(input.value);
    readout.textContent = config.format(v);
    config.onInput(v);
  });
  row.append(input, readout);
  wrap.appendChild(row);
  return wrap;
}

function labeledControl(label: string, control: HTMLElement): HTMLElement {
  const wrap = document.createElement("label");
  wrap.className = "control-field";
  const span = document.createElement("span");
  span.textContent = label;
  wrap.append(span, control);
  return wrap;
}

function groupBindingsByLane(bindings: Binding[]): Map<string, Binding[]> {
  const map = new Map<string, Binding[]>();
  for (const binding of bindings) {
    const list = map.get(binding.laneName);
    if (list) {
      list.push(binding);
    } else {
      map.set(binding.laneName, [binding]);
    }
  }
  return map;
}

function computeLanesKey(state: HudRenderState): string {
  const lanes = state.snapshot.lanes
    .map((lane) =>
      [lane.info.laneName, lane.info.role, lane.info.connected ? "1" : "0", lane.info.trackName ?? ""].join("|")
    )
    .sort()
    .join(";");
  const bindings = state.patch.bindings
    .map((binding) =>
      [
        binding.id,
        binding.laneName,
        binding.behaviorKey,
        binding.color,
        binding.sensitivity,
        binding.decayMs,
        binding.beatDivision
      ].join("|")
    )
    .join(";");
  return `${lanes}@${bindings}`;
}

function computeSnapshotsKey(state: HudRenderState): string {
  return state.snapshots.map((patch) => patch.name).join("|");
}

function formatSliderValue(value: number): string {
  return value.toFixed(2);
}
