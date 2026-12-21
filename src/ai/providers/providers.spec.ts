import { ApiError } from '@google/genai';
import OpenAI from 'openai';
import { z } from 'zod';
import { testEnv } from '../../test-env';
import { AiProviderError, AiRequest } from '../ai-provider';
import { ClaudeProvider } from './claude.provider';
import { GeminiProvider, geminiJsonSchema } from './gemini.provider';
import { OpenAiProvider } from './openai.provider';

const schema = z.object({ resumo: z.string().describe('o resumo'), urgente: z.boolean() });
const req: AiRequest<typeof schema> = { schema, schemaName: 'resultado', system: 'SISTEMA', prompt: 'Resuma.\n<conversas>x</conversas>', maxOutputTokens: 16000 };

function fake<T extends object>(provider: T, client: unknown): T {
  (provider as unknown as { client: unknown }).client = client;
  return provider;
}

async function failure(p: Promise<unknown>): Promise<string> {
  const e = await p.then(() => null, (err: unknown) => err);
  expect(e).toBeInstanceOf(AiProviderError);
  return (e as AiProviderError).failure;
}

describe('ClaudeProvider', () => {
  beforeEach(() => testEnv());
  const ok = { stop_reason: 'end_turn', parsed_output: { resumo: 'ok', urgente: false }, model: 'claude-opus-5-5', usage: { input_tokens: 10, output_tokens: 3 } };

  it('pede saída estruturada com esforço, fallback do servidor e prompt de sistema', async () => {
    const parse = jest.fn(async () => ok);
    const r = await fake(new ClaudeProvider(), { beta: { messages: { parse } } }).generate(req);
    expect(r).toEqual({ data: { resumo: 'ok', urgente: false }, provider: 'claude', model: 'claude-opus-5-5', usage: { inputTokens: 10, outputTokens: 3 } });
    const body = (parse.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(body).toMatchObject({ model: 'claude-opus-5-5', max_tokens: 16000, fallbacks: 'default', system: 'SISTEMA', betas: ['server-side-fallback-2026-07-01'] });
    expect(body.output_config.effort).toBe('medium');
    expect(body.messages[0].content).toBe(req.prompt);
  });

  it('respeita modelo do pedido, esforço configurado e fallback do servidor desligado', async () => {
    testEnv({ CLAUDE_EFFORT: 'high', CLAUDE_SERVER_FALLBACK: 'false' });
    const parse = jest.fn(async () => ok);
    await fake(new ClaudeProvider(), { beta: { messages: { parse } } }).generate({ ...req, model: 'claude-haiku-5-5' });
    const body = (parse.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(body.model).toBe('claude-haiku-5-5');
    expect(body.output_config.effort).toBe('high');
    expect(body).not.toHaveProperty('fallbacks');
    expect(body).not.toHaveProperty('betas');
  });

  it('normaliza recusa, corte e saída inválida', async () => {
    const reply = (r: object) => fake(new ClaudeProvider(), { beta: { messages: { parse: async () => r } } }).generate(req);
    expect(await failure(reply({ stop_reason: 'refusal', parsed_output: null, model: 'x' }))).toBe('refused');
    expect(await failure(reply({ stop_reason: 'max_tokens', parsed_output: null }))).toBe('truncated');
    expect(await failure(reply({ stop_reason: 'end_turn', parsed_output: null }))).toBe('invalid_output');
  });
});

describe('OpenAiProvider', () => {
  beforeEach(() => testEnv({ OPENAI_API_KEY: 'sk-teste' }));
  const message = (content: object[]) => [{ type: 'message', content }];

  it('usa a Responses API com Structured Outputs, raciocínio e store desligado', async () => {
    const parse = jest.fn(async () => ({
      status: 'completed', output: message([{ type: 'output_text', text: '{}' }]), output_parsed: { resumo: 'ok', urgente: true },
      model: 'gpt-6.2-sol', usage: { input_tokens: 7, output_tokens: 2 },
    }));
    const r = await fake(new OpenAiProvider(), { responses: { parse } }).generate(req);
    expect(r).toEqual({ data: { resumo: 'ok', urgente: true }, provider: 'openai', model: 'gpt-6.2-sol', usage: { inputTokens: 7, outputTokens: 2 } });
    const body = (parse.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(body).toMatchObject({ model: 'gpt-6.2-sol', instructions: 'SISTEMA', input: req.prompt, max_output_tokens: 16000, reasoning: { effort: 'medium' }, store: false });
    expect(body.text.format).toMatchObject({ type: 'json_schema', name: 'resultado', strict: true });
  });

  it('normaliza recusa, filtro de conteúdo, corte e falta de chave', async () => {
    const reply = (r: object) => fake(new OpenAiProvider(), { responses: { parse: async () => r } }).generate(req);
    expect(await failure(reply({ status: 'completed', output: message([{ type: 'refusal', refusal: 'não' }]), output_parsed: null }))).toBe('refused');
    expect(await failure(reply({ status: 'incomplete', incomplete_details: { reason: 'content_filter' }, output: [], output_parsed: null }))).toBe('refused');
    expect(await failure(reply({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [], output_parsed: null }))).toBe('truncated');
    testEnv({ OPENAI_API_KEY: undefined });
    expect(new OpenAiProvider().isConfigured()).toBe(false);
    expect(await failure(new OpenAiProvider().generate(req))).toBe('not_configured');
  });

  it('traduz erros do SDK', async () => {
    const thrower = (e: Error) => fake(new OpenAiProvider(), { responses: { parse: async () => { throw e; } } }).generate(req);
    expect(await failure(thrower(new OpenAI.RateLimitError(429, undefined, 'limite', new Headers())))).toBe('rate_limit');
    expect(await failure(thrower(new OpenAI.AuthenticationError(401, undefined, 'chave', new Headers())))).toBe('auth');
    expect(await failure(thrower(new OpenAI.APIConnectionError({ message: 'sem rede' })))).toBe('connection');
  });
});

describe('GeminiProvider', () => {
  beforeEach(() => testEnv({ GEMINI_API_KEY: 'g-teste' }));
  const response = (extra: object = {}) => ({
    text: JSON.stringify({ resumo: 'ok', urgente: false }),
    candidates: [{ finishReason: 'STOP' }],
    modelVersion: 'gemini-helium',
    usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 4, thoughtsTokenCount: 6 },
    ...extra,
  });

  it('pede JSON com schema, nível de raciocínio e soma o raciocínio na saída', async () => {
    const generateContent = jest.fn(async () => response());
    const r = await fake(new GeminiProvider(), { models: { generateContent } }).generate(req);
    expect(r).toEqual({ data: { resumo: 'ok', urgente: false }, provider: 'gemini', model: 'gemini-helium', usage: { inputTokens: 9, outputTokens: 10 } });
    const body = (generateContent.mock.calls[0] as unknown[])[0] as Record<string, any>;
    expect(body.model).toBe('gemini-helium');
    expect(body.contents).toBe(req.prompt);
    expect(body.config).toMatchObject({ systemInstruction: 'SISTEMA', responseMimeType: 'application/json', maxOutputTokens: 16000, thinkingConfig: { thinkingLevel: 'MEDIUM' } });
    expect(body.config.responseJsonSchema).toMatchObject({ type: 'object', required: ['resumo', 'urgente'] });
    expect(body.config.responseJsonSchema).not.toHaveProperty('$schema');
  });

  it('valida o JSON com o schema e normaliza bloqueios e corte', async () => {
    const reply = (r: object) => fake(new GeminiProvider(), { models: { generateContent: async () => r } }).generate(req);
    expect(await failure(reply(response({ promptFeedback: { blockReason: 'SAFETY' }, text: undefined })))).toBe('refused');
    expect(await failure(reply(response({ candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] })))).toBe('refused');
    expect(await failure(reply(response({ candidates: [{ finishReason: 'MAX_TOKENS' }] })))).toBe('truncated');
    expect(await failure(reply(response({ text: '{"resumo": 1}' })))).toBe('invalid_output');
    expect(await failure(reply(response({ text: 'não é json' })))).toBe('invalid_output');
  });

  it('traduz erros da API e de rede', async () => {
    const thrower = (e: Error) => fake(new GeminiProvider(), { models: { generateContent: async () => { throw e; } } }).generate(req);
    expect(await failure(thrower(new ApiError({ message: 'quota', status: 429 })))).toBe('rate_limit');
    expect(await failure(thrower(new ApiError({ message: 'chave', status: 403 })))).toBe('auth');
    expect(await failure(thrower(new ApiError({ message: 'interno', status: 500 })))).toBe('server');
    expect(await failure(thrower(new TypeError('fetch failed')))).toBe('connection');
  });

  it('gera JSON Schema sem a chave $schema', () => {
    expect(geminiJsonSchema(schema)).toEqual(expect.objectContaining({ type: 'object' }));
  });
});
