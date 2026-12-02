/**
 * @module benchmarks/adapters/openai
 * OpenAI Chat Completions API adapter. Uses OPENAI_API_KEY.
 *
 * The Chat Completions endpoint is used (not the Responses API) for the
 * broadest model compatibility — GPT-4o, GPT-4.1, GPT-5 mini etc. all
 * accept this format. Reasoning models (o-series, GPT-5 family) reject an
 * explicit `temperature`; the runner retries once without it and records
 * `temperature: null` for that cell.
 */

import type { ModelAdapter } from '../types.js';
import { DEFAULT_MAX_OUTPUT_TOKENS, postJson, requireEnv } from './base.js';

interface OpenAIResponse {
  model?: string;
  choices: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export const openaiAdapter: ModelAdapter = {
  provider: 'openai',
  async complete({ model, system, user, maxOutputTokens, temperature }) {
    const apiKey = requireEnv('OPENAI_API_KEY');
    const body: Record<string, unknown> = {
      model,
      max_completion_tokens: maxOutputTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };
    if (temperature !== undefined) body.temperature = temperature;
    const data = await postJson<OpenAIResponse>(
      'https://api.openai.com/v1/chat/completions',
      { authorization: `Bearer ${apiKey}` },
      body,
    );
    const text = (data.choices?.[0]?.message?.content ?? '').toString();
    return {
      text,
      inputTokens: data.usage?.prompt_tokens,
      outputTokens: data.usage?.completion_tokens,
      resolvedModel: data.model,
      finishReason: data.choices?.[0]?.finish_reason,
    };
  },
};
