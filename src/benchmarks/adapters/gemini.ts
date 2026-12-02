/**
 * @module benchmarks/adapters/gemini
 * Google Gemini Generative Language API adapter. Uses GOOGLE_API_KEY or
 * GEMINI_API_KEY.
 */

import type { ModelAdapter } from '../types.js';
import { DEFAULT_MAX_OUTPUT_TOKENS, postJson } from './base.js';

interface GeminiResponse {
  modelVersion?: string;
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

function requireGeminiKey(): string {
  const key = process.env.GOOGLE_API_KEY ?? process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error(
      'Missing GOOGLE_API_KEY or GEMINI_API_KEY environment variable.',
    );
  }
  return key;
}

export const geminiAdapter: ModelAdapter = {
  provider: 'gemini',
  async complete({ model, system, user, maxOutputTokens, temperature }) {
    const apiKey = requireGeminiKey();
    // The key goes in the x-goog-api-key header, never in the URL: URLs
    // end up in error messages, proxies and logs.
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: {
        ...(temperature !== undefined ? { temperature } : {}),
        // Note: on thinking models this budget also covers reasoning tokens.
        maxOutputTokens: maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      },
    };
    const data = await postJson<GeminiResponse>(url, { 'x-goog-api-key': apiKey }, body);
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('');
    return {
      text,
      inputTokens: data.usageMetadata?.promptTokenCount,
      outputTokens: data.usageMetadata?.candidatesTokenCount,
      resolvedModel: data.modelVersion,
      finishReason: data.candidates?.[0]?.finishReason,
    };
  },
};
