const MESSAGE_GET_STATS = "YSS_GET_STATS";
const STORAGE_KEY_OVERLAY_ENABLED = "youtubeSpeedSaverOverlayEnabled";
const STORAGE_KEY_OVERLAY_PERSISTENT = "youtubeSpeedSaverOverlayPersistent";
const STORAGE_KEY_OVERLAY_ALL = "youtubeSpeedSaverOverlayAll";
const STORAGE_KEY_OVERLAY_POSITION = "youtubeSpeedSaverOverlayPosition";
const STORAGE_KEY_SHORTS_POSITION = "youtubeSpeedSaverShortsPosition";

const elements = {
  actualWatch: document.getElementById("yss-actual-watch"),
  idleTime: document.getElementById("yss-idle-time"),
  idleAll: document.getElementById("yss-idle-all"),
  message: document.getElementById("yss-popup-message"),
  options: document.getElementById("yss-overlay-options"),
  overlayToggle: document.getElementById("yss-overlay-toggle"),
  persistentToggle: document.getElementById("yss-persistent-toggle"),
  original: document.getElementById("yss-original"),
  playback: document.getElementById("yss-playback"),
  progress: document.getElementById("yss-progress"),
  resetLabel: document.getElementById("yss-reset-label"),
  resetPosition: document.getElementById("yss-reset-position"),
  saved: document.getElementById("yss-saved"),
  savedLabel: document.getElementById("yss-saved-label"),
  savedPercent: document.getElementById("yss-saved-percent"),
  status: document.getElementById("yss-status"),
  timeLeft: document.getElementById("yss-time-left"),
  stats: document.getElementById("yss-popup-stats")
};

function showNoVideo(message = "No video detected.") {
  if (elements.message.textContent !== message) {
    elements.message.textContent = message;
  }
  elements.message.hidden = false;
  elements.stats.hidden = true;
  elements.status.hidden = true;
}

function showStats(stats) {
  if (!stats || !stats.detected) {
    showNoVideo(stats?.message);
    return;
  }

  elements.message.hidden = true;
  elements.stats.hidden = false;
  elements.status.hidden = false;
  if (elements.playback.textContent !== stats.playbackState) {
    elements.playback.textContent = stats.playbackState;
    elements.status.classList.toggle("inactive", stats.playbackState !== "Playing");
  }
  elements.progress.value = stats.progress;
  elements.stats.classList.toggle("added", stats.savedTime < 0);

  elements.original.textContent = stats.formatted.original;
  elements.timeLeft.textContent = stats.formatted.timeLeft;
  elements.timeLeft.parentElement.classList.toggle("long", stats.formatted.timeLeft.length > 5);
  elements.actualWatch.textContent = stats.formatted.actualWatch;
  elements.saved.textContent = stats.formatted.saved;
  elements.savedLabel.textContent = `Time ${stats.formatted.savingsLabel}`;
  elements.savedPercent.textContent = `${stats.formatted.savedPercent} ${stats.formatted.savingsLabel}`;
}

function loadOverlaySettings() {
  chrome.storage.local.get({
    [STORAGE_KEY_OVERLAY_ENABLED]: true,
    [STORAGE_KEY_OVERLAY_ALL]: false,
    [STORAGE_KEY_OVERLAY_PERSISTENT]: false
  }, (result) => {
    elements.overlayToggle.checked = result[STORAGE_KEY_OVERLAY_ENABLED] !== false;
    elements.options.disabled = !elements.overlayToggle.checked;
    elements.idleAll.checked = result[STORAGE_KEY_OVERLAY_ALL] === true;
    elements.idleTime.checked = !elements.idleAll.checked;
    elements.persistentToggle.checked = result[STORAGE_KEY_OVERLAY_PERSISTENT] === true;
  });
}

function saveOverlaySetting(enabled) {
  elements.options.disabled = !enabled;
  chrome.storage.local.set({ [STORAGE_KEY_OVERLAY_ENABLED]: enabled });
}

function saveIdleView() {
  chrome.storage.local.set({ [STORAGE_KEY_OVERLAY_ALL]: elements.idleAll.checked });
}

function savePersistentSetting(persistent) {
  chrome.storage.local.set({ [STORAGE_KEY_OVERLAY_PERSISTENT]: persistent });
}

let resetTimer;
async function resetOverlayPosition() {
  await chrome.storage.local.remove([STORAGE_KEY_OVERLAY_POSITION, STORAGE_KEY_SHORTS_POSITION]);
  window.clearTimeout(resetTimer);
  elements.resetLabel.textContent = "Position reset";
  resetTimer = window.setTimeout(() => {
    elements.resetLabel.textContent = "Reset position";
  }, 1000);
}

function requestStatsFromActiveTab() {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    const activeTab = tabs && tabs[0];

    if (!activeTab || typeof activeTab.id !== "number") {
      showNoVideo();
      return;
    }

    chrome.runtime.sendMessage({ type: MESSAGE_GET_STATS, tabId: activeTab.id }, (response) => {
      if (chrome.runtime.lastError || !response || !response.stats) {
        showNoVideo();
        return;
      }

      showStats(response.stats);
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  loadOverlaySettings();
  elements.overlayToggle.addEventListener("change", () => {
    saveOverlaySetting(elements.overlayToggle.checked);
  });
  elements.persistentToggle.addEventListener("change", () => {
    savePersistentSetting(elements.persistentToggle.checked);
  });
  elements.idleTime.addEventListener("change", saveIdleView);
  elements.idleAll.addEventListener("change", saveIdleView);
  elements.resetPosition.addEventListener("click", resetOverlayPosition);

  requestStatsFromActiveTab();
  window.setInterval(requestStatsFromActiveTab, 1000);
});
