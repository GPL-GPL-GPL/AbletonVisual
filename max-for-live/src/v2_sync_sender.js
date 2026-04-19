autowatch = 1;
inlets = 1;
outlets = 6;

var DEFAULT_INTERVAL_MS = 33;
var REGISTER_HEARTBEAT_MS = 1000;
var CUE_REFRESH_MS = 5000;
var HIT_REFRACTORY_MS = 160;

var state = {
  enabled: true,
  debug: true,
  role: "lane",
  manualLaneName: "",
  laneName: "Lane",
  trackName: "Track",
  liveApiReady: false,
  bootstrapped: false,
  intervalMs: DEFAULT_INTERVAL_MS,
  host: "127.0.0.1",
  port: 7777,
  txCount: 0,
  frameCount: 0,
  eventCount: 0,
  registerCount: 0,
  transportCount: 0,
  sectionCount: 0,
  errorCount: 0,
  pollCount: 0,
  cuePoints: [],
  analysis: {
    level: 0,
    rms: 0,
    peak: 0,
    sub: 0,
    bass: 0,
    lowMid: 0,
    highMid: 0,
    presence: 0,
    air: 0,
    centroid: 0,
    flux: 0,
    gate: 0,
    sustain: 0
  },
  previous: {
    level: 0,
    bass: 0,
    gate: 0,
    spectrum: [0, 0, 0, 0, 0, 0]
  },
  lastRegisterAt: 0,
  lastCueRefreshAt: 0,
  lastHitAt: 0,
  lastWholeBeat: null,
  lastStatus: "",
  lastDebug: ""
};

var pollTask = null;
var liveSetApi = null;
var trackApi = null;

function loadbang() {
  ensureTask();
  emitCounters();
  emitStatus("waiting for live.thisdevice");
  emitDebug("info", "device loaded; awaiting live.thisdevice");
}

function notifydeleted() {
  stopTaskOnly();
}

function anything() {
  var args = arrayfromargs(arguments);

  switch (messagename) {
    case "ready":
      ready();
      break;
    case "enable":
      setEnabled(args[0]);
      break;
    case "debug":
      setDebug(args[0]);
      break;
    case "interval":
      setIntervalMs(args[0]);
      break;
    case "role":
      setRole(args[0]);
      break;
    case "laneName":
      setLaneName(args);
      break;
    case "analysis":
      handleAnalysis(args);
      break;
    case "diagnostics":
      diagnostics(joinArgs(args) || "manual");
      break;
    case "rescan":
      rescan();
      break;
    case "host":
      state.host = joinArgs(args) || "127.0.0.1";
      emitStatus("host " + state.host + ":" + state.port);
      break;
    case "port":
      state.port = Math.max(1, Math.round(toNumber(args[0], 7777)));
      emitStatus("host " + state.host + ":" + state.port);
      break;
    default:
      emitDebug("warn", "unhandled message " + messagename + " " + joinArgs(args));
      break;
  }
}

function bang() {
  diagnostics("manual bang");
}

function ready() {
  state.liveApiReady = true;
  bootstrap();
}

function bootstrap() {
  if (!state.liveApiReady) {
    emitStatus("waiting for live.thisdevice");
    return;
  }

  state.bootstrapped = true;
  liveSetApi = null;
  trackApi = null;
  refreshTrackInfo();
  refreshCuePoints();
  ensureTask();
  if (state.enabled) {
    stopTaskOnly();
    pollTask.repeat();
  }
  registerLane("boot");
  diagnostics("boot");
}

function ensureTask() {
  if (!pollTask) {
    pollTask = new Task(poll, this);
  }
  pollTask.interval = state.intervalMs;
}

function stopTaskOnly() {
  if (!pollTask) {
    return;
  }
  try {
    pollTask.cancel();
  } catch (error) {
    // Max can throw when canceling an idle task. Safe to ignore.
  }
}

