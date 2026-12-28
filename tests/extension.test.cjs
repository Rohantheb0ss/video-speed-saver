const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "../youtube-speed-saver");

class Element {
  constructor() {
    this.children = [];
    this.style = { setProperty(key, value) { this[key] = value; } };
    this.listeners = new Map();
    this.classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => this.classes.add(name)),
      remove: (...names) => names.forEach((name) => this.classes.delete(name)),
      toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name),
      contains: (name) => this.classes.has(name)
    };
    this.offsetWidth = 350;
    this.offsetHeight = 36;
    this.clientWidth = 0;
    this.scrollWidth = 0;
    this.rect = { left: 100, top: 100, right: 900, bottom: 550, width: 800, height: 450 };
  }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  removeEventListener(name) { this.listeners.delete(name); }
  emit(type) { this.listeners.get(type)?.({ type, currentTarget: this }); }
  setAttribute() {}
  append(element) {
    if (this.children.length) this.children.at(-1).nextElementSibling = element;
    element.parentElement = this;
    this.children.push(element);
  }
  remove() { this.parentElement = null; }
  getBoundingClientRect() { return this.rect; }
}

function contentHarness(settings = {}) {
  const videos = [];
  const reports = [];
  const timers = new Map();
  let nextTimer = 0;
  const body = new Element();
  const document = {
    body, documentElement: body, readyState: "loading", fullscreenElement: null,
    querySelectorAll: (selector) => selector === "video" ? videos : [],
    contains: (video) => videos.includes(video),
    createElement: () => new Element(), createElementNS: () => new Element(), addEventListener() {}
  };
  const window = {
    location: new URL("https://example.org/watch"),
    innerWidth: 1200, innerHeight: 800,
    getComputedStyle: (element) => ({ display: "block", visibility: "visible", opacity: "1", ...element.style }),
    setTimeout: (callback, delay) => {
      timers.set(++nextTimer, { callback, delay });
      return nextTimer;
    },
    clearTimeout: (id) => timers.delete(id),
    setInterval: () => 1, addEventListener() {}
  };
  let change;
  const chrome = {
    storage: {
      local: { get: (defaults, callback) => callback({ ...defaults, ...settings }), set() {}, remove() {} },
      onChanged: { addListener(callback) { change = callback; } }
    },
    runtime: { onMessage: { addListener() {} }, sendMessage: (message, callback) => { reports.push(message); callback(); } }
  };
  const context = vm.createContext({
    window, document, chrome, URL, MutationObserver: class { observe() {} },
    ResizeObserver: class { observe() {} disconnect() {} }
  });
  const source = fs.readFileSync(path.join(root, "content.js"), "utf8");
  vm.runInContext(source.replace(/\}\)\(\);\s*$/, `globalThis.api = { calculateStats, getVideoElement,
    attachVideoListener, detectPlaybackRateChange, applyStoredOverlayPosition,
    initialize, setOverlayEnabled, setOverlayPersistent, state }; })();`), context);
  function video(properties = {}) {
    const element = Object.assign(new Element(), { duration: 1680, currentTime: 600, playbackRate: 1.5, paused: false, ended: false }, properties);
    videos.push(element);
    return element;
  }
  return { api: context.api, video, videos, reports, timers, window, document, change };
}

test("only credits playback observed since detection, even when starting partway through", () => {
  const { api, video } = contentHarness();
  const media = video();
  const stats = api.calculateStats();
  assert.equal(stats.actualWatchTime, 720);
  assert.equal(stats.savedTime, 0);
  assert.equal(stats.timeLeft, 720);
  assert.equal(stats.formatted.actualWatch, "12:00");
  assert.equal(stats.formatted.savedPercent, "0%");
  assert.equal(stats.progress, 600 / 1680);
  assert.equal(stats.playbackState, "Playing");
  media.playbackRate = 0.5;
  assert.equal(api.calculateStats().savedTime, 0);
  media.currentTime += 15;
  assert.equal(api.calculateStats().savedTime, -15);
  assert.equal(api.calculateStats().formatted.savingsLabel, "added");
  assert.equal(api.calculateStats().formatted.saved, "0:15");
  media.currentTime = 9999;
  assert.equal(api.calculateStats().timeLeft, 0);
  assert.equal(api.calculateStats().progress, 1);
  media.currentTime = -10;
  assert.equal(api.calculateStats().timeLeft, 3360);
  assert.equal(api.calculateStats().progress, 0);
});

