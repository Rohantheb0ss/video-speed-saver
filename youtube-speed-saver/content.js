(() => {
  if (window.__videoSpeedSaverLoaded) {
    return;
  }

  window.__videoSpeedSaverLoaded = true;

  const OVERLAY_ID = "video-speed-saver-overlay";
  const OVERLAY_POSITION_PADDING = 8;
  const OVERLAY_HIGHLIGHT_MS = 2500;
  const STORAGE_KEY_OVERLAY_ENABLED = "youtubeSpeedSaverOverlayEnabled";
  const STORAGE_KEY_OVERLAY_PERSISTENT = "youtubeSpeedSaverOverlayPersistent";
  const STORAGE_KEY_OVERLAY_ALL = "youtubeSpeedSaverOverlayAll";
  const STORAGE_KEY_OVERLAY_POSITION = "youtubeSpeedSaverOverlayPosition";
  const STORAGE_KEY_SHORTS_POSITION = "youtubeSpeedSaverShortsPosition";
  const OVERLAY_STATS = [
    ["timeLeft", "left"],
    ["actualWatch", "total"],
    ["saved", "saved"]
  ];
  const sessions = new WeakMap();
  const PLAYBACK_EVENTS = [
    "timeupdate", "playing", "pause", "ended", "seeking", "seeked",
    "emptied", "loadstart", "durationchange", "loadedmetadata", "ratechange"
  ];

  const state = {
    currentVideo: null,
    drag: null,
    fallbackIntervalId: null,
    highlightTimer: null,
    lastPlaybackRate: null,
    lastUrl: window.location.href,
    observer: null,
    overlay: null,
    overlayBounds: null,
    overlayDetails: null,
    overlayEnabled: true,
    overlayPersistent: false,
    overlayAll: false,
    overlayPosition: null,
    shortsPosition: null,
    overlayResizeObserver: null,
    overlayValues: [],
    renderTimer: null
  };

  function isSupportedPage() {
    return window.location.protocol === "http:" || window.location.protocol === "https:";
  }

  function isValidPositiveNumber(value) {
    return Number.isFinite(value) && value > 0;
  }

  function getVisibleVideoArea(video) {
    const rect = video.getBoundingClientRect();

    if (rect.width <= 0 || rect.height <= 0) {
      return 0;
    }

    const style = window.getComputedStyle(video);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return 0;
    }

    const width = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
    const height = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
    return width * height;
  }

  function getVideoScore(video) {
    const isPlaying = !video.paused && !video.ended;
    const hasDuration = isValidPositiveNumber(video.duration);
    const hasProgress = Number.isFinite(video.currentTime) && video.currentTime > 0;

    return (
      (isPlaying ? 1_000_000_000 : 0) +
      (hasDuration ? 100_000_000 : 0) +
      (hasProgress ? 10_000 : 0) +
      getVisibleVideoArea(video)
    );
  }

  function getVideoElement() {
    const videos = Array.from(document.querySelectorAll("video"))
      .filter((video) => getVisibleVideoArea(video) > 0);

    if (videos.length === 0) {
      return null;
    }

    return videos.sort((first, second) => getVideoScore(second) - getVideoScore(first))[0];
  }

  function formatTime(seconds) {
    const total = Math.round(Math.abs(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total % 3600 / 60);
    const pad = (value) => String(value).padStart(2, "0");
    return `${hours ? hours + ":" + pad(minutes) : minutes}:${pad(total % 60)}`;
  }

  function getNoVideoStats() {
    return {
      detected: false,
      message: "No video detected."
    };
  }

  function clamp(value, min, max) {
    if (max < min) {
      return (min + max) / 2;
    }

    return Math.min(Math.max(value, min), max);
  }

  function sanitizeOverlayPosition(position) {
    if (
      !position ||
      !Number.isFinite(position.xRatio) ||
      !Number.isFinite(position.yRatio)
    ) {
      return null;
    }

    return {
      xRatio: clamp(position.xRatio, 0, 1),
      yRatio: clamp(position.yRatio, 0, 1),
      letterboxYRatio: Number.isFinite(position.letterboxYRatio)
        ? clamp(position.letterboxYRatio, 0, 1)
        : null
    };
  }

  function samplePlayback(video, eventType) {
    if (eventType === "emptied" || eventType === "loadstart") {
      sessions.delete(video);
      return;
    }

    let session = sessions.get(video);
    if (!session || session.source !== video.currentSrc) {
      session = { source: video.currentSrc, played: 0, watched: 0, position: video.currentTime, running: false };
      sessions.set(video, session);
    }

    // The media clock stops during buffering. A seek moves it without playing
    // the intervening content, so start a new interval at the destination.
    const seeking = video.seeking || eventType === "seeking";
    const position = video.currentTime;
    const delta = position - session.position;
    if (!seeking && eventType !== "seeked" && session.running && delta > 0 && Number.isFinite(delta)) {
      // A ratechange event exposes the new rate, but the interval just ended at the old one.
      session.played += delta;
      session.watched += delta / session.rate;
    }
    session.position = position;
    session.rate = video.playbackRate;
    session.running = !video.paused && !video.ended && !seeking &&
      isValidPositiveNumber(video.duration) && isValidPositiveNumber(session.rate);
    return session;
  }

  function handlePlaybackEvent(event) {
    const video = state.currentVideo;
    if (!video) {
      return;
    }
    samplePlayback(video, event.type);
    if (event.type === "timeupdate" || event.type === "seeking" || event.type === "loadstart") {
      return;
    }
    if (event.type === "ratechange") {
      state.lastPlaybackRate = video.playbackRate;
      highlightOverlay();
    } else {
      updateOverlayMessage();
    }
    reportStats();
  }

  function calculateStats() {
    if (!isSupportedPage()) {
      return getNoVideoStats();
    }

    const video = getVideoElement();
    if (!video) {
      return getNoVideoStats();
    }

    const duration = video.duration;
    const currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const speed = video.playbackRate;

    if (!isValidPositiveNumber(duration) || !isValidPositiveNumber(speed)) {
      return getNoVideoStats();
    }

    const { played, watched } = samplePlayback(video);
    const elapsedTime = Math.min(Math.max(currentTime, 0), duration);
    const timeLeft = (duration - elapsedTime) / speed;
    const actualWatchTime = watched + timeLeft;
    const savedTime = played - watched;
    const savedPercent = played > 0 ? savedTime / played * 100 : 0;

    return {
      actualWatchTime,
      detected: true,
      duration,
      progress: elapsedTime / duration,
      playbackState: video.ended ? "Ended" : video.paused ? "Paused" : "Playing",
      formatted: {
        actualWatch: formatTime(actualWatchTime),
        original: formatTime(duration),
        saved: formatTime(savedTime),
        savedPercent: `${Number(Math.abs(savedPercent).toFixed(1))}%`,
        savingsLabel: savedTime < 0 ? "added" : "saved",
        timeLeft: formatTime(timeLeft)
      },
      savedPercent,
      savedTime,
      speed,
      timeLeft
    };
  }

  function removeDuplicateOverlays() {
    document.querySelectorAll(`#${OVERLAY_ID}`).forEach((overlay) => {
      if (overlay !== state.overlay) {
        overlay.remove();
      }
    });
  }

  function getOverlayHost() {
    const video = getVideoElement();

    const fullscreen = document.fullscreenElement;
    // Native video fullscreen cannot render sibling DOM overlays.
    if (fullscreen === video) {
      return null;
    }
    return fullscreen || document.body;
  }

  function createOverlay() {
    const overlay = document.createElement("div");
    overlay.id = OVERLAY_ID;
    overlay.className = "speed-saver-overlay";
    overlay.setAttribute("role", "timer");
    overlay.dir = "ltr";
    overlay.tabIndex = 0;
    overlay.addEventListener("pointerdown", handleOverlayPointerDown);
    overlay.addEventListener("keydown", handleOverlayKeyDown);

    const details = document.createElement("span");
    details.className = "yss-details";
    state.overlayDetails = details;
    state.overlayValues = OVERLAY_STATS.map(([key, label]) => {
      const metric = document.createElement("span");
      metric.className = `yss-metric yss-${key}`;
      if (key !== "timeLeft") {
        // Lucide Play and Zap. The total icon replaces its label on narrow players.
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("viewBox", "0 0 24 24");
        icon.setAttribute("aria-hidden", "true");
        const path = document.createElementNS(icon.namespaceURI, "path");
        path.setAttribute("d", key === "actualWatch"
          ? "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"
          : "M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z");
        icon.append(path);
        metric.append(icon);
      }
      const caption = document.createElement("span");
      caption.className = "yss-overlay-label";
      caption.textContent = label;
      const value = document.createElement("strong");
      value.className = "yss-overlay-value";
      metric.append(value);
      metric.append(caption);
      const parent = key === "timeLeft" ? overlay : details;
      parent.append(metric);
      return value;
    });
    overlay.append(details);

    // Keep the moving edge inside the player without remeasuring all layout modes per frame.
    state.overlayResizeObserver = new ResizeObserver(() => {
      if (state.overlay === overlay && !state.drag && state.overlayBounds) {
        positionOverlay(state.overlayBounds);
      }
    });
    state.overlayResizeObserver.observe(overlay);
    return overlay;
  }

  function ensureOverlay() {
    if (!document.body) {
      return null;
    }

    removeDuplicateOverlays();

    if (!state.overlay) {
      state.overlay = createOverlay();
    }

    const host = getOverlayHost();
    if (!host) {
      hideOverlay();
      return null;
    }

    if (state.overlay.parentElement !== host) {
      host.append(state.overlay);
    }

    return state.overlay;
  }

  function getFullscreenTopBar(video, rect) {
    const player = document.fullscreenElement;
    if (!player || player === video || !player.contains(video)) {
      return null;
    }

    // Some players center a smaller video element; others letterbox inside it.
    const frame = player.getBoundingClientRect();
    const top = Math.max(0, frame.top);
    let pictureTop = rect.top;
    const style = window.getComputedStyle(video);
    if (style.objectFit === "contain" && video.videoWidth && video.videoHeight) {
      const extra = Math.max(0, rect.height - rect.width * video.videoHeight / video.videoWidth);
      const vertical = style.objectPosition.split(" ")[1];
      if (vertical?.endsWith("%")) {
        pictureTop += extra * clamp(parseFloat(vertical) / 100, 0, 1);
      }
    }

    const height = pictureTop - top;
    return height >= state.overlay.offsetHeight ? { top, height } : null;
  }

  function getShortsBounds(bounds, compactWidth, expandedWidth) {
    const { hostname, pathname } = window.location;
    const isShorts = /(^|\.)youtube\.com$/i.test(hostname) && /^\/shorts(?:\/|$)/.test(pathname);
    if (document.fullscreenElement || !isShorts) {
      return bounds;
    }

    const videoRight = bounds.left + bounds.width;
    let leftStart = 0;
    // Leave room for the vertical like, comment and share controls.
    let rightStart = videoRight + 64;
    let rightEnd = window.innerWidth;
    const obstacles = document.querySelectorAll(
      "ytd-mini-guide-renderer, ytd-guide-renderer, ytd-shorts #actions, " +
      "ytd-shorts ytd-engagement-panel-section-list-renderer, " +
      "ytd-shorts #navigation-button-up, ytd-shorts #navigation-button-down"
    );
    for (const element of obstacles) {
      const rect = element.getBoundingClientRect();
      if (!rect.width || rect.bottom <= bounds.top || rect.top >= bounds.top + bounds.height) {
        continue;
      }
      if (rect.right <= bounds.left) {
        leftStart = Math.max(leftStart, rect.right);
      } else if (rect.left >= videoRight) {
        if (rect.left <= rightStart) {
          rightStart = Math.max(rightStart, rect.right);
        } else {
          rightEnd = Math.min(rightEnd, rect.left);
        }
      }
    }

    const leftWidth = bounds.left - leftStart - OVERLAY_POSITION_PADDING;
    const rightWidth = rightEnd - rightStart;
    const padding = 2 * OVERLAY_POSITION_PADDING;
    // Prefer the left if the entire reveal fits. Otherwise use the wider gap.
    if (Math.max(leftWidth, rightWidth) < compactWidth + padding) {
      return { ...bounds, shorts: true };
    }
    if (leftWidth >= expandedWidth + padding || leftWidth >= rightWidth) {
      return { ...bounds, shorts: true, side: "left", left: leftStart, width: leftWidth };
    }
    return { ...bounds, shorts: true, side: "right", left: rightStart, width: rightWidth };
  }

  function getOverlayPositionBounds() {
    if (!state.overlay) {
      return null;
    }

    const video = getVideoElement();
    if (!video) {
      return null;
    }
    const rect = video.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const bar = getFullscreenTopBar(video, rect);
    const top = bar ? bar.top : Math.max(0, rect.top);
    return {
      bar,
      height: Math.max(0, Math.min(window.innerHeight, rect.bottom) - top),
      left,
      top,
      width: Math.max(0, Math.min(window.innerWidth, rect.right) - left)
    };
  }

  function setOverlayPositionPixels(centerX, top, bounds) {
    if (!state.overlay || !bounds || bounds.width <= 0 || bounds.height <= 0) {
      return null;
    }

    const overlayWidth = state.overlay.offsetWidth;
    const overlayHeight = state.overlay.offsetHeight;
    const halfWidth = overlayWidth / 2;
    const clampedCenterX = clamp(
      centerX,
      OVERLAY_POSITION_PADDING + halfWidth,
      bounds.width - OVERLAY_POSITION_PADDING - halfWidth
    );
    const topPadding = bounds.bar
      ? Math.min(OVERLAY_POSITION_PADDING, (bounds.bar.height - overlayHeight) / 2)
      : OVERLAY_POSITION_PADDING;
    const clampedTop = clamp(
      top,
      topPadding,
      bounds.height - OVERLAY_POSITION_PADDING - overlayHeight
    );

    state.overlay.style.left = `${bounds.left + clampedCenterX}px`;
    state.overlay.style.top = `${bounds.top + clampedTop}px`;

    return {
      centerX: clampedCenterX,
      top: clampedTop
    };
  }

  function applyStoredOverlayPosition() {
    if (!state.overlay || state.drag) {
      return;
    }

    const bounds = getOverlayPositionBounds();
    if (!bounds) {
      return;
    }

    const overlay = state.overlay;
    const details = state.overlayDetails;
    // Account for the clipped part even at rest so the layout stays stable during the reveal.
    overlay.classList.remove("yss-condensed", "yss-minimal", "yss-tiny", "yss-no-space");
    const compactWidth = overlay.offsetWidth - details.clientWidth;
    const expandedWidth = compactWidth + details.scrollWidth;
    const placement = getShortsBounds(bounds, compactWidth, expandedWidth);
    state.overlayBounds = placement;
    const available = Math.max(0, placement.width - 2 * OVERLAY_POSITION_PADDING);
    if (expandedWidth > available) {
      overlay.classList.add("yss-condensed");
      if (overlay.offsetWidth + details.scrollWidth - details.clientWidth > available) {
        overlay.classList.add("yss-minimal");
      }
    }
    if (overlay.offsetWidth > available) {
      overlay.classList.add("yss-tiny");
    }
    if (overlay.offsetWidth > available || overlay.offsetHeight > bounds.height) {
      overlay.classList.add("yss-no-space");
    }
    positionOverlay(placement);
  }

  function positionOverlay(bounds) {
    const saved = bounds.shorts ? state.shortsPosition : state.overlayPosition;
    // Anchor to the edge nearest the Short so the pill grows away from the picture.
    const defaultX = bounds.side === "left" ? 1 : bounds.side === "right" ? 0 : 0.5;
    let top = saved ? saved.yRatio * bounds.height : 16;
    if (bounds.bar) {
      if (saved?.letterboxYRatio != null) {
        top = saved.letterboxYRatio * bounds.height;
      } else if (!saved || saved.yRatio <= 0.05) {
        top = (bounds.bar.height - state.overlay.offsetHeight) / 2;
      }
    }
    setOverlayPositionPixels((saved?.xRatio ?? defaultX) * bounds.width, top, bounds);
  }

  function saveOverlayPosition(centerX, top, bounds) {
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      return;
    }

    const yRatio = top / bounds.height;
    if (bounds.shorts) {
      state.shortsPosition = { xRatio: centerX / bounds.width, yRatio };
      chrome.storage.local.set({ [STORAGE_KEY_SHORTS_POSITION]: state.shortsPosition });
      return;
    }
    state.overlayPosition = {
      xRatio: centerX / bounds.width,
      yRatio: bounds.bar ? (state.overlayPosition?.yRatio ?? 16 / bounds.height) : yRatio,
      letterboxYRatio: bounds.bar ? yRatio : null
    };

    chrome.storage.local.set({
      [STORAGE_KEY_OVERLAY_POSITION]: state.overlayPosition
    });
  }

  function clearOverlayHighlight() {
    if (state.highlightTimer !== null) {
      window.clearTimeout(state.highlightTimer);
      state.highlightTimer = null;
    }
    state.overlay?.classList.remove("highlighted");
  }

  function hideOverlay() {
    clearOverlayHighlight();
    state.overlay?.classList.remove("visible");
  }

  function removeOverlay() {
    hideOverlay();

    if (state.overlay) {
      state.overlayResizeObserver.disconnect();
      state.overlayResizeObserver = null;
      state.overlay.remove();
      state.overlay = null;
      state.overlayDetails = null;
      state.overlayBounds = null;
      state.overlayValues = [];
    }
    state.drag = null;
  }

  function updateOverlayMessage() {
    if (!state.overlayEnabled) {
      return null;
    }

    const stats = calculateStats();
    if (!stats.detected) {
      removeOverlay();
      return null;
    }

    const overlay = ensureOverlay();
    if (!overlay) {
      return null;
    }

    OVERLAY_STATS.forEach(([key], index) => {
      const value = state.overlayValues[index];
      if (value.textContent !== stats.formatted[key]) {
        value.textContent = stats.formatted[key];
      }
    });

    const label = state.overlayValues.at(-1).nextElementSibling;
    if (label.textContent !== stats.formatted.savingsLabel) {
      label.textContent = stats.formatted.savingsLabel;
    }
    overlay.style.setProperty("--yss-progress", `${stats.progress * 100}%`);
    overlay.setAttribute("aria-label", OVERLAY_STATS.map(([key, caption]) =>
      `${stats.formatted[key]} ${key === "saved" ? stats.formatted.savingsLabel : caption}`
    ).join(", "));
    overlay.classList.add("visible");
    overlay.classList.toggle("yss-added", stats.savedTime < 0);
    overlay.classList.toggle("yss-all", state.overlayAll);
    overlay.classList.toggle("yss-brighter-idle", state.overlayPersistent);
    applyStoredOverlayPosition();

    return overlay;
  }

  function highlightOverlay() {
    const overlay = updateOverlayMessage();
    if (!overlay) {
      return;
    }

    if (state.highlightTimer !== null) {
      window.clearTimeout(state.highlightTimer);
    }
    overlay.classList.add("highlighted");
    applyStoredOverlayPosition();
    state.highlightTimer = window.setTimeout(() => {
      overlay.classList.remove("highlighted");
      state.highlightTimer = null;
    }, OVERLAY_HIGHLIGHT_MS);
  }

  function handleOverlayKeyDown(event) {
    const offsets = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] };
    if (!Object.hasOwn(offsets, event.key) || state.drag) {
      return;
    }
    const bounds = state.overlayBounds;
    if (!bounds) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const [dx, dy] = offsets[event.key];
    const rect = state.overlay.getBoundingClientRect();
    const position = setOverlayPositionPixels(
      rect.left + rect.width / 2 - bounds.left + dx, rect.top - bounds.top + dy, bounds
    );
    if (position) {
      saveOverlayPosition(position.centerX, position.top, bounds);
    }
  }

  function handleOverlayPointerDown(event) {
    if (!state.overlay || (event.button !== undefined && event.button !== 0)) {
      return;
    }

    if (!state.overlayBounds) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (event.pointerType === "touch") {
      highlightOverlay();
    }
    state.overlay.classList.add("dragging");
    applyStoredOverlayPosition();
    const bounds = state.overlayBounds;
    const rect = state.overlay.getBoundingClientRect();

    state.drag = {
      bounds,
      pointerId: event.pointerId,
      startCenterX: rect.left + rect.width / 2 - bounds.left,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startTop: rect.top - bounds.top
    };

    try {
      state.overlay.setPointerCapture(event.pointerId);
    } catch (_error) {
      // Pointer capture can fail if the browser cancels the pointer first.
    }
    state.overlay.addEventListener("pointermove", handleOverlayPointerMove);
    state.overlay.addEventListener("pointerup", handleOverlayPointerUp);
    state.overlay.addEventListener("pointercancel", handleOverlayPointerUp);
  }

  function handleOverlayPointerMove(event) {
    if (!state.overlay || !state.drag || event.pointerId !== state.drag.pointerId) {
      return;
    }

    event.preventDefault();

    setOverlayPositionPixels(
      state.drag.startCenterX + event.clientX - state.drag.startClientX,
      state.drag.startTop + event.clientY - state.drag.startClientY,
      state.drag.bounds
    );
  }

  function handleOverlayPointerUp(event) {
    if (!state.overlay || !state.drag || event.pointerId !== state.drag.pointerId) {
      return;
    }

    event.preventDefault();

    const position = setOverlayPositionPixels(
      state.drag.startCenterX + event.clientX - state.drag.startClientX,
      state.drag.startTop + event.clientY - state.drag.startClientY,
      state.drag.bounds
    );

    if (position) {
      saveOverlayPosition(position.centerX, position.top, state.drag.bounds);
    }

    try {
      state.overlay.releasePointerCapture(event.pointerId);
    } catch (_error) {
      // The pointer may already be released after cancellation.
    }
    state.overlay.removeEventListener("pointermove", handleOverlayPointerMove);
    state.overlay.removeEventListener("pointerup", handleOverlayPointerUp);
    state.overlay.removeEventListener("pointercancel", handleOverlayPointerUp);
    state.overlay.classList.remove("dragging");
    state.drag = null;
    applyStoredOverlayPosition();
  }

  function queueAttachVideo() {
    if (state.renderTimer) {
      return;
    }

    state.renderTimer = window.setTimeout(() => {
      state.renderTimer = null;
      attachVideoListener();
    }, 100);
  }

  function attachVideoListener() {
    if (!isSupportedPage()) {
      detachVideoListener();
      removeOverlay();
      return;
    }

    const video = getVideoElement();
    if (video === state.currentVideo) {
      return;
    }

    detachVideoListener();
    removeOverlay();
    state.currentVideo = video;

    if (state.currentVideo) {
      state.lastPlaybackRate = state.currentVideo.playbackRate;
      samplePlayback(state.currentVideo);
      for (const type of PLAYBACK_EVENTS) {
        state.currentVideo.addEventListener(type, handlePlaybackEvent);
      }
      updateOverlayMessage();
    }
  }

  function detachVideoListener() {
    if (!state.currentVideo) {
      return;
    }

    const session = sessions.get(state.currentVideo);
    if (session) {
      session.running = false;
    }
    for (const type of PLAYBACK_EVENTS) {
      state.currentVideo.removeEventListener(type, handlePlaybackEvent);
    }
    state.currentVideo = null;
    state.lastPlaybackRate = null;
  }

  function detectPlaybackRateChange() {
    if (window.location.href !== state.lastUrl) {
      handleNavigationChange();
    }
    attachVideoListener();
    reportStats();

    if (!state.currentVideo) {
      return;
    }

    const playbackRate = state.currentVideo.playbackRate;
    if (Number.isFinite(playbackRate) && playbackRate !== state.lastPlaybackRate) {
      state.lastPlaybackRate = playbackRate;
      highlightOverlay();
    } else {
      updateOverlayMessage();
    }
  }

  function handleNavigationChange() {
    if (window.location.href !== state.lastUrl) {
      const previous = new URL(state.lastUrl);
      const next = new URL(window.location.href);
      if (previous.pathname !== next.pathname || previous.searchParams.get("v") !== next.searchParams.get("v")) {
        sessions.delete(state.currentVideo);
      }
      state.lastUrl = window.location.href;
      detachVideoListener();
      removeOverlay();
    }

    queueAttachVideo();
  }

  function startObservers() {
    if (!state.observer && document.documentElement) {
      state.observer = new MutationObserver(() => {
        if (
          window.location.href !== state.lastUrl ||
          !state.currentVideo ||
          !document.contains(state.currentVideo)
        ) {
          handleNavigationChange();
        }
      });

      state.observer.observe(document.documentElement, {
        childList: true,
        subtree: true
      });
    }

    window.addEventListener("yt-navigate-finish", handleNavigationChange);
    window.addEventListener("yt-page-data-updated", handleNavigationChange);
    window.addEventListener("popstate", handleNavigationChange);
    window.addEventListener("hashchange", handleNavigationChange);
    window.addEventListener("resize", applyStoredOverlayPosition);
    window.addEventListener("scroll", applyStoredOverlayPosition, true);
    document.addEventListener("fullscreenchange", detectPlaybackRateChange);
    document.addEventListener("playing", queueAttachVideo, true);

    if (!state.fallbackIntervalId) {
      state.fallbackIntervalId = window.setInterval(detectPlaybackRateChange, 1000);
    }
  }

  function setOverlayEnabled(enabled) {
    state.overlayEnabled = enabled !== false;

    if (!state.overlayEnabled) {
      removeOverlay();
    } else {
      updateOverlayMessage();
    }
  }

  function setOverlayPersistent(enabled) {
    state.overlayPersistent = enabled === true;
    updateOverlayMessage();
  }

  function initialize() {
    chrome.storage.local.get({
      [STORAGE_KEY_OVERLAY_ENABLED]: true,
      [STORAGE_KEY_OVERLAY_PERSISTENT]: false,
      [STORAGE_KEY_OVERLAY_ALL]: false,
      [STORAGE_KEY_SHORTS_POSITION]: null,
      [STORAGE_KEY_OVERLAY_POSITION]: null
    }, (result) => {
      state.overlayEnabled = result[STORAGE_KEY_OVERLAY_ENABLED] !== false;
      state.overlayPersistent = result[STORAGE_KEY_OVERLAY_PERSISTENT] === true;
      state.overlayAll = result[STORAGE_KEY_OVERLAY_ALL] === true;
      state.overlayPosition = sanitizeOverlayPosition(result[STORAGE_KEY_OVERLAY_POSITION]);
      state.shortsPosition = sanitizeOverlayPosition(result[STORAGE_KEY_SHORTS_POSITION]);
      startObservers();
      attachVideoListener();
      reportStats();
    });
  }

  function reportStats() {
    const stats = calculateStats();
    const video = getVideoElement();
    const priority = stats.detected && video ? getVideoScore(video) : 0;
    // The service worker selects across frames instead of racing sendResponse callbacks.
    chrome.runtime.sendMessage({ type: "YSS_REPORT_STATS", stats, priority }, () => {
      void chrome.runtime.lastError;
    });
  }

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") {
      return;
    }

    if (changes[STORAGE_KEY_OVERLAY_ENABLED]) {
      setOverlayEnabled(changes[STORAGE_KEY_OVERLAY_ENABLED].newValue);
    }

    if (changes[STORAGE_KEY_OVERLAY_PERSISTENT]) {
      setOverlayPersistent(changes[STORAGE_KEY_OVERLAY_PERSISTENT].newValue);
    }

    if (changes[STORAGE_KEY_OVERLAY_ALL]) {
      state.overlayAll = changes[STORAGE_KEY_OVERLAY_ALL].newValue === true;
      updateOverlayMessage();
    }

    if (changes[STORAGE_KEY_OVERLAY_POSITION]) {
      state.overlayPosition = sanitizeOverlayPosition(changes[STORAGE_KEY_OVERLAY_POSITION].newValue);
      applyStoredOverlayPosition();
    }
    if (changes[STORAGE_KEY_SHORTS_POSITION]) {
      state.shortsPosition = sanitizeOverlayPosition(changes[STORAGE_KEY_SHORTS_POSITION].newValue);
      applyStoredOverlayPosition();
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initialize, { once: true });
  } else {
    initialize();
  }
})();
