# AbletonVisual

AbletonVisual is a Tauri desktop shell for a multi-lane Max-for-Live-first visual engine.
It combines:

- A Rust lane registry and OSC receiver on `127.0.0.1:7777`
- Max for Live audio effect devices (see [abletonvisual-m4l](https://github.com/GPL-GPL-GPL/abletonvisual-m4l)) that run on any Ableton track as named lanes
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

## OSC Contract

The desktop app listens for lane OSC on `127.0.0.1:7777`. See [abletonvisual-m4l](https://github.com/GPL-GPL-GPL/abletonvisual-m4l) for the M4L devices that implement this protocol.

- `/av/lane/register laneName role trackName`
- `/av/lane/frame laneName level rms peak sub bass lowMid highMid presence air centroid flux gate sustain`
- `/av/lane/event laneName type strength`
- `/av/master/transport bpm isPlaying beatPhase barPhase`
- `/av/master/section sectionName sectionProgress`
- `/av/debug laneName level message`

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