function setEnabled(value) {
  state.enabled = toBoolean(value);
  if (state.enabled) {
    ensureTask();
    stopTaskOnly();
    pollTask.repeat();
    emitDebug("info", "sender enabled");
    emitStatus("enabled");
    registerLane("enable");
  } else {
    stopTaskOnly();
    emitDebug("warn", "sender disabled");
    emitStatus("disabled");
  }
}

function setDebug(value) {
  state.debug = toBoolean(value);
  emitStatus("debug " + (state.debug ? "enabled" : "disabled"));
  emitDebug("info", "debug " + (state.debug ? "enabled" : "disabled"));
}

function setIntervalMs(value) {
  state.intervalMs = Math.max(15, Math.round(toNumber(value, DEFAULT_INTERVAL_MS)));
  ensureTask();
  if (state.enabled) {
    stopTaskOnly();
    pollTask.repeat();
  }
  emitStatus("interval " + state.intervalMs + "ms");
}

function setRole(value) {
  var normalized = normalizeRole(value);
  if (normalized === state.role) {
    return;
  }
  state.role = normalized;
  state.lastWholeBeat = null;
  emitDebug("info", "role set to " + state.role);
  emitStatus("role " + state.role);
  refreshCuePoints();
  registerLane("role");
}

function setLaneName(args) {
  state.manualLaneName = joinArgs(args).trim();
  resolveLaneName();
  emitDebug("info", "lane name " + state.laneName);
  emitStatus("lane " + state.laneName);
  registerLane("laneName");
}

function handleAnalysis(args) {
  if (!state.enabled) {
    return;
  }

  if (args.length < 9) {
    emitDebug("warn", "analysis requires 9 values");
    return;
  }

  refreshTrackInfoIfNeeded();

  var level = clamp(toNumber(args[0], 0), 0, 1.5);
  var rms = clamp(toNumber(args[1], level), 0, 1.5);
  var peak = clamp(toNumber(args[2], level), 0, 1.5);
  var sub = clamp(toNumber(args[3], 0), 0, 1.5);
  var bass = clamp(toNumber(args[4], 0), 0, 1.5);
  var lowMid = clamp(toNumber(args[5], 0), 0, 1.5);
  var highMid = clamp(toNumber(args[6], 0), 0, 1.5);
  var presence = clamp(toNumber(args[7], 0), 0, 1.5);
  var air = clamp(toNumber(args[8], 0), 0, 1.5);

  var spectrum = [sub, bass, lowMid, highMid, presence, air];
  var centroid = weightedCentroid(spectrum);
  var spectrumFlux = spectralFlux(state.previous.spectrum, spectrum);
  var flux = clamp(spectrumFlux * 0.9 + Math.max(0, level - state.previous.level) * 0.8, 0, 1.5);
  var gate = level > 0.055 || rms > 0.045 ? 1 : 0;
  var sustain = clamp(state.analysis.sustain * 0.84 + level * 0.24 + rms * 0.38, 0, 1);

  state.analysis = {
    level: roundTo(level, 4),
    rms: roundTo(rms, 4),
    peak: roundTo(peak, 4),
    sub: roundTo(sub, 4),
    bass: roundTo(bass, 4),
    lowMid: roundTo(lowMid, 4),
    highMid: roundTo(highMid, 4),
    presence: roundTo(presence, 4),
    air: roundTo(air, 4),
    centroid: roundTo(centroid, 4),
    flux: roundTo(flux, 4),
    gate: gate,
    sustain: roundTo(sustain, 4)
  };

  state.frameCount += 1;
  sendOsc("/v2/lane/frame", [
    state.laneName,
    state.analysis.level,
    state.analysis.rms,
    state.analysis.peak,
    state.analysis.sub,
    state.analysis.bass,
    state.analysis.lowMid,
    state.analysis.highMid,
    state.analysis.presence,
    state.analysis.air,
    state.analysis.centroid,
    state.analysis.flux,
    state.analysis.gate,
    state.analysis.sustain
  ]);

  var attack = (!state.previous.gate && gate) || (flux > 0.16 && level > 0.08);
  var release = state.previous.gate && !gate;
  var hitStrength = hitCandidate(level, sub, bass, flux, state.previous.bass);
  var now = nowMs();
  var canHit = now - state.lastHitAt >= HIT_REFRACTORY_MS;

  if (attack) {
    emitLaneEvent("attack", clamp(level * 0.65 + flux * 0.55 + peak * 0.2, 0, 1.5));
  }
  if (release) {
    emitLaneEvent("release", clamp(state.previous.level * 0.72, 0, 1));
  }
  if (hitStrength > 0.18 && canHit) {
    state.lastHitAt = now;
    emitLaneEvent("hit", clamp(hitStrength, 0, 1.5));
  }

  state.previous.level = level;
  state.previous.bass = bass;
  state.previous.gate = gate;
  state.previous.spectrum = spectrum;

  if (state.frameCount % 30 === 0) {
    emitStatus(
      "lane=" + state.laneName +
      " role=" + state.role +
      " frames=" + state.frameCount +
      " tx=" + state.txCount +
      " gate=" + gate +
      " sustain=" + roundTo(sustain, 2)
    );
  }

  if (!state.lastRegisterAt || now - state.lastRegisterAt >= REGISTER_HEARTBEAT_MS) {
    registerLane("heartbeat");
  }
}

