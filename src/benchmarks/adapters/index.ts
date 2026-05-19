/**
 * @module benchmarks/adapters
 * Adapter registry mapping provider id → adapter.
 */

import type { ModelAdapter, Provider } from '../types.js';
import { anthropicAdapter } from './anthropic.js';
import { openaiAdapter } from './openai.js';
import { geminiAdapter } from './gemini.js';

const REGISTRY: Record<Provider, ModelAdapter> = {
  anthropic: anthropicAdapter,
  openai: openaiAdapter,
  gemini: geminiAdapter,
};

export function getAdapter(provider: Provider): ModelAdapter {
  const adapter = REGISTRY[provider];
  if (!adapter) throw new Error(`No adapter registered for provider "${provider}".`);
  return adapter;
}
