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
    this.rect = { left: 100, top: 100, right: 900, bottom: 550, width: 800, height: 450 };
  }
  addEventListener(name, callback) { this.listeners.set(name, callback); }
  removeEventListener(name) { this.listeners.delete(name); }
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
    location: { href: "https://example.org/watch", protocol: "https:" },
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
    window, document, chrome, MutationObserver: class { observe() {} },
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

test("calculates full length, savings and remaining time from current progress", () => {
  const { api, video } = contentHarness();
  const media = video();
  const stats = api.calculateStats();
  assert.equal(stats.actualWatchTime, 1120);
  assert.equal(stats.savedTime, 560);
  assert.equal(stats.timeLeft, 720);
  assert.equal(stats.formatted.actualWatch, "18:40");
  assert.equal(stats.formatted.savedPercent, "33.3%");
  assert.equal(stats.progress, 600 / 1680);
  assert.equal(stats.playbackState, "Playing");
  media.playbackRate = 0.5;
  assert.equal(api.calculateStats().savedTime, -1680);
  assert.equal(api.calculateStats().formatted.savingsLabel, "added");
  assert.equal(api.calculateStats().formatted.saved, "28:00");
  media.currentTime = 9999;
  assert.equal(api.calculateStats().timeLeft, 0);
  assert.equal(api.calculateStats().progress, 1);
  media.currentTime = -10;
  assert.equal(api.calculateStats().timeLeft, 3360);
  assert.equal(api.calculateStats().progress, 0);
});

test("clock formatting handles hours, zero savings, pause and end", () => {
  const { api, video } = contentHarness();
  const media = video({ paused: true, playbackRate: 1, duration: 3661, currentTime: 3654 });
  const stats = api.calculateStats();
  assert.equal(stats.playbackState, "Paused");
  assert.equal(stats.formatted.actualWatch, "1:01:01");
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
  media.listeners.get("loadedmetadata")();
  assert.equal(api.state.overlay.classList.contains("visible"), true);
  media.duration = Infinity;
  media.listeners.get("durationchange")();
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
    "10:00", "18:40", "9:20"
  ]);
  assert.equal(api.state.overlay.style["--yss-progress"], `${780 / 1680 * 100}%`);
  assert.equal(reports.at(-1).stats.timeLeft, 600);
  assert.equal(api.state.overlay.style.top, "116px");
  api.setOverlayEnabled(false);
  assert.equal(api.state.overlay, null);
  api.setOverlayEnabled(true);
  assert.ok(api.state.overlay);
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
  media.listeners.get("ratechange")();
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
  media.listeners.get("ratechange")();
  const firstTimer = api.state.highlightTimer;
  assert.ok(overlay.classList.contains("highlighted"));
  media.playbackRate = 2;
  media.listeners.get("ratechange")();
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
  const media = video();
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
  media.paused = true;
  media.playbackRate = 0.5;
  popup.showStats(api.calculateStats());
  assert.equal(elements["yss-playback"].textContent, "Paused");
  assert.equal(elements["yss-saved-label"].textContent, "Time added");
  assert.equal(elements["yss-saved-percent"].textContent, "100% added");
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