test("ten minutes at 1x then ten at 2x saves five, even after returning to 1x", () => {
  const { api, video, reports } = contentHarness();
  const media = video({ duration: 1200, currentTime: 0, playbackRate: 1 });
  api.initialize();
  media.currentTime = 600;
  media.playbackRate = 2;
  media.emit("ratechange");
  assert.equal(api.calculateStats().savedTime, 0);
  assert.equal(api.calculateStats().actualWatchTime, 900);
  assert.equal(api.calculateStats().timeLeft, 300);
  media.currentTime = 900;
  api.detectPlaybackRateChange();
  assert.equal(reports.at(-1).stats.savedTime, 150);
  assert.deepEqual(Array.from(api.state.overlayValues, value => value.textContent), ["2:30", "15:00", "2:30"]);
  media.currentTime = 1200;
  media.ended = true;
  media.paused = true;
  media.emit("ended");
  media.playbackRate = 1;
  media.emit("ratechange");
  const stats = api.calculateStats();
  assert.equal(stats.timeLeft, 0);
  assert.equal(stats.actualWatchTime, 900);
  assert.equal(stats.savedTime, 300);
  assert.equal(stats.savedPercent, 25);
});

test("pauses, stalled playback, and seeks earn nothing; replays count only as played", () => {
  const { api, video } = contentHarness();
  const media = video({ currentTime: 0, playbackRate: 2 });
  api.initialize();
  media.currentTime = 60;
  media.paused = true;
  media.emit("pause");
  assert.equal(api.calculateStats().savedTime, 30);
  media.currentTime = 900;
  media.emit("seeking");
  media.emit("seeked");
  assert.equal(api.state.overlayValues[0].textContent, "6:30");
  media.paused = false;
  media.emit("playing");
  api.detectPlaybackRateChange();
  assert.equal(api.calculateStats().savedTime, 30);
  assert.equal(api.calculateStats().actualWatchTime, 420);
  for (const destination of [1200, 0]) {
    media.seeking = true;
    media.currentTime = destination;
    api.detectPlaybackRateChange();
    media.emit("seeking");
    media.seeking = false;
    media.emit("seeked");
    assert.equal(api.calculateStats().savedTime, 30);
  }
  media.currentTime = 20;
  media.emit("timeupdate");
  assert.equal(api.calculateStats().savedTime, 40);
});

test("rate changes while the overlay is off and slower playback update net savings", () => {
  const { api, video, reports } = contentHarness({ youtubeSpeedSaverOverlayEnabled: false });
  const media = video({ currentTime: 0, playbackRate: 2 });
  api.initialize();
  media.currentTime = 100;
  media.playbackRate = 1;
  media.emit("ratechange");
  media.currentTime += 40;
  media.playbackRate = 0.5;
  media.emit("ratechange");
  media.currentTime += 20;
  api.detectPlaybackRateChange();
  assert.equal(reports.at(-1).stats.savedTime, 30);
  assert.equal(reports.at(-1).stats.savedPercent, 18.75);
  media.currentTime += 35;
  api.setOverlayEnabled(true);
  assert.equal(api.calculateStats().savedTime, -5);
  assert.equal(api.state.overlayValues[2].textContent, "0:05");
  assert.equal(api.state.overlayValues[2].nextElementSibling.textContent, "added");
});

test("keeps separate totals across players and resets reused elements for new media", () => {
  const { api, video, window } = contentHarness();
  const first = video({ currentTime: 0, playbackRate: 2, currentSrc: "clip-a" });
  api.initialize();
  first.currentTime = 100;
  first.emit("timeupdate");
  first.style.display = "none";
  const second = video({ currentTime: 0, playbackRate: 2 });
  api.detectPlaybackRateChange();
  assert.equal(api.calculateStats().savedTime, 0);
  second.style.display = "none";
  first.style.display = "block";
  first.currentTime = 160;
  api.detectPlaybackRateChange();
  assert.equal(api.calculateStats().savedTime, 50);
  first.currentSrc = "clip-b";
  first.currentTime = 0;
  api.detectPlaybackRateChange();
  assert.equal(api.calculateStats().savedTime, 0);
  first.currentTime = 80;
  first.emit("timeupdate");
  window.location.href += "?v=next";
  api.detectPlaybackRateChange();
  assert.equal(api.calculateStats().savedTime, 0);
  first.currentTime += 60;
  assert.equal(api.calculateStats().savedTime, 30);
  first.emit("emptied");
  assert.equal(api.calculateStats().savedTime, 0);
});

