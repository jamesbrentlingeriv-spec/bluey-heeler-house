import React, { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { speak } from '../utils/fishSpeech';
import {
  createRecognition,
  isSpeechSupported,
  type SpeechRecognitionLike,
} from '../utils/speechRecognition';

interface ChatMessage {
  role: 'user' | 'bluey';
  text: string;
  pending?: boolean;
}

const SPEECH_SUPPORTED = isSpeechSupported();

/**
 * A small floating "Talk to Bluey" chat panel.
 *   - Type in the box (or use the hold-to-talk 🎤 button) to send a message.
 *   - Bluey replies in text (from `/api/chat`) and speaks aloud (`/api/tts`).
 */
export const BlueyChat: React.FC = () => {
  const mode = useGameStore((s) => s.mode);
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [draft, setDraft] = useState('');

  const listRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<ChatMessage[]>([]);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptRef = useRef('');
  const shouldSendRef = useRef(false);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, open, busy]);

  // Silence other game audio (background music / voice-over clips) while chatting.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const visible = mode === 'PLAYING' || mode === 'ARRIVAL_CUTSCENE';
    window.dispatchEvent(new Event(open && visible ? 'chat:open' : 'chat:close'));
  }, [open, mode]);

  if (mode !== 'PLAYING' && mode !== 'ARRIVAL_CUTSCENE') {
    return null;
  }

  const sendText = async (rawText: string) => {
    const text = rawText.trim();
    if (!text || busy) return;
    setBusy(true);

    const userMsg: ChatMessage = { role: 'user', text };
    historyRef.current = [...historyRef.current, userMsg];
    setMessages((prev) => [
      ...prev,
      userMsg,
      { role: 'bluey', text: '…', pending: true },
    ]);

    let reply = '';
    try {
      const state = useGameStore.getState();
      const playerName =
        state.characters.find((c) => c.id === state.selectedCharacterId)?.name ?? '';

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: historyRef.current.map((m) => ({
            role: m.role === 'bluey' ? 'assistant' : 'user',
            content: m.text,
          })),
          playerName,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { reply?: string };
      reply = String(data.reply ?? '').trim() || "Wackadoo! Let's play!";
    } catch {
      reply = "Oops, I got a bit mixed up! Let's try again.";
    }

    const blueyMsg: ChatMessage = { role: 'bluey', text: reply };
    historyRef.current = [...historyRef.current, blueyMsg];
    setMessages((prev) => {
      const copy = [...prev];
      copy[copy.length - 1] = blueyMsg;
      return copy;
    });
    speak(reply, { immediate: true });
    setBusy(false);
  };

  const send = () => {
    if (busy) return;
    const text = input;
    setInput('');
    void sendText(text);
  };

  const finalizeSpeech = () => {
    shouldSendRef.current = false;
    setListening(false);
    const text = transcriptRef.current.trim();
    setDraft('');
    if (text) void sendText(text);
  };

  const startListening = () => {
    if (busy) return;
    const recognition = createRecognition(
      (typeof navigator !== 'undefined' ? navigator.language : '') || 'en-US'
    );
    if (!recognition) return;

    transcriptRef.current = '';
    shouldSendRef.current = false;
    setDraft('');
    setListening(true);

    recognition.onresult = (event) => {
      let text = '';
      for (let i = 0; i < event.results.length; i += 1) {
        text += event.results[i][0]?.transcript ?? '';
      }
      transcriptRef.current = text.trim();
      setDraft(text.trim());
    };

    recognition.onerror = () => {
      // `onend` fires after errors too; it handles cleanup/sending.
    };

    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
      if (shouldSendRef.current) {
        finalizeSpeech();
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setListening(false);
      recognitionRef.current = null;
    }
  };

  const stopListening = () => {
    shouldSendRef.current = true;
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      try {
        recognition.stop();
      } catch {
        // Ignore — `onend` will finalize.
      }
      return;
    }

    finalizeSpeech();
  };

  return (
    <div className={`bluey-chat${open ? ' bluey-chat--open' : ''}`}>
      <button
        type="button"
        className="bluey-chat__fab"
        onClick={() => setOpen((o) => !o)}
        title="Talk to Bluey"
        aria-label="Talk to Bluey"
      >
        💬
      </button>

      {open && (
        <div className="bluey-chat__panel" role="dialog" aria-label="Chat with Bluey">
          <div className="bluey-chat__header">
            <span>💬 Talk to Bluey</span>
            <button
              type="button"
              className="bluey-chat__close"
              onClick={() => setOpen(false)}
              aria-label="Close chat"
            >
              ✕
            </button>
          </div>

          <div className="bluey-chat__messages" ref={listRef}>
            {messages.length === 0 && (
              <div className="bluey-chat__empty">Say hi to Bluey! 👋</div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`bluey-chat__msg bluey-chat__msg--${m.role}`}>
                <span className="bluey-chat__bubble">
                  {m.pending ? 'Bluey is thinking…' : m.text}
                </span>
              </div>
            ))}
          </div>

          <form
            className="bluey-chat__input-row"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={listening ? draft || 'Listening…' : 'Say something…'}
              disabled={busy}
              aria-label="Message Bluey"
            />
            {SPEECH_SUPPORTED && (
              <button
                type="button"
                className={`bluey-chat__mic${listening ? ' bluey-chat__mic--active' : ''}`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  startListening();
                }}
                onPointerUp={() => stopListening()}
                onPointerCancel={() => stopListening()}
                disabled={busy}
                aria-label="Hold to talk"
                title="Hold to talk"
              >
                🎤
              </button>
            )}
            <button type="submit" disabled={busy || listening || !input.trim()}>
              Send
            </button>
          </form>
        </div>
      )}
    </div>
  );
};