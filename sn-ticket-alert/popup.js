document.addEventListener("DOMContentLoaded", async () => {
  const targetTextEl = document.getElementById("targetText");
  const exactMatchEl = document.getElementById("exactMatch");
  const soundEnabledEl = document.getElementById("soundEnabled");
  const saveBtn = document.getElementById("saveBtn");
  const testBtn = document.getElementById("testBtn");
  const statusEl = document.getElementById("status");

  const data = await chrome.storage.local.get([
    "targetText",
    "exactMatch",
    "soundEnabled"
  ]);

  targetTextEl.value = data.targetText || "";
  exactMatchEl.checked = !!data.exactMatch;
  soundEnabledEl.checked = data.soundEnabled !== false;

  saveBtn.addEventListener("click", async () => {
    const targetText = targetTextEl.value.trim();

    if (!targetText) {
      statusEl.textContent = "Enter a name or text first.";
      return;
    }

    const response = await chrome.runtime.sendMessage({
      type: "SAVE_SETTINGS",
      targetText,
      exactMatch: exactMatchEl.checked,
      soundEnabled: soundEnabledEl.checked
    });

    statusEl.textContent = response && response.ok ? "Saved." : "Save failed.";
  });

  testBtn.addEventListener("click", async () => {
    const response = await chrome.runtime.sendMessage({
      type: "TEST_ALERT"
    });

    statusEl.textContent = response && response.ok ? "Test alert sent." : "Test failed.";
  });
});
