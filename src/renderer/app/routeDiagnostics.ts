import type {
  EngineSnapshot,
  LaneSnapshot,
  RouteConnection,
  RouteResolutionKind,
  RouteResolutionSummary,
  RouteStatusEntry,
  SourceSignal,
  WorldPatch
} from "./types";

const transportSignals = new Set<SourceSignal>(["beatPhase", "barPhase", "sectionProgress"]);

export function buildRouteDiagnostics(patch: WorldPatch, snapshot: EngineSnapshot): RouteResolutionSummary {
  const entries = patch.routes.map((route) => resolveRouteTarget(route, snapshot));
  const activeMasterLane = findActiveMasterLane(snapshot);
  return {
    hasActiveMasterLane: Boolean(activeMasterLane),
    activeMasterLaneName: activeMasterLane?.info.laneName ?? null,
    unresolvedCount: entries.filter((entry) => entry.resolvedLaneName === null).length,
    warningCount: entries.filter((entry) => entry.warning !== null).length,
    entries
  };
}

export function resolveRouteTarget(route: RouteConnection, snapshot: EngineSnapshot): RouteStatusEntry {
  const activeMasterLane = findActiveMasterLane(snapshot);
  const firstConnectedLane = snapshot.lanes.find((lane) => lane.info.connected) ?? null;
  const firstRegisteredLane = snapshot.lanes[0] ?? null;
  const requiresMasterTransport = transportSignals.has(route.sourceSignal);

  let lane: LaneSnapshot | null = null;
  let resolutionKind: RouteResolutionKind;
  let summary: string;

  if (route.sourceLane === "Master") {
    if (activeMasterLane) {
      lane = activeMasterLane;
      resolutionKind = "master";
      summary = `Listening to live master lane ${activeMasterLane.info.laneName}.`;
    } else if (firstConnectedLane) {
      lane = firstConnectedLane;
      resolutionKind = "connectedFallback";
      summary = `No live master lane; falling back to live lane ${firstConnectedLane.info.laneName}.`;
    } else if (firstRegisteredLane) {
      lane = firstRegisteredLane;
      resolutionKind = "registeredFallback";
      summary = `No live master lane; falling back to registered lane ${firstRegisteredLane.info.laneName}.`;
    } else {
      resolutionKind = "noLanes";
      summary = "Waiting for lanes to register.";
    }
  } else {
    lane = snapshot.lanes.find((entry) => entry.info.laneName === route.sourceLane) ?? null;
    if (lane) {
      resolutionKind = "exact";
      summary = `Listening directly to lane ${lane.info.laneName}.`;
    } else {
      resolutionKind = "missingLane";
      summary = `Lane ${route.sourceLane} is not registered.`;
    }
  }

  let warning: string | null = null;
  if (!lane) {
    warning = summary;
  } else if (!lane.info.connected) {
    warning = route.sourceLane === "Master"
      ? `Master fallback lane ${lane.info.laneName} is registered but stale.`
      : `Lane ${lane.info.laneName} is registered but stale.`;
  } else if (route.sourceLane === "Master" && resolutionKind !== "master") {
    warning = `No live master lane; ${route.targetModule} is falling back to ${lane.info.laneName}.`;
  }

  if (requiresMasterTransport && !activeMasterLane) {
    const transportWarning = `Signal ${route.sourceSignal} stays idle until a master lane is live.`;
    warning = warning ? `${warning} ${transportWarning}` : transportWarning;
  }

  return {
    routeId: route.id,
    targetModule: route.targetModule,
    requestedLane: route.sourceLane,
    resolvedLaneName: lane?.info.laneName ?? null,
    resolutionKind,
    summary,
    warning
  };
}

function findActiveMasterLane(snapshot: EngineSnapshot) {
  return snapshot.lanes.find((lane) => lane.info.role === "master" && lane.info.connected) ?? null;
}
