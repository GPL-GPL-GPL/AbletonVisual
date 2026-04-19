import { moduleOptions, sourceSignalOptions } from "../app/defaults";
import type {
  EngineSnapshot,
  MasterControls,
  ModuleFrame,
  ModuleKey,
  ModuleSettings,
  RouteResolutionSummary,
  RouteStatusEntry,
  RouteConnection,
  WorldFrame,
  WorldPatch
} from "../app/types";

export type HudSectionKey = "overview" | "lanes" | "modules" | "routing" | "master" | "snapshots" | "inspector";

interface HudCallbacks {
  updateMaster: (key: keyof MasterControls, value: number) => void;
  updateModule: (key: ModuleKey, patch: Partial<ModuleSettings>) => void;
  addRoute: (moduleKey: ModuleKey) => void;
  updateRoute: (routeId: string, patch: Partial<RouteConnection>) => void;
  removeRoute: (routeId: string) => void;
  saveSnapshot: (name: string) => void;
  loadSnapshot: (name: string) => void;
}

interface HudRenderModel {
  snapshot: EngineSnapshot;
  patch: WorldPatch;
  moduleFrame: ModuleFrame;
  worldFrame: WorldFrame;
  snapshots: WorldPatch[];
  routeDiagnostics: RouteResolutionSummary;
  inspectorText: string;
}

const masterFields: Array<{ key: keyof MasterControls; label: string; min: number; max: number; step: number }> = [
  { key: "sceneSmoothing", label: "Scene smoothing", min: 0, max: 1, step: 0.01 },
  { key: "globalIntensity", label: "Global intensity", min: 0, max: 1.5, step: 0.01 },
  { key: "moduleGlue", label: "Module glue", min: 0, max: 1, step: 0.01 },
  { key: "releaseSoftness", label: "Release softness", min: 0, max: 1, step: 0.01 },
  { key: "evolutionSpeedCeiling", label: "Evolution ceiling", min: 0, max: 1, step: 0.01 },
  { key: "densityCeiling", label: "Density ceiling", min: 0, max: 1, step: 0.01 },
  { key: "sceneBlend", label: "Scene blend", min: 0, max: 1, step: 0.01 }
];

const moduleFieldMeta: Array<{ key: keyof ModuleSettings; label: string; min?: number; max?: number; step?: number }> = [
  { key: "enabled", label: "Enabled" },
  { key: "amount", label: "Amount", min: 0, max: 1.5, step: 0.01 },
  { key: "bias", label: "Bias", min: -0.5, max: 0.75, step: 0.01 },
  { key: "release", label: "Release", min: 0, max: 1, step: 0.01 }
];

export class Hud {
  readonly element: HTMLDivElement;

  private readonly sections = new Map<HudSectionKey, HTMLDetailsElement>();
  private readonly summaries = new Map<HudSectionKey, HTMLSpanElement>();
  private readonly containers = new Map<string, HTMLElement>();
  private selectedSnapshotName = "";
  private currentModel: HudRenderModel | null = null;

  constructor(private readonly callbacks: HudCallbacks) {
    this.element = document.createElement("div");
    this.element.className = "hud-shell";
    this.element.innerHTML = `
      ${sectionTemplate("overview", "Overview", "Waiting for lanes")}
      ${sectionTemplate("lanes", "Lanes", "No lanes connected")}
      ${sectionTemplate("modules", "Modules", "Six modules ready")}
      ${sectionTemplate("routing", "Routing", "No routes yet")}
      ${sectionTemplate("master", "Master", "Global controls")}
      ${sectionTemplate("snapshots", "Snapshots", "No saved snapshots")}
      ${sectionTemplate("inspector", "Inspector", "No debug yet")}
    `;

    for (const key of ["overview", "lanes", "modules", "routing", "master", "snapshots", "inspector"] as HudSectionKey[]) {
      this.sections.set(key, this.element.querySelector(`[data-section="${key}"]`) as HTMLDetailsElement);
      this.summaries.set(key, this.element.querySelector(`[data-section-summary="${key}"]`) as HTMLSpanElement);
      this.containers.set(key, this.element.querySelector(`[data-section-body="${key}"]`) as HTMLElement);
    }

    this.sections.get("overview")!.open = true;
    this.sections.get("lanes")!.open = true;
    this.sections.get("modules")!.open = true;

    this.element.addEventListener("input", (event) => this.handleInput(event));
    this.element.addEventListener("change", (event) => this.handleInput(event));
    this.element.addEventListener("click", (event) => this.handleClick(event));
  }

