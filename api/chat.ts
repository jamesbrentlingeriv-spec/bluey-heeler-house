import { handleChatRequest } from '../lib/fish.js';

/**
 * Vercel serverless function: POST /api/chat  { "messages": [{role, content}] }
 * Returns { "reply": "..." } from Bluey (LLM if configured, else built-in persona).
 */
export default async function handler(
  req: { body?: unknown },
  res: {
    statusCode: number;
    setHeader: (k: string, v: string) => void;
    end: (chunk: Buffer | string) => void;
  }
): Promise<void> {
  return handleChatRequest(req, res);
}