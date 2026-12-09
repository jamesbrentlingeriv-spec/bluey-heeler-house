/**
 * Shared, server-side Fish Audio integration.
 *
 * This module is used by BOTH:
 *   - Vercel serverless functions (`api/tts.ts`, `api/chat.ts`)
 *   - the Vite dev-server middleware (see `vite.config.ts`)
 *
 * The Fish Audio API key lives only in `process.env` and never reaches the
 * browser. Node 18+ global `fetch` is used to talk to Fish Audio.
 */

export type ProcessEnvLike = Record<string, string | undefined>;

export interface FishEnv {
  FISH_API_KEY: string;
  FISH_VOICE_ID: string;
  FISH_TTS_MODEL: string;
  FISH_TTS_LATENCY: string;
  FISH_LLM_API_URL: string;
  FISH_LLM_API_KEY: string;
  FISH_LLM_MODEL: string;
}

export const FISH_TTS_ENDPOINT = 'https://api.fish.audio/v1/tts';
export const FREE_TTS_MODEL = 's3-pro-free';

export function getEnv(
  source: ProcessEnvLike = (process.env ?? {}) as ProcessEnvLike
): FishEnv {
  return {
    FISH_API_KEY: source.FISH_API_KEY ?? '',
    FISH_VOICE_ID: source.FISH_VOICE_ID ?? '',
    FISH_TTS_MODEL: source.FISH_TTS_MODEL ?? FREE_TTS_MODEL,
    FISH_TTS_LATENCY: source.FISH_TTS_LATENCY ?? 'balanced',
    FISH_LLM_API_URL: source.FISH_LLM_API_URL ?? '',
    FISH_LLM_API_KEY: source.FISH_LLM_API_KEY ?? '',
    FISH_LLM_MODEL: source.FISH_LLM_MODEL ?? '',
  };
}

/**
 * Read a JSON request body across runtimes:
 *   - Vercel Node functions (which auto-populate `req.body` for JSON requests)
 *   - raw Node `IncomingMessage` streams (used by the Vite dev middleware)
 * Never throws: returns `{}` if the body is missing or malformed.
 */
export async function readJsonBody(req: {
  body?: unknown;
}): Promise<Record<string, unknown>> {
  const body = (req as { body?: unknown }).body;
  if (body !== undefined) {
    if (typeof body === 'string') {
      try {
        return JSON.parse(body) as Record<string, unknown>;
      } catch {
        return {};
      }
    }
    if (typeof body === 'object' && !Buffer.isBuffer(body as Buffer)) {
      return body as Record<string, unknown>;
    }
  }

  // Fallback: read the raw request stream via data/end events.
  const raw = await new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = req as unknown as {
      on: (event: string, cb: (arg: unknown) => void) => unknown;
    };
    stream.on('data', (chunk) => {
      const value = chunk as Buffer | string;
      chunks.push(typeof value === 'string' ? Buffer.from(value) : value);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.on('error', reject);
  });

  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function writeJson(
  res: {
    statusCode: number;
    setHeader: (k: string, v: string) => void;
    end: (b: string) => void;
  },
  status: number,
  payload: unknown
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

/** Call Fish Audio `/v1/tts` and return the generated audio bytes. */
export async function synthesizeSpeech(
  text: string,
  env: FishEnv
): Promise<{ audio: ArrayBuffer; contentType: string }> {
  const key = env.FISH_API_KEY.trim();
  if (!key) throw new Error('FISH_API_KEY is not configured');

  const model = env.FISH_TTS_MODEL.trim() || FREE_TTS_MODEL;
  const upstream = await fetch(FISH_TTS_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      model,
    },
    body: JSON.stringify({
      text,
      reference_id: env.FISH_VOICE_ID.trim(),
      format: 'mp3',
      latency: env.FISH_TTS_LATENCY.trim() || 'balanced',
    }),
  });

  if (!upstream.ok) {
    const detail = await upstream.text().catch(() => '');
    throw new Error(`Fish TTS failed (${upstream.status}): ${detail.slice(0, 300)}`);
  }

  const contentType = upstream.headers.get('content-type') ?? 'audio/mpeg';
  const audio = await upstream.arrayBuffer();
  return { audio, contentType };
}

type ReqLike = { body?: unknown };
type ResLike = {
  statusCode: number;
  setHeader: (k: string, v: string) => void;
  end: (chunk: Buffer | string) => void;
};

/** Serverless handler for `POST /api/tts` with `{ "text": "..." }`. */
export async function handleTTSRequest(
  req: ReqLike,
  res: ResLike,
  env: FishEnv = getEnv()
): Promise<void> {
  try {
    const body = await readJsonBody(req);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) {
      writeJson(res, 400, { error: 'Missing "text" field' });
      return;
    }

    const { audio, contentType } = await synthesizeSpeech(text, env);
    res.statusCode = 200;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Length', String(audio.byteLength));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(Buffer.from(audio));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = /not configured/i.test(message) ? 503 : 502;
    writeJson(res, status, { error: message });
  }
}

// --- "Brain" for the Talk-to-Bluey chat box --------------------------------

interface ChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

