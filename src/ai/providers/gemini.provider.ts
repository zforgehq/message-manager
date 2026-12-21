import { ApiError, FinishReason, GoogleGenAI, ThinkingLevel } from '@google/genai';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { config } from '../../config';
import { AiProvider, AiProviderError, AiPurpose, AiRequest, AiResult, failureFromStatus, isNetworkError } from '../ai-provider';

const THINKING: Record<string, ThinkingLevel> = {
  minimal: ThinkingLevel.MINIMAL,
  low: ThinkingLevel.LOW,
  medium: ThinkingLevel.MEDIUM,
  high: ThinkingLevel.HIGH,
  xhigh: ThinkingLevel.XHIGH,
};

/** Motivos de parada que significam bloqueio de conteúdo, não falha técnica. */
const BLOCKED: ReadonlySet<string> = new Set([
  FinishReason.SAFETY, FinishReason.RECITATION, FinishReason.BLOCKLIST, FinishReason.PROHIBITED_CONTENT, FinishReason.SPII,
]);

/** JSON Schema do zod, sem a chave $schema (o Gemini aceita só o corpo do schema). */
export function geminiJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/** Adaptador do Google Gemini (generateContent), com saída JSON validada pelo schema zod. */
@Injectable()
export class GeminiProvider implements AiProvider {
  readonly id = 'gemini' as const;
  readonly label = 'Google Gemini';
  private client: GoogleGenAI | null = null;

  defaultModel(purpose: AiPurpose) {
    const c = config();
    return purpose === 'report' ? c.GEMINI_REPORT_MODEL : c.GEMINI_MODEL;
  }

  reasoning() {
    return `thinking ${config().GEMINI_THINKING_LEVEL}`;
  }

  isConfigured() {
    return Boolean(config().GEMINI_API_KEY);
  }

  private get api(): GoogleGenAI {
    if (!this.client) {
      const c = config();
      if (!c.GEMINI_API_KEY) throw new AiProviderError(this.id, 'not_configured', 'GEMINI_API_KEY não definida');
      this.client = new GoogleGenAI({
        apiKey: c.GEMINI_API_KEY,
        httpOptions: { timeout: c.AI_TIMEOUT_SECONDS * 1000, retryOptions: { attempts: c.AI_MAX_RETRIES + 1 } },
      });
    }
    return this.client;
  }

  async generate<S extends z.ZodType>(req: AiRequest<S>): Promise<AiResult<z.infer<S>>> {
    const c = config();
    const api = this.api;
    const model = req.model ?? this.defaultModel(req.purpose);
    let res;
    try {
      res = await api.models.generateContent({
        model,
        contents: req.prompt,
        config: {
          systemInstruction: req.system,
          responseMimeType: 'application/json',
          responseJsonSchema: geminiJsonSchema(req.schema),
          maxOutputTokens: req.maxOutputTokens,
          thinkingConfig: { thinkingLevel: THINKING[c.GEMINI_THINKING_LEVEL] },
        },
      });
    } catch (e) {
      throw this.translate(e);
    }

    const blocked = res.promptFeedback?.blockReason;
    if (blocked) throw new AiProviderError(this.id, 'refused', `prompt bloqueado: ${blocked}`);
    const finish = res.candidates?.[0]?.finishReason;
    if (finish && BLOCKED.has(finish)) throw new AiProviderError(this.id, 'refused', `finishReason ${finish}`);
    if (finish === FinishReason.MAX_TOKENS) throw new AiProviderError(this.id, 'truncated', `max_output_tokens ${req.maxOutputTokens}`);

    const text = res.text;
    if (!text) throw new AiProviderError(this.id, 'invalid_output', `resposta vazia (finishReason ${finish ?? '-'})`);
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new AiProviderError(this.id, 'invalid_output', 'resposta não é JSON');
    }
    const parsed = req.schema.safeParse(json);
    if (!parsed.success) throw new AiProviderError(this.id, 'invalid_output', parsed.error.message.slice(0, 500));

    const u = res.usageMetadata;
    return {
      data: parsed.data as z.infer<S>,
      provider: this.id,
      model: res.modelVersion ?? model,
      // Raciocínio é cobrado como saída.
      usage: { inputTokens: u?.promptTokenCount ?? 0, outputTokens: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0) },
    };
  }

  private translate(e: unknown): unknown {
    if (e instanceof AiProviderError) return e;
    if (e instanceof ApiError) return new AiProviderError(this.id, failureFromStatus(e.status), `${e.status} ${e.message}`);
    if (isNetworkError(e) || (e instanceof Error && e.name === 'AbortError')) {
      return new AiProviderError(this.id, 'connection', (e as Error).message);
    }
    return e;
  }
}
