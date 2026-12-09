/**
 * Client-side Fish Audio speech playback.
 *
 * Audio is generated server-side through `/api/tts` (see api/) so the Fish
 * Audio API key never ships to the browser. This module only plays the result.
 *
 * Speech is serialized: lines play one at a time, and while a line is playing,
 * newer lines coalesce down to the single most-recent one. This prevents in-game
 * dialogue (cutscenes, NPC greetings) from stomping all over itself.
 */

let muted = false;

const urlCache = new Map<string, string>();
const MAX_CACHE = 48;

let currentAudio: HTMLAudioElement | null = null;
let currentCancel: (() => void) | null = null;
let pendingText: string | null = null;
let draining = false;

export function setVoiceMuted(isMuted: boolean): void {
  muted = isMuted;
  if (isMuted) {
    pendingText = null;
    stopVoice();
  }
}

function dispatchVoiceEvent(type: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(type));
  }
}

/** Cancel whatever is playing (if any) and resolve its waiter. */
function stopVoice(): void {
  if (currentAudio) {
    const audio = currentAudio;
    currentAudio = null;
    try {
      audio.pause();
    } catch {
      /* ignore */
    }
    try {
      audio.src = '';
    } catch {
      /* ignore */
    }
  }
  if (currentCancel) {
    const cancel = currentCancel;
    currentCancel = null;
    cancel();
  }
}

async function fetchSpeech(text: string): Promise<string | null> {
  const cached = urlCache.get(text);
  if (cached) return cached;

  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  if (!res.ok) {
    console.warn('[fish-voice] TTS request failed with status', res.status);
    return null;
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);

  if (urlCache.size >= MAX_CACHE) {
    const first = urlCache.keys().next().value;
    if (first !== undefined) {
      URL.revokeObjectURL(urlCache.get(first)!);
      urlCache.delete(first);
    }
  }
  urlCache.set(text, url);
  return url;
}

/** Play `url` to completion; resolves on end/error or when cancelled. */
function playUrl(url: string): Promise<void> {
  stopVoice();

  return new Promise<void>((resolve) => {
    const audio = new Audio(url);
    audio.volume = 1;
    currentAudio = audio;
    dispatchVoiceEvent('tts:play');

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (currentAudio === audio) {
        currentAudio = null;
        dispatchVoiceEvent('tts:end');
      }
      if (currentCancel === finish) {
        currentCancel = null;
      }
      resolve();
    };
    currentCancel = finish;

    audio.addEventListener('ended', finish, { once: true });
    audio.addEventListener('error', finish, { once: true });
    audio.play().catch((err) => {
      console.warn('[fish-voice] play() rejected:', err);
      finish();
    });
  });
}

async function drainQueue(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    while (pendingText) {
      const text = pendingText;
      pendingText = null;
      const url = await fetchSpeech(text);
      if (!url) continue;
      await playUrl(url);
    }
  } finally {
    draining = false;
  }
}

/**
 * Speak `text` aloud in Bluey's voice (free Fish model). Fails silently.
 * Pass `{ immediate: true }` (used by the chat reply) to interrupt any line
 * currently playing and jump the queue.
 */
export function speak(text: string, opts?: { immediate?: boolean }): void {
  if (muted) return;
  const trimmed = text.trim();
  if (!trimmed) return;

  console.info('[fish-voice] Speaking:', trimmed.slice(0, 80));

  pendingText = trimmed;
  if (opts?.immediate) {
    stopVoice();
  }
  void drainQueue();
}