# Max for Live Lane Sender

This folder contains the source patcher and helper script for the `v2` Ableton bridge.
Each device instance is a named visual lane. Use one or more instances on separate Ableton tracks.

## Files

- `src/v2-sync-sender.maxpat`: source Max for Live audio effect patcher.
- `src/v2_sync_sender.js`: lane registration, feature packaging, event detection, and master transport polling.
- `package/v2-sync-sender/`: generated bundle from `npm run build:m4l`.

## Install

1. Run `npm run build:m4l`.
2. Open `max-for-live/package/v2-sync-sender/v2-sync-sender.maxpat` in Max.
3. Save it as a Max Audio Effect or freeze/export it as an `.amxd` from Max.
4. Place the device on any Ableton audio track you want to expose as a lane.
5. Turn `Master` on for exactly one instance if you want Ableton transport and arrangement sections.
6. Launch `v2`; it listens on `127.0.0.1:7777`.

## Controls

- `Enable`: turns lane transmission on or off.
- `Debug`: mirrors device activity into both the Max console and `/v2/debug`.
- `Poll ms`: controls master transport polling and registration heartbeat timing.
- `Lane name`: stable lane identity used by the desktop app and snapshots.
- `Master`: off = normal lane, on = master lane that also sends transport/section metadata.
- `Diagnostics`: emits a structured counters snapshot.
- `Rescan`: refreshes track metadata and, in master mode, cue-point sections.

## Debugging

- Turn on the device's `Debug` toggle to mirror bridge events into the Max console and `/v2/debug`.
- Use `Diagnostics` to emit a full heartbeat summary.
- Use `Rescan` after renaming tracks or adding/moving arrangement cue points.
- In `v2`, open the inspector to see packet counters, last sender, lane registrations, lane events, transport, and the rolling debug log.
