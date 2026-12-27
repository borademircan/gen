"use client";

// Browser notifications and the notification sound, for every new notification (alerts.tsx decides
// when). Notifications go through Gen's service worker (public/sw.js): phones only allow them that
// way (Android's Chrome refuses `new Notification`; an iPhone only shows them for Gen added to the
// home screen), and a click then opens the page the notification is about, even with Gen's tab closed.

const SOUND_OFF_KEY = "gen-sound-off";
export const SOUND_CHANGED = "gen:sound-changed";

let registration: Promise<ServiceWorkerRegistration | null> | null = null;

/** Registers the service worker once; null where the browser has none (or the page isn't https). */
export function serviceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (registration) return registration;
  registration =
    typeof navigator !== "undefined" && "serviceWorker" in navigator && window.isSecureContext
      ? navigator.serviceWorker
          .register("/sw.js")
          .then(() => navigator.serviceWorker.ready)
          .catch(() => null)
      : Promise.resolve(null);
  return registration;
}

/** Shows a browser notification; a click opens `url` in Gen. False when the browser didn't show it. */
export async function showBrowserNotification(title: string, opts: { body?: string; tag?: string; url?: string | null }): Promise<boolean> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return false;
  const options: NotificationOptions = { body: opts.body, tag: opts.tag, icon: "/icon-192.png", badge: "/icon-192.png", data: { url: opts.url ?? "/" } };
  try {
    const reg = await serviceWorker();
    if (reg) {
      await reg.showNotification(title, options);
      return true;
    }
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      if (opts.url) window.location.assign(opts.url);
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

/** Why browser notifications can't work here, or null when they can (once allowed). */
export function notificationBlocker(): string | null {
  if (typeof window === "undefined") return null;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const installed = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  if (ios && !installed) return "On iPhone and iPad, Safari only shows notifications for sites added to the home screen: tap Share, then Add to Home Screen, open Gen from there and turn this on.";
  if (typeof Notification === "undefined") return "This browser doesn't support notifications.";
  if (!window.isSecureContext) return "Notifications need Gen on an https address.";
  return null;
}

// ---------- Sound ----------

export const soundOn = () => {
  try {
    return window.localStorage.getItem(SOUND_OFF_KEY) !== "1";
  } catch {
    return true;
  }
};

export function setSound(on: boolean) {
  try {
    if (on) window.localStorage.removeItem(SOUND_OFF_KEY);
    else window.localStorage.setItem(SOUND_OFF_KEY, "1");
  } catch {
    // Private mode: it stays on for this visit.
  }
  window.dispatchEvent(new Event(SOUND_CHANGED));
  if (on) void playChime();
}

let audio: AudioContext | null = null;

/** Browsers only let a page make sound after a click or key press: this readies it on the first one. */
export function unlockSound() {
  const ready = () => {
    try {
      audio ??= new AudioContext();
      void audio.resume();
    } catch {
      // No Web Audio: the notification stays silent.
    }
  };
  window.addEventListener("pointerdown", ready, { once: true, capture: true });
  window.addEventListener("keydown", ready, { once: true, capture: true });
}

/** A soft two-note chime, made on the spot (no sound file to load). */
export async function playChime() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") await audio.resume();
    if (audio.state !== "running") return;
    const now = audio.currentTime;
    const master = audio.createGain();
    master.gain.value = 0.18;
    master.connect(audio.destination);
    for (const [i, freq] of [880, 1318.5].entries()) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = now + i * 0.12;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(1, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.55);
      osc.connect(gain).connect(master);
      osc.start(start);
      osc.stop(start + 0.6);
    }
  } catch {
    // No Web Audio, or the browser still blocks it: stay silent.
  }
}