function buildSystemPrompt(playerName: string): string {
  const playerContext = playerName
    ? `You are chatting with a kid who is currently playing as ${playerName} in the game. Use their name when it feels natural.`
    : 'You are chatting with a kid playing inside your 3D house.';
  return [
    'You are Bluey, the 6-year-old Blue Heeler puppy from the animated show Bluey.',
    'You are cheerful, imaginative and playful, and you love playing Keepy Uppy with your family.',
    playerContext,
    'Reply in ONE very short sentence (about 5-12 words), cheerful and exactly the way Bluey would talk.',
    'Stay in character at all times.',
  ].join(' ');
}

const BLUEY_RULES: { match: RegExp; replies: string[] }[] = [
  {
    match: /\b(keepy|balloon|swat|up)\b/i,
    replies: [
      "Keepy Uppy! Don't let it touch the ground!",
      'I love Keepy Uppy! Boop it back up!',
      'Quick, get the balloon before it drops!',
    ],
  },
  {
    match: /\b(bingo|sister)\b/i,
    replies: [
      "Bingo's my little sister! She's the best.",
      'Bingo and me love playing together!',
    ],
  },
  {
    match: /\b(mum|mummy|mom|chilli)\b/i,
    replies: [
      "Mum's the best! She plays lots of games with us.",
      "Chilli — that's my mum! She's lovely.",
    ],
  },
  {
    match: /\b(dad|daddy|bandit)\b/i,
    replies: [
      "Dad's so funny! He's called Bandit.",
      'Dad always plays Keepy Uppy with us!',
    ],
  },
  {
    match: /\b(hi|hello|hey|g'day)\b/i,
    replies: ['Hiya! Wanna play Keepy Uppy?', "Hello! I'm Bluey! Let's play!"],
  },
  {
    match: /\b(dance|dancing)\b/i,
    replies: ['Dance mode! Boogie boogie!', 'I love dancing! Watch this move!'],
  },
];

const BLUEY_FALLBACKS = [
  "That sounds fun! Let's play!",
  'Wackadoo! I love playing with you!',
  "Ooh, good idea! Bingo would love that too.",
  "For real life? Let's do it!",
  "Hooray! This is the best day ever!",
];

function localBlueyReply(lastUserText: string, playerName: string): string {
  const name = playerName && playerName !== 'Bluey' ? playerName : '';
  if (name && /\b(hi|hello|hey|g'day)\b/i.test(lastUserText)) {
    return `Hi ${name}! Wanna play Keepy Uppy?`;
  }
  for (const rule of BLUEY_RULES) {
    if (rule.match.test(lastUserText)) {
      return rule.replies[Math.floor(Math.random() * rule.replies.length)];
    }
  }
  return BLUEY_FALLBACKS[Math.floor(Math.random() * BLUEY_FALLBACKS.length)];
}

const FREE_FALLBACK_MODELS = [
  'openrouter/free',
  'meta/muse-ember-1.1:free',
  'nvidia/nemotron-3.5-lightning:free',
];

async function chatCompletion(
  model: string,
  messages: ChatMessage[],
  key: string,
  endpoint: string,
  playerName: string
): Promise<string | null> {
  const upstream = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: buildSystemPrompt(playerName) }, ...messages],
      max_tokens: 60,
      temperature: 0.9,
    }),
  });

  if (!upstream.ok) {
    console.warn(`[chat] model "${model}" returned ${upstream.status}`);
    return null;
  }

  const data = (await upstream.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const content = data.choices?.[0]?.message?.content;
  return typeof content === 'string' && content.trim() ? content.trim() : null;
}

async function llmBlueyReply(
  messages: ChatMessage[],
  env: FishEnv,
  playerName: string
): Promise<string | null> {
  const baseUrl = env.FISH_LLM_API_URL.trim();
  const key = env.FISH_LLM_API_KEY.trim() || env.FISH_API_KEY.trim();
  if (!baseUrl || !key) return null;

  const endpoint = /chat\/completions/.test(baseUrl)
    ? baseUrl
    : `${baseUrl.replace(/\/$/, '')}/v1/chat/completions`;

  const primary = env.FISH_LLM_MODEL.trim();
  const candidates = primary ? [primary, ...FREE_FALLBACK_MODELS] : FREE_FALLBACK_MODELS;

  for (const model of candidates) {
    try {
      const reply = await chatCompletion(model, messages, key, endpoint, playerName);
      if (reply) return reply;
    } catch (err) {
      console.warn(`[chat] model "${model}" failed:`, err);
    }
  }

  return null;
}

/** Serverless handler for `POST /api/chat` with `{ "messages": [...] }`. */
export async function handleChatRequest(
  req: ReqLike,
  res: ResLike,
  env: FishEnv = getEnv()
): Promise<void> {
  try {
    const body = await readJsonBody(req);
    const rawMessages = Array.isArray(body?.messages)
      ? (body.messages as { role?: string; content?: string }[])
      : [];
    const messages: ChatMessage[] = rawMessages
      .filter(
        (m): m is { role: string; content: string } =>
          Boolean(m && typeof m.content === 'string')
      )
      .map((m) => ({
        role:
          m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user',
        content: m.content,
      }));

    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    const userText = lastUser?.content.trim() ?? '';
    const playerName =
      typeof body?.playerName === 'string' ? body.playerName.trim().slice(0, 40) : '';

    let reply = await llmBlueyReply(messages, env, playerName).catch(() => null);
    if (!reply || !reply.trim()) reply = localBlueyReply(userText, playerName);

    writeJson(res, 200, { reply });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    writeJson(res, 500, { error: message });
  }
}