  render(model: HudRenderModel) {
    this.currentModel = model;
    const laneNames = laneOptions(model);
    this.renderOverview(model);
    this.renderLanes(model);
    this.renderModules(model);
    this.renderRouting(model, laneNames);
    this.renderMaster(model);
    this.renderSnapshots(model);
    this.renderInspector(model);
  }

  toggleSection(section: HudSectionKey, scrollIntoView = false) {
    const details = this.sections.get(section);
    if (!details) {
      return;
    }
    details.open = !details.open;
    if (details.open && scrollIntoView) {
      details.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  private renderOverview(model: HudRenderModel) {
    const connectedLanes = model.snapshot.lanes.filter((lane) => lane.info.connected);
    const bpmLabel = model.snapshot.transport.bpm ? `${Math.round(model.snapshot.transport.bpm)} BPM` : "No BPM";
    const sectionName = model.snapshot.transport.sectionName ?? "No section";
    this.setSummary(
      "overview",
      `${connectedLanes.length} live lanes • ${bpmLabel} • ${sectionName}`
    );
    this.containers.get("overview")!.innerHTML = `
      <div class="hud-brand">
        <div class="eyebrow">v2 lane engine</div>
        <h1>One world. Many named lanes.</h1>
        <p>Each Max for Live device becomes a lane. Routes feed six visual modules that deform the same evolving world.</p>
      </div>
      ${model.routeDiagnostics.warningCount > 0 && model.snapshot.lanes.length > 0
        ? `<div class="status-line warn">${escapeHtml(routeWarningSummary(model.routeDiagnostics))}</div>`
        : ""}
      <div class="overview-grid">
        ${overviewStat("Connected lanes", String(connectedLanes.length))}
        ${overviewStat("Transport", model.snapshot.transport.isPlaying ? "Playing" : "Stopped")}
        ${overviewStat("Section", sectionName)}
        ${overviewStat("Packets", String(model.snapshot.debug.packetCount))}
        ${overviewStat("World pulse", model.worldFrame.pulse.toFixed(2))}
        ${overviewStat("Particle density", model.worldFrame.particleDensity.toFixed(2))}
      </div>
    `;
  }

  private renderLanes(model: HudRenderModel) {
    const lanes = model.snapshot.lanes;
    const connectedCount = lanes.filter((lane) => lane.info.connected).length;
    this.setSummary("lanes", `${connectedCount}/${lanes.length || 0} connected • ${model.snapshot.debug.lastSender ?? "no sender"}`);
    this.containers.get("lanes")!.innerHTML = lanes.length === 0
      ? `<div class="empty-state">No lanes have registered yet. Load the Max for Live device on one or more Ableton tracks.</div>`
      : lanes.map((lane) => renderLaneCard(lane)).join("");
  }

  private renderModules(model: HudRenderModel) {
    this.setSummary(
      "modules",
      model.moduleFrame.summaries
        .map((summary) => `${labelForModule(summary.key)} ${summary.energy.toFixed(2)}`)
        .join(" • ")
    );

    this.containers.get("modules")!.innerHTML = moduleOptions
      .map((key) => {
        const settings = model.patch.modules[key];
        const summary = model.moduleFrame.summaries.find((entry) => entry.key === key)!;
        return `
          <article class="module-card">
            <div class="module-card-header">
              <div>
                <div class="eyebrow">${labelForModule(key)}</div>
                <h3>${modulePurpose(key)}</h3>
              </div>
              <div class="module-energy">${summary.energy.toFixed(2)}</div>
            </div>
            <p class="module-description">${moduleDescription(key)}</p>
            <div class="meter"><span style="width:${Math.min(100, summary.energy * 100)}%"></span></div>
            <div class="control-grid module-control-grid">
              ${moduleFieldMeta.map((field) => renderModuleField(key, settings, field)).join("")}
            </div>
            <div class="module-footer">
              <span>${summary.connectionCount} route${summary.connectionCount === 1 ? "" : "s"}</span>
              <span>Accent ${summary.accent.toFixed(2)}</span>
            </div>
          </article>
        `;
      })
      .join("");
  }

  private renderRouting(model: HudRenderModel, laneNames: string[]) {
    const diagnosticsByRouteId = new Map(model.routeDiagnostics.entries.map((entry) => [entry.routeId, entry] as const));
    this.setSummary(
      "routing",
      model.patch.routes.length
        ? `${model.patch.routes.length} active route${model.patch.routes.length === 1 ? "" : "s"} • ${model.routeDiagnostics.warningCount} warning${model.routeDiagnostics.warningCount === 1 ? "" : "s"}`
        : "No routes configured"
    );

    this.containers.get("routing")!.innerHTML = moduleOptions.map((key) => {
      const routes = model.patch.routes.filter((route) => route.targetModule === key);
      return `
        <article class="route-group">
          <div class="route-group-header">
            <div>
              <div class="eyebrow">${labelForModule(key)}</div>
              <h3>${moduleRoutingHint(key)}</h3>
            </div>
            <button class="pill-button primary" data-action="add-route" data-target-module="${key}">Add route</button>
          </div>
          ${key === "palette" && !model.routeDiagnostics.hasActiveMasterLane
            ? `<div class="status-line warn">Palette routes using beat, bar, or section progress stay idle until one lane is marked Master.</div>`
            : ""}
          ${routes.length === 0
            ? `<div class="empty-state compact">No routes yet for ${labelForModule(key)}.</div>`
            : routes.map((route) => renderRouteEditor(route, laneNames, diagnosticsByRouteId.get(route.id))).join("")}
        </article>
      `;
    }).join("");
  }

  private renderMaster(model: HudRenderModel) {
    this.setSummary(
      "master",
      `Intensity ${model.patch.master.globalIntensity.toFixed(2)} • Blend ${model.patch.master.sceneBlend.toFixed(2)} • Density ${model.patch.master.densityCeiling.toFixed(2)}`
    );
    this.containers.get("master")!.innerHTML = `
      <div class="control-grid">
        ${masterFields.map((field) => renderMasterField(field, model.patch.master[field.key])).join("")}
      </div>
    `;
  }

  private renderSnapshots(model: HudRenderModel) {
    const snapshots = model.snapshots;
    if (!snapshots.some((snapshot) => snapshot.name === this.selectedSnapshotName)) {
      this.selectedSnapshotName = snapshots[0]?.name ?? "";
    }
    this.setSummary(
      "snapshots",
      snapshots.length ? `${snapshots.length} saved snapshot${snapshots.length === 1 ? "" : "s"}` : "No saved snapshots"
    );
    this.containers.get("snapshots")!.innerHTML = `
      <div class="snapshot-bar">
        <label class="field">
          <span>Saved worlds</span>
          <select class="device-select" data-role="snapshot-select">
            <option value="">${snapshots.length ? "Choose a snapshot" : "No saved snapshots"}</option>
            ${snapshots.map((snapshot) => `
              <option value="${escapeHtml(snapshot.name)}" ${snapshot.name === this.selectedSnapshotName ? "selected" : ""}>
                ${escapeHtml(snapshot.name)}
              </option>
            `).join("")}
          </select>
        </label>
        <div class="inline-actions">
          <button class="pill-button primary" data-action="save-snapshot">Save current</button>
          <button class="pill-button" data-action="load-snapshot" ${this.selectedSnapshotName ? "" : "disabled"}>Recall</button>
        </div>
      </div>
    `;
  }

  private renderInspector(model: HudRenderModel) {
    const lastDebug = model.snapshot.debug.events.at(-1);
    this.setSummary(
      "inspector",
      model.routeDiagnostics.warningCount > 0
        ? `${model.routeDiagnostics.warningCount} route warning${model.routeDiagnostics.warningCount === 1 ? "" : "s"}`
        : lastDebug
        ? `${lastDebug.level} from ${lastDebug.source}`
        : `${model.snapshot.debug.packetCount} packets • ${model.snapshot.debug.connectedLaneCount} connected lanes`
    );
    this.containers.get("inspector")!.innerHTML = `
      <div class="status-line ${debugStateClass(lastDebug?.level)}">
        Last debug: ${lastDebug ? `${escapeHtml(lastDebug.level.toUpperCase())} - ${escapeHtml(lastDebug.message)}` : "waiting for the first event"}
      </div>
      ${renderRouteWarnings(model.routeDiagnostics)}
      <pre class="debug-body">${escapeHtml(model.inspectorText)}</pre>
    `;
  }

  private handleInput(event: Event) {
    const target = event.target as HTMLInputElement | HTMLSelectElement | null;
    if (!target) {
      return;
    }

    if (target.dataset.masterKey) {
      this.callbacks.updateMaster(target.dataset.masterKey as keyof MasterControls, Number(target.value));
      return;
    }

    if (target.dataset.moduleKey && target.dataset.moduleField) {
      const moduleKey = target.dataset.moduleKey as ModuleKey;
      const field = target.dataset.moduleField as keyof ModuleSettings;
      const value = field === "enabled" && target instanceof HTMLInputElement ? target.checked : Number(target.value);
      this.callbacks.updateModule(moduleKey, { [field]: value } as Partial<ModuleSettings>);
      return;
    }

    if (target.dataset.routeId && target.dataset.routeField) {
      const routeId = target.dataset.routeId;
      const field = target.dataset.routeField as keyof RouteConnection;
      const patch: Partial<RouteConnection> = {};
      if (field === "amount" || field === "smoothing") {
        patch[field] = Number(target.value) as never;
      } else {
        patch[field] = target.value as never;
      }

      if (field === "mode") {
        const nextMode = target.value as RouteConnection["mode"];
        const nextSignal = sourceSignalOptions[nextMode][0];
        patch.sourceSignal = nextSignal;
      }

      this.callbacks.updateRoute(routeId, patch);
      return;
    }

    if (target.dataset.role === "snapshot-select") {
      this.selectedSnapshotName = target.value;
    }
  }

  private handleClick(event: Event) {
    const target = event.target as HTMLElement | null;
    if (!target) {
      return;
    }

    const actionable = target.closest<HTMLElement>("[data-action]");
    if (!actionable) {
      return;
    }

    switch (actionable.dataset.action) {
      case "save-snapshot": {
        const name = window.prompt("Snapshot name", "New lane scene");
        if (name) {
          this.callbacks.saveSnapshot(name);
        }
        break;
      }
      case "load-snapshot":
        if (this.selectedSnapshotName) {
          this.callbacks.loadSnapshot(this.selectedSnapshotName);
        }
        break;
      case "add-route":
        this.callbacks.addRoute(actionable.dataset.targetModule as ModuleKey);
        break;
      case "remove-route":
        this.callbacks.removeRoute(actionable.dataset.routeId!);
        break;
      default:
        break;
    }
  }

  private setSummary(section: HudSectionKey, text: string) {
    this.summaries.get(section)!.textContent = text;
  }
}

function sectionTemplate(key: HudSectionKey, label: string, summary: string) {
  return `
    <details class="hud-card hud-section" data-section="${key}">
      <summary class="hud-summary">
        <div class="hud-summary-copy">
          <span class="hud-summary-label">${label}</span>
          <span class="hud-summary-meta" data-section-summary="${key}">${summary}</span>
        </div>
        <span class="hud-summary-toggle" aria-hidden="true"></span>
      </summary>
      <div class="hud-section-body" data-section-body="${key}"></div>
    </details>
  `;
}

function overviewStat(label: string, value: string) {
  return `
    <article class="overview-stat">
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
    </article>
  `;
}

function renderLaneCard(lane: EngineSnapshot["lanes"][number]) {
  const meter = lane.frame ? lane.frame.level : 0;
  const latestEvent = lane.recentEvents.at(-1);
  const age = lane.info.lastSeenMs ? formatAge(lane.info.lastSeenMs) : "never";
  return `
    <article class="lane-card ${lane.info.connected ? "connected" : "stale"}">
      <div class="lane-card-header">
        <div>
          <div class="eyebrow">${escapeHtml(lane.info.role)}</div>
          <h3>${escapeHtml(lane.info.laneName)}</h3>
          <p>${escapeHtml(lane.info.trackName)}</p>
        </div>
        <span class="lane-pill ${lane.info.connected ? "live" : "idle"}">${lane.info.connected ? "Live" : "Stale"}</span>
      </div>
      <div class="meter compact"><span style="width:${Math.min(100, meter * 100)}%"></span></div>
      <div class="lane-metrics">
        ${metric("Level", meter)}
        ${metric("Bass", lane.frame?.bass ?? 0)}
        ${metric("High", lane.frame?.highMid ?? 0)}
        ${metric("Flux", lane.frame?.flux ?? 0)}
      </div>
      <div class="lane-meta">
        <span>Seen ${age}</span>
        <span>${latestEvent ? `${latestEvent.type} ${latestEvent.strength.toFixed(2)}` : "no recent events"}</span>
      </div>
    </article>
  `;
}

function renderModuleField(
  moduleKey: ModuleKey,
  settings: ModuleSettings,
  field: { key: keyof ModuleSettings; label: string; min?: number; max?: number; step?: number }
) {
  if (field.key === "enabled") {
    return `
      <label class="switch-row">
        <span>${field.label}</span>
        <input
          type="checkbox"
          data-module-key="${moduleKey}"
          data-module-field="${field.key}"
          ${settings.enabled ? "checked" : ""}
        />
      </label>
    `;
  }

  const value = settings[field.key] as number;
  return `
    <label class="slider-field">
      <span>${field.label}</span>
      <strong>${value.toFixed(2)}</strong>
      <input
        type="range"
        min="${field.min}"
        max="${field.max}"
        step="${field.step}"
        value="${value}"
        data-module-key="${moduleKey}"
        data-module-field="${field.key}"
      />
    </label>
  `;
}

function renderRouteEditor(route: RouteConnection, laneNames: string[], diagnostics?: RouteStatusEntry) {
  const signals = sourceSignalOptions[route.mode];
  return `
    <article class="route-card">
      <div class="route-grid">
        <label class="field">
          <span>Lane</span>
          <select class="device-select" data-route-id="${route.id}" data-route-field="sourceLane">
            ${laneNames.map((name) => `<option value="${escapeHtml(name)}" ${name === route.sourceLane ? "selected" : ""}>${escapeHtml(name)}</option>`).join("")}
          </select>
        </label>
        <label class="field">
          <span>Mode</span>
          <select class="device-select" data-route-id="${route.id}" data-route-field="mode">
            ${(["continuous", "event", "gate"] as const).map((mode) => `<option value="${mode}" ${mode === route.mode ? "selected" : ""}>${mode}</option>`).join("")}
          </select>
        </label>
        <label class="field">
          <span>Signal</span>
          <select class="device-select" data-route-id="${route.id}" data-route-field="sourceSignal">
            ${signals.map((signal) => `<option value="${signal}" ${signal === route.sourceSignal ? "selected" : ""}>${signal}</option>`).join("")}
          </select>
        </label>
        <label class="slider-field">
          <span>Amount</span>
          <strong>${route.amount.toFixed(2)}</strong>
          <input type="range" min="0" max="1.5" step="0.01" value="${route.amount}" data-route-id="${route.id}" data-route-field="amount" />
        </label>
        <label class="slider-field">
          <span>Smoothing</span>
          <strong>${route.smoothing.toFixed(2)}</strong>
          <input type="range" min="0" max="1" step="0.01" value="${route.smoothing}" data-route-id="${route.id}" data-route-field="smoothing" />
        </label>
      </div>
      ${diagnostics
        ? `<div class="status-line ${diagnostics.warning ? "warn" : "good"} route-note">${escapeHtml(diagnostics.warning ?? diagnostics.summary)}</div>`
        : ""}
      <div class="route-actions">
        <span>${escapeHtml(routeResolutionLabel(route, diagnostics))}</span>
        <button class="pill-button" data-action="remove-route" data-route-id="${route.id}">Remove</button>
      </div>
    </article>
  `;
}

function renderMasterField(
  field: { key: keyof MasterControls; label: string; min: number; max: number; step: number },
  value: number
) {
  return `
    <label class="slider-field">
      <span>${field.label}</span>
      <strong>${value.toFixed(2)}</strong>
      <input
        type="range"
        min="${field.min}"
        max="${field.max}"
        step="${field.step}"
        value="${value}"
        data-master-key="${field.key}"
      />
    </label>
  `;
}

function laneOptions(model: HudRenderModel) {
  const options = new Set<string>();
  options.add("Master");
  for (const lane of model.snapshot.lanes) {
    options.add(lane.info.laneName);
  }
  for (const route of model.patch.routes) {
    options.add(route.sourceLane);
  }
  return Array.from(options);
}

function routeWarningSummary(routeDiagnostics: RouteResolutionSummary) {
  if (!routeDiagnostics.hasActiveMasterLane) {
    return "No live master lane detected. Master routes fall back to the first live lane, while beat/bar/section signals stay idle until a master lane is marked live.";
  }
  if (routeDiagnostics.unresolvedCount > 0) {
    return `${routeDiagnostics.unresolvedCount} route${routeDiagnostics.unresolvedCount === 1 ? "" : "s"} cannot resolve a lane yet.`;
  }
  return `${routeDiagnostics.warningCount} route warning${routeDiagnostics.warningCount === 1 ? "" : "s"} active.`;
}

function routeResolutionLabel(route: RouteConnection, diagnostics?: RouteStatusEntry) {
  if (!diagnostics) {
    return `${labelForModule(route.targetModule)} listens to ${route.sourceSignal}`;
  }
  const laneLabel = diagnostics.resolvedLaneName ?? "waiting for lanes";
  return `${labelForModule(route.targetModule)} listens to ${route.sourceSignal} via ${laneLabel}`;
}

function renderRouteWarnings(routeDiagnostics: RouteResolutionSummary) {
  const warnings = routeDiagnostics.entries.filter((entry) => entry.warning);
  if (warnings.length === 0) {
    return "";
  }
  return `
    <div class="status-line warn route-warning-stack">
      ${warnings.map((entry) => escapeHtml(`${labelForModule(entry.targetModule)}: ${entry.warning!}`)).join("<br />")}
    </div>
  `;
}

function labelForModule(moduleKey: ModuleKey) {
  return moduleKey.charAt(0).toUpperCase() + moduleKey.slice(1);
}

function modulePurpose(moduleKey: ModuleKey) {
  switch (moduleKey) {
    case "pulse":
      return "Repeatable scene-wide accents";
    case "aura":
      return "Held haze and body";
    case "bloom":
      return "Soft highlight diffusion";
    case "particles":
      return "Spark texture and bursts";
    case "camera":
      return "Drift, punch, and framing";
    case "palette":
      return "Color family and contrast";
  }
}

function moduleDescription(moduleKey: ModuleKey) {
  switch (moduleKey) {
    case "pulse":
      return "Best for hit or attack events. Drives bloom spikes, rings, and the core flash.";
    case "aura":
      return "Best for sustained low material. Keeps the world breathing between impacts.";
    case "bloom":
      return "Best for high-mid and air lanes. Lifts highlights and softens the edges.";
    case "particles":
      return "Best for hats, arps, and flux. Adds sparkle, trails, and fine motion.";
    case "camera":
      return "Best for bass or level lanes. Adds orbit pressure, depth, and push-in.";
    case "palette":
      return "Best for centroid, air, and section progress. Guides warmth, contrast, and hue drift.";
  }
}

function moduleRoutingHint(moduleKey: ModuleKey) {
  switch (moduleKey) {
    case "pulse":
      return "Use events or bass-heavy lanes";
    case "aura":
      return "Use gate or sustain-heavy lanes";
    case "bloom":
      return "Use bright continuous lanes";
    case "particles":
      return "Use rapid bright lanes or hits";
    case "camera":
      return "Use low-end or attack energy";
    case "palette":
      return "Use centroid, air, or section progress";
  }
}

function metric(label: string, value: number) {
  return `<span>${escapeHtml(label)} <strong>${value.toFixed(2)}</strong></span>`;
}

function formatAge(timestampMs: number) {
  const elapsed = Math.max(0, Date.now() - timestampMs);
  if (elapsed < 1000) {
    return `${elapsed} ms ago`;
  }
  return `${(elapsed / 1000).toFixed(1)} s ago`;
}

function debugStateClass(level?: string) {
  switch (level) {
    case "error":
      return "error";
    case "warn":
      return "warn";
    case "info":
      return "good";
    default:
      return "idle";
  }
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
