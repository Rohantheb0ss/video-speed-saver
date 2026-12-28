# Contributing

Keep changes focused, preserve or migrate existing storage keys, and avoid runtime
dependencies or external services unless required. Run `npm run check` and
`npm test` with Node.js 22+ before submitting a pull request.

## Manual Chrome Checks

1. Load `youtube-speed-saver` unpacked, reload after edits, and refresh test tabs.
2. Play at 2x for 10 seconds, then return to 1x. Verify about 10 seconds saved.
   Pause, seek in both directions and check that savings stay fixed. Play at 0.5x
   to check that slower playback reduces savings. Compare the popup and overlay.
3. Test direct navigation, in-page navigation, late metadata, and replaced videos.
4. Check multiple visible/hidden players and cross-origin embedded videos.
5. Hover or focus the countdown. Check that both show all three times. Change the rate
   and verify that the overlay returns to the chosen idle view after 2.5 seconds.
   Test both idle views, brightness, visibility, dragging, arrow keys and reset.
   Reload to verify preferences, then check popup progress and paused/playing status.
6. Check narrow players, long durations, scrolling, resize, and container fullscreen.
7. Verify unsupported/live videos clear stale stats and protected pages fail gracefully.
8. Inspect the service-worker and page content-script consoles for errors.

Include reproduction steps, Chrome version, expected behavior, and the manual
checks performed with bug reports or pull requests. Automated tests use mocks.
