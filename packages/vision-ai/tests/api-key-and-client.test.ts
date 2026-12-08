import { describe, expect, it } from 'vitest';
import { ApiKeyStore, GEMINI_KEY_STORAGE_KEY } from '../src/apiKeyStore.js';
import { DEFAULT_GEMINI_MODEL, GeminiVisionClient } from '../src/geminiClient.js';

describe('ApiKeyStore & GeminiVisionClient', () => {
  it('stores/clears key under digitwin.geminiApiKey and redacts leaked secrets in errors', async () => {
    const map = new Map<string, string>();
    const store = new ApiKeyStore({
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    });
    expect(store.getKey()).toBeNull();
    store.setKey('AIzaSySecretTestKey123');
    expect(map.get(GEMINI_KEY_STORAGE_KEY)).toBe('AIzaSySecretTestKey123');

    const client = new GeminiVisionClient(store, {
      async generateJson() {
        throw new Error('Request failed for key AIzaSySecretTestKey123 (401)');
      },
    });
    await expect(client.requestStructuredJson([], {})).rejects.toThrow(/\[REDACTED\]/);
    await expect(client.requestStructuredJson([], {})).rejects.not.toThrow(/AIzaSySecretTestKey123/);

    store.clearKey();
    await expect(client.requestStructuredJson([], {})).rejects.toThrow(/missing gemini api key/i);
  });

  it('defaults to gemini-3.5-flash-lite, forwards custom models, and extracts JSON error messages', async () => {
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    const seenModels: string[] = [];
    const store = new ApiKeyStore({
      getItem: () => 'AIzaSyFakeKey',
      setItem: () => {},
      removeItem: () => {},
    });

    const defaultClient = new GeminiVisionClient(store, {
      async generateJson(params) {
        seenModels.push(params.model);
        return '{}';
      },
    });
    await defaultClient.requestStructuredJson([], {});

    const customClient = new GeminiVisionClient(
      store,
      {
        async generateJson(params) {
          seenModels.push(params.model);
          throw new Error(JSON.stringify({ error: { code: 404, message: 'Model not found for AIzaSyFakeKey' } }));
        },
      },
      'gemini-3.5-flash',
    );
    await expect(customClient.requestStructuredJson([], {})).rejects.toThrow('Model not found for [REDACTED]');
    expect(seenModels).toEqual(['gemini-3.5-flash-lite', 'gemini-3.5-flash']);
  });
});
