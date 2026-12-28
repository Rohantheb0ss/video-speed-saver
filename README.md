# Video Speed Saver

[![Extension checks](https://github.com/Rohantheb0ss/video-speed-saver/actions/workflows/check.yml/badge.svg)](https://github.com/Rohantheb0ss/video-speed-saver/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

<img src="youtube-speed-saver/icons/speed-saver-128.png" width="80" height="80" alt="Video Speed Saver icon">

A lightweight Chrome extension that tracks time saved across playback speed changes
and estimates your remaining and total watch time. Supports visible HTML videos on HTTP/HTTPS
websites and embedded frames.

## Screenshots

Hover over the countdown or change playback speed to see all three times.
Open the extension popup for a breakdown and overlay settings.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/screenshots/overlay.png">
    <img src="docs/screenshots/overlay-hover.gif" width="450" alt="Hovering over the 2:30 countdown reveals 15:00 total and 2:30 saved. Moving the pointer away collapses the overlay.">
  </picture>
  <img src="docs/screenshots/popup.png" width="324" alt="Extension popup showing 16.7% saved, watch times and overlay settings">
</p>

## Install

1. Download [video-speed-saver-1.3.0.zip](https://github.com/Rohantheb0ss/video-speed-saver/releases/download/v1.3.0/video-speed-saver-1.3.0.zip) from the [release page](https://github.com/Rohantheb0ss/video-speed-saver/releases/tag/v1.3.0). Skip the **Source code** archives.
2. Extract the ZIP to a folder you will keep. Chrome loads the extension from that folder.
3. Open `chrome://extensions` in desktop Chrome and enable **Developer mode**.
4. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
5. Refresh open video tabs. Play a video and hover over the countdown to see all three times.

**Updating an existing install?** Replace the extension files in the same folder,
click **Reload** on Video Speed Saver at `chrome://extensions`, then refresh your video tabs.

**Installing from source?** Select the **youtube-speed-saver** folder inside the repository
instead of the repository root. No build step, dependency installation, or account is needed.

This is an unpacked developer installation, not a Chrome Web Store listing.

## Features

- Tracks net time saved so far, even if you change speed or hide the overlay.
- Selects a visible video, favoring a playing one when multiple players exist.
- Rechecks every second and responds to metadata, playback, and navigation events.
- Popup selects the highest-ranked recent video report across frames.
- A dimmed countdown and progress ring show how much viewing time remains.
- Hover, focus, or tap to see all three times. Speed changes show them for 2.5 seconds.
- The timer expands and collapses smoothly unless reduced motion is enabled.
- In supported fullscreen players, the timer can use the black bar above the picture.
- In the popup, set **Idle view** to **Time left** or **All three** and adjust **Brighter when idle**.
- YouTube Shorts uses open space beside the video when available, with a separate saved position.
- Drag the overlay or focus it and use the arrow keys. **Reset position** restores both default positions.
- Narrow players use icons in place of labels, then just the countdown if needed.

## Calculations

```text
Played    = sum of video seconds actually played
Watched   = sum of each played segment's seconds / its playback rate
Left      = (duration - current position) / current playback rate
Total     = watched + left
Saved     = played - watched
Saved %   = saved / played * 100 (zero before playback)
```

Watch the first 10 minutes of a 20-minute video at 1x and the rest at 2x.
At the 15-minute mark, you have saved 2:30 and have 2:30 left. At the end
you have spent 15:00 watching and saved 5:00 (25%). Returning to 1x keeps
what you saved. Slower playback offsets savings and can result in **time added**.

Tracking starts when the player is detected, not at the start of a resumed video.
Pauses, buffering and skipped sections don't count. Replayed sections count when
you watch them again. Only the remaining time is projected at the current speed.
The counters stay in memory for the current video and reset on a new video or page reload.

## Permissions And Privacy

`storage` saves overlay preferences and position. `activeTab` identifies the active
tab for the popup and controls. HTTP/HTTPS host access enables video detection
across supported websites and frames. Restrict site access in Chrome as desired.

No analytics, external requests, accounts, or watch-history storage. Frame timing
reports are held briefly in service-worker memory. See [PRIVACY.md](PRIVACY.md).

## Limitations

- Protected browser pages and the Chrome Web Store do not allow injection.
- Local `file://` videos are outside the supported URL patterns.
- Live streams and videos without finite positive duration cannot produce estimates.
- Shadow-root videos, canvas players, and some custom players are not supported.
- DOM overlays cannot appear over native video fullscreen or Picture-in-Picture; container fullscreen can work.
- Each frame manages its own overlay, so separate frames can each show a countdown.
- Hidden/offscreen videos are ignored. Background tabs can be throttled; popup reports may take a second to refresh.
- Site CSS and unusual transformed containers may affect overlay placement.

## Development

Node.js 22+ is needed only for checks. There are no npm dependencies.

```sh
npm run check
npm test
```

Tests use Node's built-in runner with mocked browser APIs. They cover calculations,
late metadata, video switching, visibility, overlay updates, frame arbitration,
and packaged assets. GitHub Actions runs these checks on pushes and pull requests.
They do not replace real Chrome testing; see [CONTRIBUTING.md](CONTRIBUTING.md).

## Layout

```text
youtube-speed-saver/   Load this folder as the extension
  manifest.json       Manifest V3 permissions and entry points
  content.js          Detection, timing, overlay, dragging
  background.js       Recent frame reports and popup selection
  popup.*             Popup stats and settings
  styles.css          On-video overlay styles
  icons/              PNG icons and Lucide license
tests/                Dependency-free regression tests
.github/workflows/    Automated checks
```

## License

[MIT](LICENSE). Contributions are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).
The interface uses [Lucide icons](youtube-speed-saver/icons/LUCIDE-LICENSE.txt).
