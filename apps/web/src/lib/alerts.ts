'use client';

/**
 * Audio chimes, Web Speech API announcement queue (with deduplication),
 * and standards-based Web Push registration for Kitchen & Waiter PWAs.
 */

export type ChimeKind = 'NEW_ORDER' | 'READY' | 'CALL_WAITER' | 'BILL_REQUEST' | 'CANCELLED';

class AlertSoundEngine {
  private ctx: AudioContext | null = null;
  private unlocked = false;
  private queue: Array<{ id: string; text: string; rate: number; volume: number; voiceName?: string }> = [];
  private speaking = false;
  private spokenIds = new Set<string>();
  private maxSpokenHistory = 200;

  unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    }
    this.unlocked = true;
  }

  isUnlocked(): boolean {
    return this.unlocked;
  }

  playChime(kind: ChimeKind, volume = 0.7): void {
    if (typeof window === 'undefined') return;
    try {
      this.unlock();
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      const patterns: Record<ChimeKind, Array<{ freq: number; start: number; dur: number; type?: OscillatorType }>> = {
        NEW_ORDER: [
          { freq: 587.33, start: 0, dur: 0.14, type: 'sine' },
          { freq: 880, start: 0.15, dur: 0.24, type: 'sine' },
        ],
        READY: [
          { freq: 523.25, start: 0, dur: 0.12, type: 'triangle' },
          { freq: 659.25, start: 0.13, dur: 0.12, type: 'triangle' },
          { freq: 783.99, start: 0.26, dur: 0.22, type: 'triangle' },
        ],
        CALL_WAITER: [
          { freq: 740, start: 0, dur: 0.16, type: 'sine' },
          { freq: 987.77, start: 0.18, dur: 0.16, type: 'sine' },
          { freq: 740, start: 0.38, dur: 0.16, type: 'sine' },
          { freq: 987.77, start: 0.56, dur: 0.26, type: 'sine' },
        ],
        BILL_REQUEST: [{ freq: 659.25, start: 0, dur: 0.22, type: 'sine' }],
        CANCELLED: [
          { freq: 440, start: 0, dur: 0.18, type: 'sawtooth' },
          { freq: 329.63, start: 0.2, dur: 0.25, type: 'sawtooth' },
        ],
      };

      const notes = patterns[kind] ?? patterns.NEW_ORDER;
      const safeVol = Math.max(0.05, Math.min(1, volume));
      for (const n of notes) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = n.type ?? 'sine';
        osc.frequency.setValueAtTime(n.freq, now + n.start);
        gain.gain.setValueAtTime(0.001, now + n.start);
        gain.gain.exponentialRampToValueAtTime(safeVol * 0.28, now + n.start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + n.start + n.dur);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + n.start);
        osc.stop(now + n.start + n.dur + 0.02);
      }
    } catch {
      // Audio playback blocked or unavailable; visual alerts still work
    }
  }

  hasSpoken(id: string): boolean {
    return this.spokenIds.has(id);
  }

  markSeen(id: string): void {
    this.spokenIds.add(id);
    if (this.spokenIds.size > this.maxSpokenHistory) {
      const first = this.spokenIds.values().next().value;
      if (first) this.spokenIds.delete(first);
    }
  }

  enqueueSpeech(
    id: string,
    text: string,
    opts?: { rate?: number; volume?: number; voiceName?: string; bypassDedupe?: boolean },
  ): boolean {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return false;
    if (!opts?.bypassDedupe && this.spokenIds.has(id)) return false;
    if (!opts?.bypassDedupe) this.markSeen(id);

    this.queue.push({
      id,
      text,
      rate: opts?.rate ?? 0.96,
      volume: Math.max(0.1, Math.min(1, opts?.volume ?? 1)),
      voiceName: opts?.voiceName,
    });
    this.drainQueue();
    return true;
  }

  private drainQueue(): void {
    if (this.speaking || this.queue.length === 0) return;
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      this.queue = [];
      return;
    }

    const next = this.queue.shift()!;
    this.speaking = true;

    try {
      const utter = new SpeechSynthesisUtterance(next.text);
      utter.rate = next.rate;
      utter.volume = next.volume;
      utter.lang = 'en-IN';

      const voices = window.speechSynthesis.getVoices();
      if (next.voiceName) {
        const picked = voices.find((v) => v.name === next.voiceName);
        if (picked) utter.voice = picked;
      } else {
        const indian = voices.find((v) => v.lang.toLowerCase().includes('en-in'));
        if (indian) utter.voice = indian;
      }

      const finish = () => {
        this.speaking = false;
        window.setTimeout(() => this.drainQueue(), 220);
      };

      utter.onend = finish;
      utter.onerror = finish;
      window.speechSynthesis.speak(utter);
    } catch {
      this.speaking = false;
    }
  }

  getAvailableVoices(): SpeechSynthesisVoice[] {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
    return window.speechSynthesis.getVoices();
  }

  isSpeechSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  isNotificationSupported(): boolean {
    return typeof window !== 'undefined' && 'Notification' in window;
  }

  getNotificationPermission(): NotificationPermission | 'unsupported' {
    if (!this.isNotificationSupported()) return 'unsupported';
    return Notification.permission;
  }

  showDeviceNotification(title: string, body: string, tag: string): void {
    if (!this.isNotificationSupported() || Notification.permission !== 'granted') return;
    try {
      new Notification(title, {
        body,
        tag,
        icon: tag.startsWith('kds') ? '/icons/kitchen-192.png' : '/icons/waiter-192.png',
      });
    } catch {
      // Some mobile browsers require ServiceWorkerRegistration.showNotification
      if ('serviceWorker' in navigator) {
        void navigator.serviceWorker.ready
          .then((reg) =>
            reg.showNotification(title, {
              body,
              tag,
              icon: tag.startsWith('kds') ? '/icons/kitchen-192.png' : '/icons/waiter-192.png',
            }),
          )
          .catch(() => {});
      }
    }
  }
}

export const alertEngine = new AlertSoundEngine();

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function subscribeToWebPush(
  appScope: 'kitchen' | 'waiter' | 'admin',
  swScope: string,
  vapidPublicKey: string,
  prefs: { soundEnabled: boolean; voiceEnabled: boolean },
): Promise<boolean> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return false;
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration(swScope);
    if (!reg) return false;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) as BufferSource,
      });
    }
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return false;

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        appScope,
        subscription: {
          endpoint: json.endpoint,
          keys: {
            p256dh: json.keys.p256dh,
            auth: json.keys.auth,
          },
        },
        soundEnabled: prefs.soundEnabled,
        voiceEnabled: prefs.voiceEnabled,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
