# Video Speed Saver

See the [project README](https://github.com/Rohantheb0ss/video-speed-saver#readme)
and [privacy details](https://github.com/Rohantheb0ss/video-speed-saver/blob/main/PRIVACY.md).

Video Speed Saver tracks time saved as you watch HTML videos, even if you change speeds.
Hover, focus, tap, or change playback speed to reveal your estimated total watch time
and savings so far. Choose **All three** in the popup to keep these details visible
when idle. The popup also shows playback status, original duration, and savings as a
percentage of the video time actually played.

## Install

1. Extract **video-speed-saver-1.3.0.zip** to a folder you will keep. Chrome loads the extension from there.
2. Open `chrome://extensions` in desktop Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select this folder, which contains `manifest.json`.
4. Refresh open video tabs. Play a video and hover over the countdown to see all three times.

To update, replace the extension files in the same folder, click **Reload** on
Video Speed Saver at `chrome://extensions`, then refresh your video tabs.
Check that the extension card shows version **1.3.0**.

## How time is counted

**Left** estimates the remaining time at the current speed. **Total** adds the time
already spent watching. **Saved** compares the segments you played with how long
they would have taken at 1x. Pauses, buffering and skipped sections earn no savings.

For example, playing 10 minutes at 1x and the next 10 minutes at 2x takes
15 minutes, saving 5 minutes. Switching back to 1x keeps those savings.
Tracking begins on detection and resets on a new video or page reload.

## Known Limitations

- The extension loads on HTTP and HTTPS pages, including frames, so it can detect embedded videos.
- Browser-internal pages like `chrome://` pages cannot run extension content scripts.
- Live streams and videos with unavailable, `NaN`, or infinite duration are shown as `No video detected.`
- Sites with custom, DRM-only, canvas-based, or closed shadow DOM players may not expose a readable HTML video element.
- Slower playback offsets savings. A negative balance is shown as time added.
