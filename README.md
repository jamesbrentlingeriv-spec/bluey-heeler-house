# Bluey's House & Keepy Uppy 3D

## Local development

Use Node.js 22.x.

```sh
npm ci
npm run dev
```

## Production build

```sh
npm run build
npm run preview
```

The Vite PWA plugin generates and registers the service worker during production
builds. It caches the application shell and audio files for offline use. The 3D
models are intentionally not precached because they total over 150 MB; the
interactive world requires a network connection to load those assets.

The supplied logo is used on the main menu and as the favicon/PWA icon. Resized
192x192 and 512x512 copies live in `public/icons/` and are declared in the
manifest. A separate maskable 512x512 icon can be added later if desired.

## Voice & Talk to Bluey (Fish Audio)

A "Talk to Bluey" chat panel lets you type (or hold-to-talk) to Bluey and hear
her reply spoken aloud in a cloned Bluey voice — generated with Fish Audio
([fish.audio](https://fish.audio)) using the **free** `s3-pro-free` model.

### How it works

- `POST /api/tts` → Fish `/v1/tts` (header `model: s3-pro-free`, body
  `reference_id: <voice id>`) and streams the MP3 back.
- `POST /api/chat` → returns Bluey's text reply (a real LLM if configured,
  otherwise a built-in, keyless Bluey persona). The reply is then spoken via
  `/api/tts`.

These live server-side only (`api/`), so the API key is never exposed to the
browser:

| Environment | `/api` provider |
| --- | --- |
| Local dev (`npm run dev`) | Vite dev-server middleware in `vite.config.ts` |
| Production (Vercel) | `api/` serverless functions (auto-detected) |

### Configuration

Copy `.env.example` to `.env` and fill in:

```sh
FISH_API_KEY=your_fish_audio_api_key_here
FISH_VOICE_ID=51987d6290b54b299b3feba6a92c664d   # the Bluey voice
FISH_TTS_MODEL=s3-pro-free                        # free model (slower)
FISH_TTS_LATENCY=balanced                         # "low" = fastest (paid s3-pro only)
```

> To make Bluey's voice respond faster, set `FISH_TTS_MODEL=s3-pro` (paid) and
> `FISH_TTS_LATENCY=low`. Replies are also kept to one very short sentence to
> minimize generation time.

Give the chat box its "brain" with any OpenAI-compatible `/v1/chat/completions`
API. Configured below for **OpenRouter** with a cheap paid model
(`gpt-4o-mini` — fractions of a cent per chat). If that fails (e.g. no balance),
the server falls back to free OpenRouter models and then a built-in persona:

```sh
FISH_LLM_API_URL=https://openrouter.ai/api
FISH_LLM_API_KEY=sk-or-v1-...
FISH_LLM_MODEL=openai/gpt-4o-mini   # cheap paid model
```

### In-game controls

- **💬** button (bottom-right during gameplay) opens the chat panel.
- **🎤 Hold to talk** inside the chat panel — hold the mic and speak, then release
  to send the transcript to Bluey. Uses the browser's Web Speech API (free, no
  key), so it needs a secure context (localhost or HTTPS) and a supporting
  browser such as Chrome, Edge, or Safari.
- **🎙️ Voice On/Off** button (top-right HUD) toggles Bluey's spoken replies.

On Vercel, set the same `FISH_*` values as project Environment Variables.

## Git and large assets

The original Blender source models in `raw models/` use Git LFS through
`.gitattributes`. Optimized runtime models in `public/models/` are stored as
regular Git files so Vercel receives the actual GLB data instead of LFS pointer
files. Install Git LFS to clone or update the source models:

```sh
git lfs install
```

Generated build output, installed dependencies, local environment files, and
Vercel metadata are excluded by `.gitignore`.

## Vercel deployment

Import the Git repository into Vercel. The included `vercel.json` configures
`npm ci`, `npm run build`, and `dist` as the output directory.