test("clock formatting handles hours, zero savings, pause and end", () => {
  const { api, video } = contentHarness();
  const media = video({ paused: true, playbackRate: 1, duration: 3661, currentTime: 3654 });
  const stats = api.calculateStats();
  assert.equal(stats.playbackState, "Paused");
  assert.equal(stats.formatted.original, "1:01:01");
  assert.equal(stats.formatted.actualWatch, "0:07");
  assert.equal(stats.formatted.timeLeft, "0:07");
  assert.equal(stats.formatted.saved, "0:00");
  assert.equal(stats.formatted.savedPercent, "0%");
  media.ended = true;
  media.currentTime = media.duration;
  assert.equal(api.calculateStats().playbackState, "Ended");
  assert.equal(api.calculateStats().formatted.timeLeft, "0:00");
});

test("ignores hidden and offscreen playing videos in favor of a visible paused player", () => {
  const { api, video } = contentHarness();
  video({ style: { display: "none" } });
  video({ rect: { left: 1500, top: 0, right: 1800, bottom: 200, width: 300, height: 200 } });
  const visible = video({ paused: true });
  assert.equal(api.getVideoElement(), visible);
});

test("late metadata is detected and invalid metadata removes stale overlay", () => {
  const { api, video } = contentHarness();
  const media = video({ duration: NaN });
  api.attachVideoListener();
  assert.equal(api.state.overlay, null);
  media.duration = 120;
  media.emit("loadedmetadata");
  assert.equal(api.state.overlay.classList.contains("visible"), true);
  media.duration = Infinity;
  media.emit("durationchange");
  assert.equal(api.state.overlay, null);
});

test("switching videos cleans listeners and disappearing videos clear overlay", () => {
  const { api, video, videos } = contentHarness();
  const first = video({ paused: true });
  api.attachVideoListener();
  const second = video();
  api.detectPlaybackRateChange();
  assert.equal(api.state.currentVideo, second);
  assert.equal(first.listeners.size, 0);
  videos.length = 0;
  api.detectPlaybackRateChange();
  assert.equal(api.state.overlay, null);
});

test("idle overlay refreshes remaining time and follows video position", () => {
  const { api, video, reports } = contentHarness();
  const media = video();
  api.attachVideoListener();
  api.setOverlayPersistent(true);
  assert.ok(api.state.overlay.classList.contains("yss-brighter-idle"));
  media.currentTime = 780;
  api.detectPlaybackRateChange();
  assert.deepEqual(Array.from(api.state.overlayValues, (value) => value.textContent), [
    "10:00", "12:00", "1:00"
  ]);
  assert.equal(api.state.overlay.style["--yss-progress"], `${780 / 1680 * 100}%`);
  assert.equal(reports.at(-1).stats.timeLeft, 600);
  assert.equal(api.state.overlay.style.top, "116px");
  api.setOverlayEnabled(false);
  assert.equal(api.state.overlay, null);
  api.setOverlayEnabled(true);
  assert.ok(api.state.overlay);
});

function shortsPlayer(settings) {
  const harness = contentHarness(settings);
  const { api, video, window, document } = harness;
  window.location.href = "https://www.youtube.com/shorts/demo?feature=share";
  const media = video({ rect: { left: 420, right: 780, top: 80, bottom: 720, width: 360, height: 640 } });
  const obstacles = [];
  const query = document.querySelectorAll;
  document.querySelectorAll = selector => selector.includes("ytd-shorts") ? obstacles : query(selector);
  api.initialize();
  const { overlay, overlayDetails } = api.state;
  overlay.offsetWidth = 100;
  overlayDetails.scrollWidth = 190;
  api.applyStoredOverlayPosition();
  return { ...harness, media, obstacles, overlay, overlayDetails };
}

