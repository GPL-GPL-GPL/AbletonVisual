# v2

`v2` is a fresh Tauri desktop shell for a multi-lane Max-for-Live-first visual engine.
It combines:

- A Rust lane registry and OSC receiver on `127.0.0.1:7777`
- One Max for Live audio effect device that can run on any Ableton track as a named lane
- A routing-driven renderer with six visual modules:
  - `Pulse`
  - `Aura`
  - `Bloom`
  - `Particles`
  - `Camera`
  - `Palette`
- A single shader-first Three.js world that stays ambient when idle and only accents from routed lane data

## Development

```bash
npm install
npm run dev
```

In another terminal:

```bash
npm run tauri dev
```

## Tests

```bash
npm test
cd src-tauri
cargo test
```

## Max for Live

```bash
npm run build:m4l
```

That packages the lane sender device into `max-for-live/package/v2-sync-sender/`.

- `max-for-live/src/` is the editable source patch and sender script.
- `max-for-live/package/v2-sync-sender/` is the generated distribution bundle from `npm run build:m4l`.
- `builds/` is local scratch space for ad hoc binaries and debug output and should remain untracked.

## OSC Contract

The desktop app listens for lane OSC on `127.0.0.1:7777`:

- `/v2/lane/register laneName role trackName`
- `/v2/lane/frame laneName level rms peak sub bass lowMid highMid presence air centroid flux gate sustain`
- `/v2/lane/event laneName type strength`
- `/v2/master/transport bpm isPlaying beatPhase barPhase`
- `/v2/master/section sectionName sectionProgress`
- `/v2/debug laneName level message`

`role` is `lane` or `master`. Only the master lane emits transport and section metadata.

## Runtime Model

- Every Max for Live device instance is a named lane.
- A master lane is optional for lane-reactive visuals. If no live master lane exists, routes targeting `Master` fall back to the first live lane.
- Beat, bar, and section signals still require a live master lane to populate Ableton transport metadata.
- Lanes can be routed to any combination of the six modules.
- Multiple lanes can feed the same module, and one lane can feed several modules.
- The desktop HUD exposes sections for:
  - `Overview`
  - `Lanes`
  - `Modules`
  - `Routing`
  - `Master`
  - `Snapshots`
  - `Inspector`
