import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import type { z } from 'zod';
import { config } from '../../config';
import { AiProvider, AiProviderError, AiPurpose, AiRequest, AiResult, failureFromStatus } from '../ai-provider';

/** Adaptador da OpenAI (GPT) pela Responses API, com Structured Outputs a partir do schema zod. */
@Injectable()
export class OpenAiProvider implements AiProvider {
  readonly id = 'openai' as const;
  readonly label = 'OpenAI GPT';
  private client: OpenAI | null = null;

  defaultModel(purpose: AiPurpose) {
    const c = config();
    return purpose === 'report' ? c.OPENAI_REPORT_MODEL : c.OPENAI_MODEL;
  }

  reasoning() {
    return `reasoning ${config().OPENAI_REASONING_EFFORT}`;
  }

  isConfigured() {
    return Boolean(config().OPENAI_API_KEY);
  }

  private get api(): OpenAI {
    if (!this.client) {
      const c = config();
      if (!c.OPENAI_API_KEY) throw new AiProviderError(this.id, 'not_configured', 'OPENAI_API_KEY não definida');
      this.client = new OpenAI({
        apiKey: c.OPENAI_API_KEY,
        ...(c.OPENAI_BASE_URL ? { baseURL: c.OPENAI_BASE_URL } : {}),
        timeout: c.AI_TIMEOUT_SECONDS * 1000,
        maxRetries: c.AI_MAX_RETRIES,
      });
    }
    return this.client;
  }

  async generate<S extends z.ZodType>(req: AiRequest<S>): Promise<AiResult<z.infer<S>>> {
    const c = config();
    const api = this.api;
    let res;
    try {
      res = await api.responses.parse({
        model: req.model ?? this.defaultModel(req.purpose),
        instructions: req.system,
        input: req.prompt,
        max_output_tokens: req.maxOutputTokens,
        reasoning: { effort: c.OPENAI_REASONING_EFFORT },
        text: { format: zodTextFormat(req.schema, req.schemaName) },
        // Não guarda a conversa nos servidores da OpenAI para consulta posterior.
        store: false,
      });
    } catch (e) {
      throw this.translate(e);
    }

    const refusal = res.output
      .flatMap((item) => (item.type === 'message' ? item.content : []))
      .find((part) => part.type === 'refusal');
    if (refusal) throw new AiProviderError(this.id, 'refused', refusal.refusal);
    if (res.status === 'incomplete') {
      const reason = res.incomplete_details?.reason ?? 'desconhecido';
      throw new AiProviderError(this.id, reason === 'content_filter' ? 'refused' : 'truncated', `incomplete: ${reason}`);
    }
    if (res.output_parsed == null) throw new AiProviderError(this.id, 'invalid_output', `status ${res.status}`);
    return {
      data: res.output_parsed as z.infer<S>,
      provider: this.id,
      model: res.model,
      usage: { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 },
    };
  }

  private translate(e: unknown): unknown {
    if (e instanceof AiProviderError) return e;
    if (e instanceof OpenAI.APIConnectionError) return new AiProviderError(this.id, 'connection', e.message);
    if (e instanceof OpenAI.APIError) return new AiProviderError(this.id, failureFromStatus(e.status), `${e.status} ${e.message}`);
    return e;
  }
}
