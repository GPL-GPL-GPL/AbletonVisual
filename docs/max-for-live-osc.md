# Max for Live OSC Bridge

`v2` listens on `127.0.0.1:7777` for OSC from Max for Live.

The source patcher lives in `max-for-live/src/v2-sync-sender.maxpat`. Run `npm run build:m4l` to package it with `v2_sync_sender.js` into `max-for-live/package/v2-sync-sender/`.

## Messages

- `/v2/transport bpm isPlaying beatPhase barPhase downbeat`
- `/v2/section name progress`
- `/v2/macro name value`
- `/v2/debug level message`

## Recommended mapping

- `bpm`: Live's current transport tempo.
- `isPlaying`: `1` while transport is running, `0` otherwise.
- `beatPhase`: normalized `0..1` phase inside the current beat.
- `barPhase`: normalized `0..1` phase inside the current four-beat bar.
- `downbeat`: `1` on the first beat of the bar, `0` otherwise.
- `section`: current arrangement or clip label.
- `progress`: normalized section progress.
- `macro`: one of `intensity`, `evolveRate`, `density`, `colorBias`, `cameraEnergy`.
- `debug`: one of `debug`, `info`, `warn`, `error` plus a human-readable message from the device.

## Device behavior

- The device is a pass-through Max Audio Effect meant for Ableton's master track.
- Live transport is polled from LiveAPI on a configurable interval. Default is `100ms`.
- Arrangement cue points are used for section naming and progress whenever available.
- `Diagnostics` emits a full heartbeat summary to both the Max console and `/v2/debug`.
- `Rescan` reloads cue points after arrangement edits.

## Debug workflow

- In Max: leave `Debug` on while integrating. The patch mirrors debug events to the Max console via `print v2.debug`.
- In `v2`: open the inspector to see audio and signal counters, fallback state, last sender, last transport/section/macro payloads, and the rolling event log.
- If the desktop app shows audio fallback while Live is playing, first confirm the Max console is printing heartbeat messages and the device is still targeting `127.0.0.1:7777`.

## Failure mode

If the OSC bridge goes silent for roughly two seconds, `v2` automatically falls back to audio-derived timing without resetting the world.
