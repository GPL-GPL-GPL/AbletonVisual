# Max for Live OSC Bridge

AbletonVisual listens on `127.0.0.1:7777` for OSC from Max for Live.

The M4L device sources live in [abletonvisual-m4l](https://github.com/GPL-GPL-GPL/abletonvisual-m4l).

## Messages

Every Max for Live device instance is a named lane. One lane may optionally register with `role=master` to emit transport and section metadata.

- `/av/lane/register laneName role trackName`
- `/av/lane/frame laneName level rms peak sub bass lowMid highMid presence air centroid flux gate sustain`
- `/av/lane/event laneName type strength`
- `/av/master/transport bpm isPlaying beatPhase barPhase`
- `/av/master/section sectionName sectionProgress`
- `/av/debug laneName level message`

## Field reference

- `laneName`: the user-set name of the M4L device instance. Also the lane identifier used for routing.
- `role`: `lane` or `master`. Only one master should be active at a time.
- `trackName`: the Ableton track hosting the device (for HUD display only).
- `level` / `rms` / `peak`: broadband loudness, normalized.
- `sub` / `bass` / `lowMid` / `highMid` / `presence` / `air`: per-band energy from the sender's analyzer.
- `centroid`: spectral centroid, normalized.
- `flux`: frame-to-frame spectral change.
- `gate` / `sustain`: boolean-valued continuous gates (held state).
- `type`: event classifier — `attack`, `release`, or `hit`.
- `strength`: event magnitude, normalized.
- `bpm`: current Live transport tempo.
- `isPlaying`: `1` while transport is running, `0` otherwise.
- `beatPhase`: normalized `0..1` phase inside the current beat.
- `barPhase`: normalized `0..1` phase inside the current four-beat bar.
- `sectionName`: current arrangement or clip label (may be empty).
- `sectionProgress`: normalized section progress.
- `level` (on `/av/debug`): one of `debug`, `info`, `warn`, `error`.
- `message`: human-readable debug text from the device.

## Device behavior

- The device is a pass-through Max Audio Effect that can sit on any Ableton track as a lane, or on the master as the master lane.
- Live transport is polled from LiveAPI on a configurable interval. Default is `33ms`.
- Arrangement cue points are used for section naming and progress whenever available.
- `Diagnostics` emits a full heartbeat summary to both the Max console and `/av/debug`.
- `Rescan` reloads cue points after arrangement edits.

## Debug workflow

- In Max: leave `Debug` on while integrating. The patch mirrors debug events to the Max console via `print av.debug`.
- In AbletonVisual: open the Inspector HUD section to see packet counters, last sender, last registration, last lane event, and the rolling event log.
- If the HUD shows zero lanes while Live is playing, confirm the Max console is printing heartbeat messages and the device is still targeting `127.0.0.1:7777`.

## Runtime fallback

- If no live master lane exists, routes targeting `Master` fall back to the first live lane.
- Beat, bar, and section signals still require a live master lane; without one they remain at their idle values.
