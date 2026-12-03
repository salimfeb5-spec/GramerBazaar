const soundUrl = "/sounds/notification.wav";
const unlockEvents = ["pointerdown", "touchend", "click", "keydown"] as const;

let audio: HTMLAudioElement | null = null;
let unlocked = false;
let listening = false;
let lastPlayedAt = 0;

function getAudio() {
  if (typeof window === "undefined") return null;
  if (!audio) {
    audio = new Audio(soundUrl);
    audio.preload = "auto";
  }
  return audio;
}

function removeUnlockListeners() {
  unlockEvents.forEach((name) => window.removeEventListener(name, unlock, true));
  listening = false;
}

// Browsers block audio until a user gesture; a silent play/pause on the first gesture unlocks it for later alerts.
function unlock() {
  const element = getAudio();
  if (!element || unlocked) return;
  element.muted = true;
  element.play().then(() => {
    element.pause();
    element.currentTime = 0;
    element.muted = false;
    unlocked = true;
    removeUnlockListeners();
  }).catch(() => {
    element.muted = false;
  });
}

export function prepareNotificationSound() {
  const element = getAudio();
  if (!element || unlocked || listening) return;
  listening = true;
  element.load();
  unlockEvents.forEach((name) => window.addEventListener(name, unlock, true));
}

export function playNotificationSound() {
  const element = getAudio();
  if (!element) return;
  const now = Date.now();
  if (now - lastPlayedAt < 1500) return;
  lastPlayedAt = now;
  element.currentTime = 0;
  element.play().catch(() => {
    prepareNotificationSound();
  });
}
