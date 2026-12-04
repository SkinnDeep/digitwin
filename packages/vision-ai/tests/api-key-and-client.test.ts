import { describe, expect, it } from 'vitest';
import { ApiKeyStore, GEMINI_KEY_STORAGE_KEY } from '../src/apiKeyStore.js';
import { GeminiVisionClient } from '../src/geminiClient.js';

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
});
