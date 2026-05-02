const DEFAULT_SETTINGS = {
  targetText: "Jane Doe",
  exactMatch: false,
  soundEnabled: true,
  recentAlerts: {}
};

chrome.runtime.onInstalled.addListener(async () => {
  const current = await chrome.storage.local.get([
    "targetText",
    "exactMatch",
    "soundEnabled",
    "recentAlerts"
  ]);

  const updates = {};

  if (typeof current.targetText !== "string") updates.targetText = DEFAULT_SETTINGS.targetText;
  if (typeof current.exactMatch !== "boolean") updates.exactMatch = DEFAULT_SETTINGS.exactMatch;
  if (typeof current.soundEnabled !== "boolean") updates.soundEnabled = DEFAULT_SETTINGS.soundEnabled;
  if (!current.recentAlerts || typeof current.recentAlerts !== "object") {
    updates.recentAlerts = DEFAULT_SETTINGS.recentAlerts;
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (!message || !message.type) {
      sendResponse({ ok: false, error: "Invalid message." });
      return;
    }

    if (message.type === "GET_SETTINGS") {
      const settings = await getSettings();
      sendResponse({ ok: true, settings });
      return;
    }

    if (message.type === "SAVE_SETTINGS") {
      await chrome.storage.local.set({
        targetText: (message.targetText || "").trim(),
        exactMatch: !!message.exactMatch,
        soundEnabled: !!message.soundEnabled
      });

      sendResponse({ ok: true });
      return;
    }

    if (message.type === "MATCH_FOUND") {
      const settings = await getSettings();
      const key = message.key || `fallback-${Date.now()}`;
      const isNew = await shouldAlert(key);

      if (!isNew) {
        sendResponse({ ok: true, skipped: true });
        return;
      }

      await createAlertNotification(
        "Matching ServiceNow ticket found",
        message.text || `Matched: ${settings.targetText}`
      );

      if (settings.soundEnabled) {
        await ensureOffscreenDocument();
        await chrome.runtime.sendMessage({
          target: "offscreen",
          type: "PLAY_BEEP"
        });
      }

      sendResponse({ ok: true, alerted: true });
      return;
    }

    if (message.type === "TEST_ALERT") {
      const settings = await getSettings();

      await createAlertNotification(
        "Test alert",
        `Test alert for: ${settings.targetText || "no target set"}`
      );

      if (settings.soundEnabled) {
        await ensureOffscreenDocument();
        await chrome.runtime.sendMessage({
          target: "offscreen",
          type: "PLAY_BEEP"
        });
      }

      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: "Unknown message type." });
  })().catch((error) => {
    console.error("Background error:", error);
    sendResponse({ ok: false, error: error.message });
  });

  return true;
});

async function getSettings() {
  const result = await chrome.storage.local.get([
    "targetText",
    "exactMatch",
    "soundEnabled"
  ]);

  return {
    targetText: result.targetText ?? DEFAULT_SETTINGS.targetText,
    exactMatch: result.exactMatch ?? DEFAULT_SETTINGS.exactMatch,
    soundEnabled: result.soundEnabled ?? DEFAULT_SETTINGS.soundEnabled
  };
}

async function shouldAlert(key) {
  const data = await chrome.storage.local.get("recentAlerts");
  const recentAlerts = data.recentAlerts || {};
  const now = Date.now();
  const ttlMs = 12 * 60 * 60 * 1000;

  for (const existingKey of Object.keys(recentAlerts)) {
    if (now - recentAlerts[existingKey] > ttlMs) {
      delete recentAlerts[existingKey];
    }
  }

  if (recentAlerts[key]) {
    await chrome.storage.local.set({ recentAlerts });
    return false;
  }

  recentAlerts[key] = now;
  await chrome.storage.local.set({ recentAlerts });
  return true;
}

async function createAlertNotification(title, message) {
  await chrome.notifications.create({
    type: "basic",
    iconUrl: "icon128.png",
    title,
    message: String(message).slice(0, 250),
    priority: 2
  });
}

async function ensureOffscreenDocument() {
  try {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["AUDIO_PLAYBACK"],
      justification: "Play an alert sound when a matching ServiceNow ticket appears."
    });
  } catch (error) {
    const text = String(error && error.message ? error.message : error);
    if (!text.includes("single offscreen document")) {
      throw error;
    }
  }
}