function emitLaneEvent(type, strength) {
  state.eventCount += 1;
  sendOsc("/v2/lane/event", [state.laneName, type, roundTo(strength, 4)]);
}

function poll() {
  if (!state.enabled || !state.bootstrapped) {
    return;
  }

  state.pollCount += 1;
  refreshTrackInfoIfNeeded();

  if (!state.lastRegisterAt || nowMs() - state.lastRegisterAt >= REGISTER_HEARTBEAT_MS) {
    registerLane("poll");
  }

  if (state.role !== "master") {
    return;
  }

  if (!ensureLiveSet()) {
    return;
  }

  if (!state.lastCueRefreshAt || nowMs() - state.lastCueRefreshAt >= CUE_REFRESH_MS) {
    refreshCuePoints();
  }

  try {
    var songTime = toNumber(getValue(liveSetApi, "current_song_time"), 0);
    var tempo = toNumber(getValue(liveSetApi, "tempo"), 120);
    var isPlaying = toBoolean(getValue(liveSetApi, "is_playing"));
    var beatPhase = positiveMod(songTime, 1);
    var barPhase = positiveMod(songTime, 4) / 4;
    var wholeBeat = Math.floor(songTime + 0.0001);
    var downbeat = false;

    if (beatPhase < 0.08 && state.lastWholeBeat !== wholeBeat) {
      state.lastWholeBeat = wholeBeat;
      downbeat = wholeBeat % 4 === 0;
    }

    state.transportCount += 1;
    sendOsc("/v2/master/transport", [
      roundTo(tempo, 3),
      isPlaying ? 1 : 0,
      roundTo(beatPhase, 4),
      roundTo(barPhase, 4)
    ]);

    var section = currentSection(songTime, isPlaying);
    state.sectionCount += 1;
    sendOsc("/v2/master/section", [section.name, roundTo(section.progress, 4)]);

    if (state.debug && state.transportCount % 16 === 0) {
      emitDebug(
        "debug",
        "heartbeat bpm=" + roundTo(tempo, 2) +
          " playing=" + (isPlaying ? 1 : 0) +
          " beatPhase=" + roundTo(beatPhase, 3) +
          " barPhase=" + roundTo(barPhase, 3) +
          " downbeat=" + (downbeat ? 1 : 0) +
          " name=" + section.name +
          " progress=" + roundTo(section.progress, 3)
      );
    }
  } catch (error) {
    state.errorCount += 1;
    liveSetApi = null;
    emitDebug("error", "master poll failed " + error);
    emitStatus("master poll error");
  }
}

