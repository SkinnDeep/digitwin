import { GoogleGenAI } from '@google/genai';
import { ApiKeyStore } from './apiKeyStore.js';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_MODEL_PRESETS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-3.5-pro',
] as const;
export const GEMINI_MODEL_STORAGE_KEY = 'digitwin.geminiModel';
export const INLINE_MEDIA_MAX_BYTES = 20 * 1024 * 1024;

export interface GenAiTransport {
  generateJson(params: {
    apiKey: string;
    model: string;
    contents: unknown[];
    responseSchema: unknown;
  }): Promise<string>;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export class DefaultGenAiTransport implements GenAiTransport {
  async generateJson(params: {
    apiKey: string;
    model: string;
    contents: unknown[];
    responseSchema: unknown;
  }): Promise<string> {
    const ai = new GoogleGenAI({ apiKey: params.apiKey });
    const resolvedContents = await Promise.all(
      params.contents.map(async (item) => {
        if (
          item &&
          typeof item === 'object' &&
          'bytes' in item &&
          'mimeType' in item &&
          (item as { bytes: unknown }).bytes instanceof Uint8Array
        ) {
          const media = item as { bytes: Uint8Array; mimeType: string };
          if (media.bytes.byteLength <= INLINE_MEDIA_MAX_BYTES) {
            return {
              inlineData: {
                mimeType: media.mimeType,
                data: bytesToBase64(media.bytes),
              },
            };
          }
          const copy = new Uint8Array(media.bytes);
          const blob = new Blob([copy.buffer], { type: media.mimeType });
          let uploaded = await ai.files.upload({ file: blob, config: { mimeType: media.mimeType } });
          while (uploaded.state === 'PROCESSING' && uploaded.name) {
            await new Promise((r) => setTimeout(r, 1000));
            uploaded = await ai.files.get({ name: uploaded.name });
          }
          if (uploaded.state === 'FAILED') {
            throw new Error('Gemini Files API failed to process uploaded media.');
          }
          return {
            fileData: {
              mimeType: uploaded.mimeType ?? media.mimeType,
              fileUri: uploaded.uri,
            },
          };
        }
        return item;
      }),
    );

    const response = await ai.models.generateContent({
      model: params.model,
      contents: resolvedContents as never,
      config: {
        responseMimeType: 'application/json',
        responseSchema: params.responseSchema as never,
      },
    });
    return response.text ?? '';
  }
}

function formatGeminiError(rawMessage: string, apiKey: string): string {
  const redacted = ApiKeyStore.redact(rawMessage, apiKey);
  try {
    const parsed = JSON.parse(redacted) as { error?: { message?: unknown } };
    if (parsed && typeof parsed === 'object' && typeof parsed.error?.message === 'string') {
      return parsed.error.message;
    }
  } catch {
    // keep raw redacted error message
  }
  return redacted;
}

export class GeminiVisionClient {
  private readonly transport: GenAiTransport;
  private readonly defaultModel: string;

  constructor(
    private readonly keyStore: ApiKeyStore,
    transport?: GenAiTransport,
    defaultModel = DEFAULT_GEMINI_MODEL,
  ) {
    this.transport = transport ?? new DefaultGenAiTransport();
    this.defaultModel = defaultModel.trim() || DEFAULT_GEMINI_MODEL;
  }

  async requestStructuredJson(
    contents: unknown[],
    responseSchema: unknown,
    model = this.defaultModel,
  ): Promise<string> {
    const apiKey = this.keyStore.getKey();
    if (!apiKey) {
      throw new Error('Missing Gemini API key. Add your key in Vision AI settings.');
    }

    try {
      return await this.transport.generateJson({
        apiKey,
        model: model.trim() || this.defaultModel,
        contents,
        responseSchema,
      });
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : String(error);
      throw new Error(formatGeminiError(rawMessage, apiKey));
    }
  }
}