test("YouTube Shorts puts the idle and expanded timer outside the video, away from the sidebar", () => {
  const { api, media, obstacles, overlay, overlayDetails } = shortsPlayer();
  obstacles.push({ getBoundingClientRect: () => ({ left: 0, right: 72, width: 72, top: 0, bottom: 800 }) });
  for (const width of [0, 80, 190, 100, 0]) {
    overlayDetails.clientWidth = width;
    overlay.offsetWidth = 100 + width;
    api.applyStoredOverlayPosition();
    const center = parseFloat(overlay.style.left);
    assert.ok(center + overlay.offsetWidth / 2 < media.rect.left);
    assert.ok(center - overlay.offsetWidth / 2 > 72);
  }
  assert.equal(overlay.style.top, "96px");
});

test("Shorts uses the right gap beyond the action buttons, then falls back if both sides are occupied", () => {
  const { api, media, obstacles, overlay } = shortsPlayer();
  obstacles.push({ getBoundingClientRect: () => ({ left: 0, right: 330, width: 330, top: 0, bottom: 800 }) });
  api.applyStoredOverlayPosition();
  assert.ok(parseFloat(overlay.style.left) - overlay.offsetWidth / 2 > media.rect.right + 64);
  obstacles.push({ getBoundingClientRect: () => ({ left: 860, right: 1200, width: 340, top: 80, bottom: 800 }) });
  api.applyStoredOverlayPosition();
  assert.equal(overlay.style.left, "600px");
});

test("Shorts dragging does not move the regular timer, including during in-page navigation", () => {
  const { api, window, overlay } = shortsPlayer({ youtubeSpeedSaverOverlayPosition: { xRatio: 0.5, yRatio: 0.5 } });
  overlay.rect = { left: 304, top: 96, width: 100, height: 36 };
  const event = { pointerId: 1, clientX: 354, clientY: 110, preventDefault() {}, stopPropagation() {} };
  overlay.listeners.get("pointerdown")(event);
  overlay.listeners.get("pointerup")({ ...event, clientY: 220 });
  assert.equal(overlay.style.top, "206px");
  for (const href of ["https://www.youtube.com/watch?v=demo", "https://notyoutube.com/shorts/demo"]) {
    window.location.href = href;
    api.detectPlaybackRateChange();
    assert.equal(api.state.overlay.style.left, "600px");
    assert.equal(api.state.overlay.style.top, "400px");
  }
  window.location.href = "https://www.youtube.com/shorts/next";
  api.detectPlaybackRateChange();
  assert.equal(api.state.overlay.style.top, "206px");
  assert.ok(parseFloat(api.state.overlay.style.left) < 420);
});

test("narrow Shorts fallback keeps its position separate and respects reset", () => {
  const { api, window, media, overlay, change } = shortsPlayer({
    youtubeSpeedSaverOverlayPosition: { xRatio: 0.5, yRatio: 0.75 }
  });
  window.innerWidth = 400;
  media.rect.left = 20;
  media.rect.right = 380;
  api.applyStoredOverlayPosition();
  overlay.rect = { left: 150, top: 96, width: 100, height: 36 };
  overlay.listeners.get("keydown")({ key: "ArrowDown", preventDefault() {}, stopPropagation() {} });
  assert.equal(overlay.style.top, "108px");
  assert.equal(api.state.overlayPosition.yRatio, 0.75);
  change({ youtubeSpeedSaverShortsPosition: { newValue: undefined } }, "local");
  assert.equal(overlay.style.top, "96px");
});

function fullscreenPlayer(position) {
  const harness = contentHarness({ youtubeSpeedSaverOverlayPosition: position });
  const { document, video, window } = harness;
  window.innerWidth = 1920;
  window.innerHeight = 1200;
  const player = new Element();
  player.rect = { left: 0, top: 0, width: 1920, height: 1200, right: 1920, bottom: 1200 };
  const media = video({
    rect: { ...player.rect, top: 60, bottom: 1140, height: 1080 },
    videoWidth: 1920, videoHeight: 1080,
    style: { objectFit: "contain", objectPosition: "50% 50%" }
  });
  player.contains = (node) => node === media;
  document.fullscreenElement = player;
  return { ...harness, media, player };
}