function diagnostics(reason) {
  emitStatus(
    "diag " +
      reason +
      " lane=" + state.laneName +
      " role=" + state.role +
      " track=" + state.trackName +
      " tx=" + state.txCount +
      " frames=" + state.frameCount +
      " events=" + state.eventCount +
      " regs=" + state.registerCount
  );
  emitDebug(
    "info",
    "diag reason=" + reason +
      " lane=" + state.laneName +
      " role=" + state.role +
      " track=" + state.trackName +
      " enabled=" + (state.enabled ? 1 : 0) +
      " intervalMs=" + state.intervalMs +
      " frames=" + state.frameCount +
      " events=" + state.eventCount +
      " registers=" + state.registerCount +
      " transport=" + state.transportCount +
      " sections=" + state.sectionCount +
      " cues=" + state.cuePoints.length +
      " tx=" + state.txCount +
      " errors=" + state.errorCount
  );
}

function rescan() {
  refreshTrackInfo();
  refreshCuePoints();
  registerLane("rescan");
  diagnostics("rescan");
}

function ensureLiveSet() {
  if (!state.liveApiReady) {
    emitStatus("waiting for live.thisdevice");
    return false;
  }

  if (liveSetApi) {
    return true;
  }

  if (typeof LiveAPI === "undefined") {
    emitDebug("error", "LiveAPI unavailable");
    emitStatus("LiveAPI unavailable");
    return false;
  }

  try {
    liveSetApi = createApi("live_set");
    return true;
  } catch (error) {
    state.errorCount += 1;
    liveSetApi = null;
    emitDebug("error", "LiveAPI live_set failed " + error);
    emitStatus("LiveAPI failed");
    return false;
  }
}

function refreshTrackInfoIfNeeded() {
  if (!trackApi || state.pollCount % 64 === 0) {
    refreshTrackInfo();
  }
}

function refreshTrackInfo() {
  if (!state.liveApiReady || typeof LiveAPI === "undefined") {
    return;
  }

  try {
    trackApi = createApi("this_device canonical_parent");
    state.trackName = String(getValue(trackApi, "name") || "Track");
    resolveLaneName();
    outlet(4, state.trackName);
  } catch (error) {
    state.errorCount += 1;
    trackApi = null;
    emitDebug("warn", "track lookup failed " + error);
  }
}

function resolveLaneName() {
  state.laneName = state.manualLaneName && state.manualLaneName.length
    ? state.manualLaneName
    : state.trackName || "Lane";
  outlet(3, state.laneName);
}

function refreshCuePoints() {
  if (state.role !== "master") {
    state.cuePoints = [];
    return;
  }

  if (!ensureLiveSet()) {
    return;
  }

  try {
    var count = liveSetApi.getcount("cue_points");
    var points = [];
    var index;
    for (index = 0; index < count; index++) {
      var cueApi = createApi("live_set cue_points " + index);
      points.push({
        name: String(getValue(cueApi, "name") || ("Cue " + (index + 1))),
        time: toNumber(getValue(cueApi, "time"), index * 4)
      });
    }
    points.sort(function (left, right) {
      return left.time - right.time;
    });
    state.cuePoints = points;
    state.lastCueRefreshAt = nowMs();
    emitDebug("info", "loaded " + count + " cue point(s)");
  } catch (error) {
    state.errorCount += 1;
    state.cuePoints = [];
    emitDebug("warn", "cue refresh failed " + error);
  }
}

function currentSection(songTime, isPlaying) {
  if (!state.cuePoints.length) {
    return {
      name: state.trackName || "Arrangement",
      progress: isPlaying ? positiveMod(songTime, 16) / 16 : 0
    };
  }

  var current = state.cuePoints[0];
  var next = null;
  var index;

  for (index = 0; index < state.cuePoints.length; index++) {
    if (songTime >= state.cuePoints[index].time - 0.0001) {
      current = state.cuePoints[index];
      next = index + 1 < state.cuePoints.length ? state.cuePoints[index + 1] : null;
    } else {
      next = state.cuePoints[index];
      break;
    }
  }

  var progress = 0;
  if (next && next.time > current.time + 0.0001) {
    progress = clamp((songTime - current.time) / (next.time - current.time), 0, 1);
  } else if (isPlaying) {
    progress = positiveMod(songTime - current.time, 16) / 16;
  }

  return {
    name: current.name || state.trackName || "Arrangement",
    progress: progress
  };
}

