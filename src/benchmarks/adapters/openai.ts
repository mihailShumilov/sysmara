/**
 * @module benchmarks/adapters/openai
 * OpenAI Chat Completions API adapter. Uses OPENAI_API_KEY.
 *
 * The Chat Completions endpoint is used (not the Responses API) for the
 * broadest model compatibility — GPT-4o, GPT-4.1, GPT-5 mini etc. all
 * accept this format.
 */

import type { ModelAdapter } from '../types.js';
import { postJson, requireEnv } from './base.js';

interface OpenAIResponse {
  choices: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export const openaiAdapter: ModelAdapter = {
  provider: 'openai',
  async complete({ model, system, user, maxOutputTokens }) {
    const apiKey = requireEnv('OPENAI_API_KEY');
    const body = {
      model,
      max_completion_tokens: maxOutputTokens ?? 4096,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };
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
    };
  },
};
