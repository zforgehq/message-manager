import { Injectable, Logger } from '@nestjs/common';
import { config } from '../config';

export class WhatsAppError extends Error {
  constructor(
    message: string,
    readonly httpStatus: number,
    readonly code?: number,
  ) {
    super(message);
  }

  /** 131047: mais de 24h desde a última mensagem do contato; só template pode ser enviado. */
  get windowClosed(): boolean {
    return this.code === 131047;
  }

  /** Limites de envio da Meta: vale tentar de novo mais tarde. */
  get retryable(): boolean {
    return this.httpStatus >= 500 || this.code === 130429 || this.code === 131056 || this.code === 4 || this.code === 80007;
  }
}

export interface TemplateSend {
  name: string;
  language: string;
  /** Valores das variáveis {{1}}, {{2}}... do corpo do template. */
  bodyParams?: string[];
}

type GraphSendResponse = { messages?: { id: string }[]; error?: { message: string; code?: number } };

/** Cliente mínimo da Cloud API (Graph API) para o número configurado. */
@Injectable()
export class WhatsAppClient {
  private readonly log = new Logger('WhatsApp');
  private dryRunSeq = 0;

  async sendText(to: string, body: string): Promise<string> {
    return this.post({ to, type: 'text', text: { body, preview_url: false } });
  }

  async sendTemplate(to: string, t: TemplateSend): Promise<string> {
    const components = t.bodyParams?.length
      ? [{ type: 'body', parameters: t.bodyParams.map((text) => ({ type: 'text', text })) }]
      : undefined;
    return this.post({ to, type: 'template', template: { name: t.name, language: { code: t.language }, components } });
  }

  async markRead(wamid: string): Promise<void> {
    const c = config();
    if (c.WA_DRY_RUN) return;
    await this.call({ messaging_product: 'whatsapp', status: 'read', message_id: wamid }).catch((e: unknown) =>
      this.log.warn(`não marcou ${wamid} como lida: ${e instanceof Error ? e.message : e}`),
    );
  }

  private async post(payload: Record<string, unknown>): Promise<string> {
    const c = config();
    if (c.WA_DRY_RUN) {
      const id = `wamid.dryrun.${Date.now()}.${++this.dryRunSeq}`;
      this.log.log(`[dry-run] ${JSON.stringify(payload)} -> ${id}`);
      return id;
    }
    const res = await this.call({ messaging_product: 'whatsapp', recipient_type: 'individual', ...payload });
    const id = res.messages?.[0]?.id;
    if (!id) throw new WhatsAppError('a Meta não devolveu o id da mensagem', 502);
    return id;
  }

  private async call(body: Record<string, unknown>): Promise<GraphSendResponse> {
    const c = config();
    const url = `https://graph.facebook.com/${c.WA_API_VERSION}/${c.WA_PHONE_NUMBER_ID}/messages`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.WA_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as GraphSendResponse;
    if (!res.ok || json.error) {
      throw new WhatsAppError(json.error?.message ?? `Graph API respondeu ${res.status}`, res.status, json.error?.code);
    }
    return json;
  }
}
