# Changelog

## 1.3.0

- Track time saved at each speed as you watch. Pauses, buffering, and skipped sections earn no savings.
- Estimate total watch time from time already spent watching plus time left at the current speed.
- Expand and collapse the overlay smoothly, respecting reduced-motion settings.
- Move the timer into the upper black bar in fullscreen players when there is room.
- Place the timer beside YouTube Shorts when possible and remember its position separately.

## 1.2.0

- Show a dimmed countdown and progress ring that expand on hover, focus, tap, or speed change.
- Add a choice of idle views and keyboard positioning. Keep existing brightness and position settings.
- Redesign the popup with playback status, a progress bar, and clock-formatted times.
- Label extra watch time at slow speeds as time added.

## 1.1.1

- Replace iframe response races with recent per-frame service-worker reports.
- Ignore hidden and offscreen videos when selecting a player.
- Position overlays over visible video bounds without modifying player layout.
- Clear stale overlays on invalid metadata, disappearing videos, and player changes.
- Refresh visible timing values with seconds and wrap narrow overlays.
- Load saved preferences before the first overlay render.
- Add regression tests, GitHub Actions, installation and privacy documentation.

## 1.1.0

- Support HTML videos on HTTP/HTTPS sites and frames.
- Rename the extension to Video Speed Saver.

## Earlier Versions

- Add the neutral lightning icon, remaining watch time, persistent/drag settings,
  and improved late-loading video detection.
