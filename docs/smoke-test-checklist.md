# Smoke Test Checklist

## Desktop shell

- Launch `v2` with `npm run tauri dev`.
- Confirm the renderer appears with the HUD and no scene-switch UI.
- Confirm the world idles cleanly before any Ableton sync traffic arrives.

## Lane-only sync

- Build the sender with `npm run build:m4l`.
- Load one sender instance on a normal Ableton track, leave `Master` off, and start playback.
- Confirm the device counters grow and the Max console shows registration/debug traffic.
- Confirm the `Lanes` section shows a connected lane and the world animates even without a master lane.
- Confirm the inspector shows route fallback details instead of silently idling.

## Master sync

- Turn `Master` on for exactly one sender instance.
- Confirm `transport` and `section` data populate in the inspector.
- Confirm any `Master` route warning clears once the master lane is live.

## Diagnostics

- Open the inspector from the HUD or press `D`.
- Trigger `Diagnostics` in the Max device and confirm a `/v2/debug` event appears in the rolling log.
- Confirm missing named lanes or missing master transport surface as route warnings in the HUD/inspector instead of silently producing zero motion.
- Confirm malformed sync traffic leaves a warning event instead of crashing the desktop app.

## Evolution

- Let the scene run for at least 20 minutes.
- Confirm palette, camera, and density drift gradually rather than hard-switching.
- Freeze evolution, confirm the world stays musically reactive, then resume.
