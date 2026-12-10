# AbletonVisual

AbletonVisual is a Tauri desktop shell for a multi-lane Max-for-Live-first visual engine.
It combines:

- A Rust lane registry and OSC receiver on `127.0.0.1`, on the first free UDP port in `9100–9119`
- Max for Live audio effect devices (see [abletonvisual-m4l](https://github.com/GPL-GPL-GPL/abletonvisual-m4l)) that run on any Ableton track as named lanes
- A binding-driven renderer with six hit-reactive behaviors:
  - `Ring Emanator` (an expanding ring per hit)
  - `Soft Flutter` (particle burst)
  - `Glow Halo` (halo pulse)
  - `Bloom Breath` (scene bloom pulse)
  - `Bass Push` (camera push toward the core)
  - `Hue Drift` (palette step)
- A single shader-first Three.js world that stays ambient when idle and only accents from lane hits routed through bindings

## Status

Runs today: the Rust OSC receiver and handshake, the lane registry, the six behaviors, bindings, snapshots and the HUD. The companion devices currently send lane registration, `hit` events and debug messages only. The app also accepts per-frame analysis, transport and section messages (see below), but nothing sends them yet, so the BPM readout and the section-driven color and camera drift stay at their idle values.

## Development

```bash
npm install
npm run tauri dev
```

`npm run tauri dev` starts the Vite dev server itself on `127.0.0.1:9120` (through `tools/dev-vite.mjs`, which first stops a leftover Vite instance holding that port) and opens the desktop window.

`npm run dev` alone serves the renderer in a browser at `http://127.0.0.1:9120`. Outside Tauri the renderer uses a mock bridge that simulates three lanes (`Kick`, `Hats`, `Bass`) sending hits, so bindings and behaviors can be tried without Ableton.

## Tests

```bash
npm test
cd src-tauri
cargo test
```

`npm test` runs the Vitest suites for the binding engine and binding diagnostics. `cargo test` covers OSC parsing, the handshake coordinator, port selection and the lane state hub.

## OSC Contract

The desktop app binds the first free UDP port in `127.0.0.1:9100–9119` and writes it, with a session ID, to `handshake.json` (on Windows under `%LOCALAPPDATA%\abletonvisual\`; override the path with `AV_HANDSHAKE_PATH`). `AV_APP_PORT=<port>` pins the port; `AV_LEGACY_SYNC=1` listens on `7777` and skips the handshake. See [abletonvisual-m4l](https://github.com/GPL-GPL-GPL/abletonvisual-m4l) for the M4L devices that implement this protocol.

Lane messages the app accepts:

- `/av/lane/register laneId laneName role trackName`
- `/av/lane/frame laneId level rms peak sub bass lowMid highMid presence air centroid flux gate sustain`
- `/av/lane/event laneId type strength`
- `/av/master/transport bpm isPlaying beatPhase barPhase`
- `/av/master/section sectionName sectionProgress`
- `/av/debug laneId level message`

`role` is `lane` or `master`; the app records it and lists master lanes first. `type` is `attack`, `release` or `hit`; only `hit` drives the visuals. Frames and events for a lane ID that has not registered are dropped with a warning. Addresses with a trailing `/list` and OSC bundles are accepted.

Handshake messages, exchanged with the hub device on the port it announces in its hello:

- In: `/av/hs/hello`, `/av/hs/lane_register`, `/av/hs/ping`, `/av/hs/pong`, `/av/hs/bye`
- Out: `/av/hs/welcome`, `/av/hs/lane_ack`, `/av/hs/ping`, `/av/hs/pong`, `/av/hs/bye`

A hello with schema version `1` is accepted. Once welcomed, the app pings the hub every second; after 3 missed pongs it sends `bye` and drops all lanes. Lane messages are applied whether or not a session is established.

## Runtime Model

- Every Max for Live device instance is a named lane. Lanes are keyed by `laneId`; bindings match lanes by `laneName`.
- A lane is shown as stale after 1 s without traffic and removed after 5 s. **Reset lanes** in the HUD (or `Ctrl+Shift+R`) clears the registry; live lanes re-register within about a second.
- A binding connects one lane to one behavior, with its own color, sensitivity, decay and an every-Nth-hit divider (1, 2, 4, 8 or 16).
- Multiple lanes can feed the same behavior, and one lane can feed several behaviors.
- The master intensity slider scales every binding's hit response.
- The desktop HUD exposes sections for:
  - `Master` (intensity, packet/event/snapshot rates)
  - `Lanes & Bindings`
  - `Snapshots` (named copies of the bindings and intensity, stored in local storage, up to 12)
  - `Inspector` (hidden by default; `D` toggles it)
- `F12` toggles a debug overlay with frame rate, session state, lanes and per-binding activity. `Ctrl+Shift+L` downloads the inspector state as JSON.
- The Rust side writes a JSON-lines log to `abletonvisual/runtime.log` in the system temp folder; `node tools/tail-logs.mjs [N]` prints the last N lines merged with the devices' `m4l.log`.
