/**
 * @module benchmarks/adapters/anthropic
 * Anthropic Messages API adapter. Uses ANTHROPIC_API_KEY.
 */

import type { ModelAdapter } from '../types.js';
import { postJson, requireEnv } from './base.js';

interface AnthropicResponse {
  content: Array<{ type: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export const anthropicAdapter: ModelAdapter = {
  provider: 'anthropic',
  async complete({ model, system, user, maxOutputTokens }) {
    const apiKey = requireEnv('ANTHROPIC_API_KEY');
    const body = {
      model,
      max_tokens: maxOutputTokens ?? 4096,
      temperature: 0,
      system,
      messages: [{ role: 'user', content: user }],
    };
    const data = await postJson<AnthropicResponse>(
      'https://api.anthropic.com/v1/messages',
      {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body,
    );
    const text = (data.content ?? [])
      .filter((c) => c.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text as string)
      .join('');
    return {
      text,
      inputTokens: data.usage?.input_tokens,
      outputTokens: data.usage?.output_tokens,
    };
  },
};