function registerLane(reason) {
  if (!state.enabled || !state.bootstrapped) {
    return;
  }
  state.registerCount += 1;
  state.lastRegisterAt = nowMs();
  sendOsc("/v2/lane/register", [state.laneName, state.role, state.trackName]);
  if (state.debug) {
    emitDebug("debug", "register reason=" + reason + " lane=" + state.laneName + " role=" + state.role + " track=" + state.trackName);
  }
}

function emitStatus(message) {
  state.lastStatus = String(message);
  outlet(1, state.lastStatus);
}

function emitDebug(level, message) {
  var payload = String(message);
  state.lastDebug = payload;
  sendOsc("/v2/debug", [state.laneName, String(level), payload]);
  outlet(2, payload);
  if (state.debug) {
    post("[v2_lane_sender][" + level + "] " + payload + "\n");
  }
}

function sendOsc(address, args) {
  var packet = [String(address)];
  if (args && args.length) {
    Array.prototype.push.apply(packet, args);
  }
  state.txCount += 1;
  outlet(0, packet);
  emitCounters();
}

function emitCounters() {
  outlet(
    5,
    "tx=" + state.txCount +
      " fr=" + state.frameCount +
      " ev=" + state.eventCount +
      " rg=" + state.registerCount +
      " er=" + state.errorCount
  );
}

function hitCandidate(level, sub, bass, flux, previousBass) {
  var bassRise = Math.max(0, bass - previousBass);
  return bassRise * 1.05 + flux * 0.55 + sub * 0.2 + level * 0.12;
}

function weightedCentroid(spectrum) {
  var weights = [0.08, 0.18, 0.38, 0.6, 0.82, 1];
  var numerator = 0;
  var denominator = 0;
  var index;
  for (index = 0; index < spectrum.length; index++) {
    numerator += spectrum[index] * weights[index];
    denominator += spectrum[index];
  }
  if (denominator <= 0.0001) {
    return 0;
  }
  return numerator / denominator;
}

function spectralFlux(previous, next) {
  var total = 0;
  var index;
  for (index = 0; index < next.length; index++) {
    total += Math.max(0, next[index] - previous[index]);
  }
  return total / next.length;
}

function createApi(path) {
  try {
    return new LiveAPI(null, path);
  } catch (primaryError) {
    return new LiveAPI(path);
  }
}

function getValue(api, property) {
  return normalizeAtom(api.get(property));
}

function normalizeAtom(value) {
  if (value === null || typeof value === "undefined") {
    return null;
  }
  if (value instanceof Array) {
    if (!value.length) {
      return null;
    }
    if (value.length === 1) {
      return value[0];
    }
    if (value.length === 2 && typeof value[0] === "string") {
      return value[1];
    }
  }
  return value;
}

function normalizeRole(value) {
  var text = String(value).toLowerCase();
  if (text === "1" || text === "master") {
    return "master";
  }
  return "lane";
}

function joinArgs(args) {
  if (!args || !args.length) {
    return "";
  }
  var parts = [];
  var index;
  for (index = 0; index < args.length; index++) {
    parts.push(String(args[index]));
  }
  return parts.join(" ");
}

function toBoolean(value) {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    return value !== "0" && value.toLowerCase() !== "false" && value !== "";
  }
  return !!value;
}

function toNumber(value, fallback) {
  var numeric = Number(normalizeAtom(value));
  return isNaN(numeric) ? fallback : numeric;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function positiveMod(value, size) {
  return ((value % size) + size) % size;
}

function roundTo(value, digits) {
  var factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}

function nowMs() {
  return new Date().getTime();
}
