import type { z } from 'zod';
import type { AiProviderId } from '../config';

/**
 * Contrato comum dos provedores de IA (padrão Strategy). Cada provedor é um adaptador
 * (padrão Adapter) do SDK oficial: recebe o mesmo pedido, devolve o mesmo formato e
 * traduz os erros do SDK para AiProviderError. O resto da aplicação só conhece este
 * contrato, por meio do AiService.
 */
export interface AiProvider {
  readonly id: AiProviderId;
  /** Nome para logs e para a listagem em GET /ai/providers. */
  readonly label: string;
  /** Modelo usado para a finalidade quando o pedido não escolhe outro. */
  defaultModel(purpose: AiPurpose): string;
  /** Configuração de esforço/raciocínio em uso, só para exibição. */
  reasoning(): string;
  /** true quando há credencial configurada para chamar a API. */
  isConfigured(): boolean;
  generate<S extends z.ZodType>(request: AiRequest<S>): Promise<AiResult<z.infer<S>>>;
}

/**
 * Para que serve o pedido. Cada provedor tem um modelo barato para resumos de conversa
 * (frequentes e simples) e um modelo forte para o relatório do período (raro, pede mais raciocínio).
 */
export type AiPurpose = 'summary' | 'report';

export interface AiRequest<S extends z.ZodType> {
  purpose: AiPurpose;
  /** Formato da resposta; o provedor pede saída estruturada e valida com ele. */
  schema: S;
  /** Nome curto do formato (alguns provedores exigem). */
  schemaName: string;
  system: string;
  prompt: string;
  /** Sobrescreve o modelo padrão do provedor para a finalidade. */
  model?: string;
  maxOutputTokens: number;
}

export interface AiResult<T> {
  data: T;
  provider: AiProviderId;
  /** Modelo que de fato respondeu (pode ser o reserva do próprio provedor). */
  model: string;
  usage: { inputTokens: number; outputTokens: number };
}

/**
 * Motivos de falha normalizados entre provedores.
 * - unavailable: sem credencial, credencial recusada, sem conexão, erro do servidor ou limite de uso;
 *   vale tentar o provedor reserva.
 * - refused / truncated / invalid_output: o modelo respondeu, mas não serve; trocar de provedor
 *   não é automático.
 */
export type AiFailure = 'not_configured' | 'auth' | 'rate_limit' | 'connection' | 'server' | 'refused' | 'truncated' | 'invalid_output';

const RETRY_ELSEWHERE: ReadonlySet<AiFailure> = new Set(['not_configured', 'auth', 'rate_limit', 'connection', 'server']);

export class AiProviderError extends Error {
  constructor(
    readonly provider: AiProviderId,
    readonly failure: AiFailure,
    /** Detalhe técnico, só para o log. */
    readonly detail: string,
  ) {
    super(`${provider}: ${failure}: ${detail}`);
    this.name = 'AiProviderError';
  }

  /** O provedor reserva pode resolver? */
  get canFallback(): boolean {
    return RETRY_ELSEWHERE.has(this.failure);
  }
}

/** Erro de rede do fetch do Node (sem status HTTP). */
export function isNetworkError(e: unknown): boolean {
  return e instanceof TypeError && /fetch failed|network|ECONN|ENOTFOUND|ETIMEDOUT|socket/i.test(`${e.message} ${String(e.cause ?? '')}`);
}

/** Classifica um status HTTP de erro da API do provedor. */
export function failureFromStatus(status: number | undefined): AiFailure {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate_limit';
  if (status === undefined || status === 408) return 'connection';
  return 'server';
}
