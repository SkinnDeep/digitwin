export const GEMINI_KEY_STORAGE_KEY = 'digitwin.geminiApiKey';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    const ls = (globalThis as unknown as { localStorage?: StorageLike }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

export class ApiKeyStore {
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike) {
    this.storage = storage ?? getDefaultStorage();
  }

  getKey(): string | null {
    const raw = this.storage?.getItem(GEMINI_KEY_STORAGE_KEY) ?? null;
    if (!raw) return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  setKey(key: string): void {
    const trimmed = key.trim();
    if (!trimmed) {
      this.clearKey();
      return;
    }
    this.storage?.setItem(GEMINI_KEY_STORAGE_KEY, trimmed);
  }

  clearKey(): void {
    this.storage?.removeItem(GEMINI_KEY_STORAGE_KEY);
  }

  static redact(text: string, key: string | null): string {
    if (!key) return text;
    const trimmed = key.trim();
    if (!trimmed) return text;
    return text.split(trimmed).join('[REDACTED]');
  }
}
