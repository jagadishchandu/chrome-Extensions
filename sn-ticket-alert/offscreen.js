let audioContext = null;

chrome.runtime.onMessage.addListener((message) => {
  if (!message || message.target !== "offscreen") return;
  if (message.type === "PLAY_BEEP") {
    playBeep().catch((error) => console.error("Beep failed:", error));
  }
});

async function playBeep() {
  if (!audioContext) {
    audioContext = new (self.AudioContext || self.webkitAudioContext)();
  }

  if (audioContext.state === "suspended") {
    await audioContext.resume();
  }

  const now = audioContext.currentTime;

  createTone(880, now, 0.15, 0.18);
  createTone(660, now + 0.22, 0.15, 0.18);
}

function createTone(frequency, startTime, duration, volume) {
  const oscillator = audioContext.createOscillator();
  const gainNode = audioContext.createGain();

  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(frequency, startTime);

  gainNode.gain.setValueAtTime(0.0001, startTime);
  gainNode.gain.exponentialRampToValueAtTime(volume, startTime + 0.01);
  gainNode.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  oscillator.connect(gainNode);
  gainNode.connect(audioContext.destination);

  oscillator.start(startTime);
  oscillator.stop(startTime + duration);
}
