import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { redactUrl, redactSecrets, postJson } from '../../src/benchmarks/adapters/base.js';
import { geminiAdapter } from '../../src/benchmarks/adapters/gemini.js';
import { openaiAdapter } from '../../src/benchmarks/adapters/openai.js';
import { anthropicAdapter } from '../../src/benchmarks/adapters/anthropic.js';

const FAKE_KEY = 'AIzaFAKE-test-key-0123456789abcdef';

describe('redactUrl', () => {
  it('drops the query string', () => {
    expect(redactUrl(`https://example.com/v1/models/x:generateContent?key=${FAKE_KEY}`)).toBe(
      'https://example.com/v1/models/x:generateContent?[redacted]',
    );
  });

  it('drops userinfo credentials', () => {
    const out = redactUrl('https://user:s3cret@example.com/path');
    expect(out).not.toContain('s3cret');
    expect(out).not.toContain('user:');
    expect(out).toBe('https://[redacted]@example.com/path');
  });

  it('drops fragments', () => {
    expect(redactUrl('https://example.com/a#token=abc')).toBe('https://example.com/a#[redacted]');
  });

  it('leaves clean URLs unchanged', () => {
    expect(redactUrl('https://api.openai.com/v1/chat/completions')).toBe(
      'https://api.openai.com/v1/chat/completions',
    );
  });

  it('handles unparseable input without echoing a query string', () => {
    const out = redactUrl(`not a url?key=${FAKE_KEY}`);
    expect(out).not.toContain(FAKE_KEY);
  });
});

describe('redactSecrets', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it('redacts URLs with credentials embedded in free text', () => {
    const msg = `HTTP 400 from https://x.googleapis.com/v1beta/models/m:generateContent?key=${FAKE_KEY}: bad`;
    const out = redactSecrets(msg);
    expect(out).not.toContain(FAKE_KEY);
    expect(out).toContain('HTTP 400 from https://x.googleapis.com/v1beta/models/m:generateContent?[redacted]');
  });

  it('redacts the literal values of known provider key variables', () => {
    process.env.OPENAI_API_KEY = 'sk-live-abcdefghijklmnop';
    process.env.GEMINI_API_KEY = FAKE_KEY;
    const out = redactSecrets(`echoed sk-live-abcdefghijklmnop and ${FAKE_KEY}`);
    expect(out).toBe('echoed [redacted] and [redacted]');
  });

  it('redacts bearer tokens and x-api-key style header echoes', () => {
    const out = redactSecrets('Authorization: Bearer sk-abc123def456ghi789 x-goog-api-key: AIzaSomething123456');
    expect(out).not.toContain('sk-abc123def456ghi789');
    expect(out).not.toContain('AIzaSomething123456');
  });

  it('ignores very short env values so ordinary words are not mangled', () => {
    process.env.ANTHROPIC_API_KEY = 'a';
    expect(redactSecrets('a cat')).toBe('a cat');
  });
});

describe('postJson error messages', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never includes the query string or a key echoed in the body', async () => {
    process.env.GEMINI_API_KEY = FAKE_KEY;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(`API key ${FAKE_KEY} not valid`, { status: 400 })),
    );
    const err = await postJson(`https://example.com/x?key=${FAKE_KEY}`, {}, {}).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain('HTTP 400 from https://example.com/x?[redacted]');
    expect((err as Error).message).not.toContain(FAKE_KEY);
    delete process.env.GEMINI_API_KEY;
  });

  it('redacts network-level errors too', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError(`fetch failed for https://example.com/x?key=${FAKE_KEY}`);
      }),
    );
    const err = await postJson(`https://example.com/x?key=${FAKE_KEY}`, {}, {}).catch((e: Error) => e);
    expect((err as Error).message).not.toContain(FAKE_KEY);
  });
});

describe('adapters send credentials only in headers', () => {
  const saved = { ...process.env };
  let calls: Array<{ url: string; init: RequestInit }>;

  beforeEach(() => {
    calls = [];
    process.env.GEMINI_API_KEY = FAKE_KEY;
    delete process.env.GOOGLE_API_KEY;
    process.env.OPENAI_API_KEY = 'sk-test-openai-key-123456';
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test-key-123456';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...saved };
  });

  function stubFetch(body: unknown) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
  }

  it('gemini uses x-goog-api-key and a key-free URL', async () => {
    stubFetch({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] });
    await geminiAdapter.complete({ model: 'gemini-x', system: 's', user: 'u' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).not.toContain('key=');
    expect(calls[0]!.url).not.toContain(FAKE_KEY);
    expect(calls[0]!.url).not.toContain('?');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers['x-goog-api-key']).toBe(FAKE_KEY);
  });

  it('openai and anthropic keep keys out of the URL', async () => {
    stubFetch({ choices: [{ message: { content: 'ok' } }], content: [{ type: 'text', text: 'ok' }] });
    await openaiAdapter.complete({ model: 'gpt-x', system: 's', user: 'u' });
    await anthropicAdapter.complete({ model: 'claude-x', system: 's', user: 'u' });
    for (const c of calls) {
      expect(c.url).not.toContain('sk-');
      expect(c.url).not.toContain('?');
    }
  });

  it('gemini HTTP errors do not leak the key', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('denied', { status: 403 })));
    const err = await geminiAdapter
      .complete({ model: 'gemini-x', system: 's', user: 'u' })
      .catch((e: Error) => e);
    expect((err as Error).message).toContain('HTTP 403');
    expect((err as Error).message).not.toContain(FAKE_KEY);
  });
});