test("fullscreen centers a top timer in the bar and restores its position on exit", () => {
  const { api, document, media } = fullscreenPlayer({ xRatio: 0.875, yRatio: 0.01 });
  api.initialize();
  const { overlay } = api.state;
  assert.equal(overlay.style.top, "12px");
  assert.equal(overlay.style.left, "1680px");
  media.playbackRate = 2;
  media.emit("ratechange");
  assert.equal(overlay.style.top, "12px");
  document.fullscreenElement = null;
  api.detectPlaybackRateChange();
  assert.equal(overlay.style.top, "70.8px");
});

test("fullscreen detects internal letterboxing and ignores cropped or too-small bars", () => {
  const { api, media, player } = fullscreenPlayer();
  media.rect = player.rect;
  api.initialize();
  const { overlay } = api.state;
  assert.equal(overlay.style.top, "12px");
  media.style.objectFit = "cover";
  api.applyStoredOverlayPosition();
  assert.equal(overlay.style.top, "16px");
  media.style.objectFit = "contain";
  media.style.objectPosition = "50% 0%";
  api.applyStoredOverlayPosition();
  assert.equal(overlay.style.top, "16px");
  media.style.objectPosition = "50% 50%";
  media.videoHeight = 1160;
  api.applyStoredOverlayPosition();
  assert.equal(overlay.style.top, "16px");
});

test("a lower timer stays put and can be dragged into the fullscreen bar", () => {
  const { api, document, player } = fullscreenPlayer({ xRatio: 0.5, yRatio: 0.5 });
  api.initialize();
  const { overlay } = api.state;
  assert.equal(overlay.style.top, "570px");
  overlay.rect = { left: 785, top: 570, width: 350, height: 36 };
  const event = { pointerId: 1, clientX: 960, clientY: 580, preventDefault() {}, stopPropagation() {} };
  overlay.listeners.get("pointerdown")(event);
  overlay.listeners.get("pointerup")({ ...event, clientY: 20 });
  assert.equal(overlay.style.top, "10px");
  document.fullscreenElement = null;
  api.detectPlaybackRateChange();
  assert.equal(overlay.style.top, "600px");
  document.fullscreenElement = player;
  api.detectPlaybackRateChange();
  assert.equal(overlay.style.top, "10px");
});

test("narrow players reserve room for the full reveal at every transition width", () => {
  const { api, video } = contentHarness();
  const media = video();
  media.rect.right = media.rect.left + 260;
  api.attachVideoListener();
  const { overlay, overlayDetails } = api.state;
  // Full labels need 290px, condensed icons need 210px.
  Object.defineProperty(overlayDetails, "scrollWidth", {
    get: () => overlay.classList.contains("yss-condensed") ? 110 : 190
  });
  for (const width of [0, 55, 110, 55, 0]) {
    overlayDetails.clientWidth = width;
    overlay.offsetWidth = 100 + width;
    api.applyStoredOverlayPosition();
    assert.ok(overlay.classList.contains("yss-condensed"));
    assert.equal(overlay.classList.contains("yss-minimal"), false);
  }
  media.rect.right = media.rect.left + 400;
  api.applyStoredOverlayPosition();
  assert.equal(overlay.classList.contains("yss-condensed"), false);
});

test("idle mode loads before rendering and responds to saved preference changes", () => {
  const { api, video, change } = contentHarness({ youtubeSpeedSaverOverlayAll: true });
  const media = video();
  api.initialize();
  const { overlay } = api.state;
  assert.ok(overlay.classList.contains("yss-all"));
  change({ youtubeSpeedSaverOverlayAll: { newValue: false } }, "local");
  assert.equal(overlay.classList.contains("yss-all"), false);
  media.playbackRate = 0.75;
  media.emit("ratechange");
  media.currentTime += 30;
  api.detectPlaybackRateChange();
  assert.equal(api.state.overlayValues[2].nextElementSibling.textContent, "added");
  change({ youtubeSpeedSaverOverlayAll: { newValue: true } }, "local");
  assert.ok(overlay.classList.contains("highlighted"));
  assert.ok(overlay.classList.contains("yss-all"));
});

