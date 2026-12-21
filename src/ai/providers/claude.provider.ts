import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { config } from '../../config';
import { AiProvider, AiProviderError, AiRequest, AiResult, failureFromStatus } from '../ai-provider';

/** Adaptador da API da Anthropic (Claude), com saída estruturada validada por zod. */
@Injectable()
export class ClaudeProvider implements AiProvider {
  readonly id = 'claude' as const;
  readonly label = 'Anthropic Claude';
  private client: Anthropic | null = null;

  defaultModel() {
    return config().CLAUDE_MODEL;
  }

  reasoning() {
    return `effort ${config().CLAUDE_EFFORT}`;
  }

  isConfigured() {
    return Boolean(config().ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  }

  private get api(): Anthropic {
    if (!this.client) {
      const c = config();
      // Sem ANTHROPIC_API_KEY, o SDK procura ANTHROPIC_AUTH_TOKEN e o perfil do `ant auth login`.
      this.client = new Anthropic({
        ...(c.ANTHROPIC_API_KEY ? { apiKey: c.ANTHROPIC_API_KEY } : {}),
        timeout: c.AI_TIMEOUT_SECONDS * 1000,
        maxRetries: c.AI_MAX_RETRIES,
      });
    }
    return this.client;
  }

  async generate<S extends z.ZodType>(req: AiRequest<S>): Promise<AiResult<z.infer<S>>> {
    const c = config();
    let res;
    try {
      res = await this.api.beta.messages.parse({
        model: req.model ?? c.CLAUDE_MODEL,
        max_tokens: req.maxOutputTokens,
        // Recusa por política: a própria API tenta de novo no modelo reserva padrão.
        ...(c.CLAUDE_SERVER_FALLBACK ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        output_config: { effort: c.CLAUDE_EFFORT, format: betaZodOutputFormat(req.schema) },
        system: req.system,
        messages: [{ role: 'user', content: req.prompt }],
      });
    } catch (e) {
      throw this.translate(e);
    }
    if (res.stop_reason === 'refusal') throw new AiProviderError(this.id, 'refused', `stop_reason refusal (${res.model})`);
    if (res.stop_reason === 'max_tokens') throw new AiProviderError(this.id, 'truncated', `max_tokens ${req.maxOutputTokens}`);
    if (res.parsed_output == null) throw new AiProviderError(this.id, 'invalid_output', `stop_reason ${res.stop_reason}`);
    return {
      data: res.parsed_output as z.infer<S>,
      provider: this.id,
      model: res.model,
      usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens },
    };
  }

  private translate(e: unknown): unknown {
    if (e instanceof Anthropic.APIConnectionError) return new AiProviderError(this.id, 'connection', e.message);
    if (e instanceof Anthropic.APIError) return new AiProviderError(this.id, failureFromStatus(e.status), `${e.status} ${e.message}`);
    if (e instanceof Error && /credentials|apiKey|authToken|API key/i.test(e.message)) {
      return new AiProviderError(this.id, 'not_configured', e.message);
    }
    return e;
  }
}
