import { handleTTSRequest } from '../lib/fish.js';

/**
 * Vercel serverless function: POST /api/tts  { "text": "..." }
 * Returns synthesized speech (Bluey's voice, free model) as audio/mpeg bytes.
 */
export default async function handler(
  req: { body?: unknown },
  res: {
    statusCode: number;
    setHeader: (k: string, v: string) => void;
    end: (chunk: Buffer | string) => void;
  }
): Promise<void> {
  return handleTTSRequest(req, res);
}