test("rate changes restart the highlight timer and leave the overlay visible afterward", () => {
  const { api, video, timers } = contentHarness();
  const media = video();
  api.attachVideoListener();
  const { overlay } = api.state;
  assert.equal(overlay.classList.contains("highlighted"), false);
  media.playbackRate = 1.75;
  media.emit("ratechange");
  const firstTimer = api.state.highlightTimer;
  assert.ok(overlay.classList.contains("highlighted"));
  media.playbackRate = 2;
  media.emit("ratechange");
  assert.equal(timers.has(firstTimer), false);
  api.detectPlaybackRateChange();
  const { callback, delay } = timers.get(api.state.highlightTimer);
  assert.equal(delay, 2500);
  callback();
  assert.equal(overlay.classList.contains("highlighted"), false);
  assert.ok(overlay.classList.contains("visible"));
});

test("popup tracks playback, time added, progress and lost video reports", () => {
  const { api, video } = contentHarness();
  const media = video({ currentTime: 0 });
  api.attachVideoListener();
  media.currentTime = 600;
  const elements = {};
  const document = {
    getElementById(id) {
      elements[id] = new Element();
      elements[id].parentElement = new Element();
      return elements[id];
    },
    addEventListener() {}
  };
  const popup = vm.createContext({ document });
  vm.runInContext(fs.readFileSync(path.join(root, "popup.js"), "utf8"), popup);
  popup.showStats(api.calculateStats());
  assert.equal(elements["yss-playback"].textContent, "Playing");
  assert.equal(elements["yss-progress"].value, 600 / 1680);
  assert.equal(elements["yss-time-left"].textContent, "12:00");
  assert.equal(elements["yss-saved-percent"].textContent, "33.3% saved");
  media.playbackRate = 0.5;
  media.emit("ratechange");
  media.currentTime += 400;
  media.paused = true;
  media.emit("pause");
  popup.showStats(api.calculateStats());
  assert.equal(elements["yss-playback"].textContent, "Paused");
  assert.equal(elements["yss-saved-label"].textContent, "Time added");
  assert.equal(elements["yss-saved-percent"].textContent, "20% added");
  popup.showStats({ detected: false });
  assert.equal(elements["yss-popup-stats"].hidden, true);
  assert.equal(elements["yss-status"].hidden, true);
  assert.equal(elements["yss-popup-message"].hidden, false);
  popup.showStats(api.calculateStats());
  assert.equal(elements["yss-popup-stats"].hidden, false);
  assert.equal(elements["yss-status"].hidden, false);
  assert.equal(elements["yss-popup-message"].hidden, true);
});

test("frame arbitration prefers playing frames and expires stale reports", () => {
  let receive;
  let removeTab;
  let now = 100;
  const chrome = {
    runtime: { onMessage: { addListener: (callback) => { receive = callback; } } },
    tabs: { onRemoved: { addListener: (callback) => { removeTab = callback; } }, onUpdated: { addListener() {} } }
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, "background.js"), "utf8"), { chrome, Date: { now: () => now } });
  const report = (frameId, priority, detected, label) => receive({ type: "YSS_REPORT_STATS", priority, stats: { detected, label } }, { tab: { id: 1 }, frameId }, () => {});
  const query = () => { let result; receive({ type: "YSS_GET_STATS", tabId: 1 }, {}, (response) => { result = response; }); return result.stats; };
  report(0, 0, false, "top");
  report(2, 100, true, "paused");
  report(3, 1000, true, "playing");
  assert.equal(query().label, "playing");
  now += 5000;
  assert.equal(query().detected, false);
  report(2, 100, true, "new");
  removeTab(1);
  assert.equal(query().detected, false);
});

test("manifest assets exist, icons have correct dimensions, popup IDs match", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json")));
  for (const script of manifest.content_scripts) {
    for (const asset of [...script.js, ...script.css]) assert.ok(fs.existsSync(path.join(root, asset)));
  }
  assert.ok(fs.existsSync(path.join(root, manifest.background.service_worker)));
  for (const [size, file] of Object.entries(manifest.icons)) {
    const png = fs.readFileSync(path.join(root, file));
    assert.equal(png.readUInt32BE(16), Number(size));
    assert.equal(png.readUInt32BE(20), Number(size));
  }
  const html = fs.readFileSync(path.join(root, "popup.html"), "utf8");
  for (const [, file] of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.ok(fs.existsSync(path.join(root, file)), file);
  const js = fs.readFileSync(path.join(root, "popup.js"), "utf8");
  for (const [, id] of js.matchAll(/getElementById\("([^"]+)"\)/g)) assert.ok(html.includes(`id="${id}"`), id);
});
