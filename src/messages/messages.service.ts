import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { TemplateSend, WhatsAppClient, WhatsAppError } from '../whatsapp/whatsapp.client';
import { canInitiate, Contact, ContactsRepository, windowOpen } from './contacts.repository';
import { MessagesRepository, StoredMessage } from './messages.repository';

export type Origin = 'api' | 'dispatch' | 'monitor' | 'command' | 'system';

export type OutboundContent = { text: string; template?: undefined } | { template: TemplateSend; text?: undefined };

export interface SendOptions {
  origin: Origin;
  /** Ignora opt-in/opt-out (só para o número do dono e respostas obrigatórias, como a confirmação de saída). */
  skipConsent?: boolean;
}

/** Motivo pelo qual não dá para mandar agora. null = pode mandar. */
export function sendBlocker(contact: Contact | null, content: OutboundContent, skipConsent = false): string | null {
  if (!skipConsent) {
    if (contact?.opted_out) return 'o contato pediu para não receber mensagens';
    if (!canInitiate(contact) && !windowOpen(contact)) {
      return 'o contato nunca falou com o número nem autorizou o contato (opt-in)';
    }
  }
  if (content.text !== undefined && !windowOpen(contact)) {
    return 'a janela de 24h está fechada: fora dela só é possível mandar template aprovado';
  }
  return null;
}

@Injectable()
export class MessagesService {
  private readonly log = new Logger('Mensagens');

  constructor(
    private readonly wa: WhatsAppClient,
    private readonly contacts: ContactsRepository,
    private readonly messages: MessagesRepository,
  ) {}

  /**
   * Envia e grava a mensagem. Lança BadRequest/Forbidden quando as regras impedem o envio
   * e WhatsAppError quando a Meta recusa.
   */
  async send(to: string, content: OutboundContent, opts: SendOptions): Promise<StoredMessage> {
    const contact = await this.contacts.ensure(to);
    const blocker = sendBlocker(contact, content, opts.skipConsent);
    if (blocker) {
      throw blocker.startsWith('a janela') ? new BadRequestException(blocker) : new ForbiddenException(blocker);
    }
    return this.deliver(contact.wa_id, content, opts.origin);
  }

  /** Envia sem checar regras (quem chama já checou). Grava a tentativa mesmo se falhar. */
  async deliver(to: string, content: OutboundContent, origin: Origin): Promise<StoredMessage> {
    const now = new Date();
    const text = content.text ?? templateText(content.template!);
    try {
      const wamid = content.text !== undefined
        ? await this.wa.sendText(to, content.text)
        : await this.wa.sendTemplate(to, content.template!);
      await this.contacts.touchOutbound(to, now);
      const saved = await this.messages.insert({
        wamid, contactWaId: to, direction: 'out', type: content.text !== undefined ? 'text' : 'template',
        text, status: 'sent', origin, sentAt: now,
      });
      return saved!;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log.warn(`falha ao enviar para ${to}: ${msg}`);
      await this.messages.insert({
        wamid: null, contactWaId: to, direction: 'out', type: content.text !== undefined ? 'text' : 'template',
        text, status: 'failed', error: msg, origin, sentAt: now,
      });
      throw e;
    }
  }
}

function templateText(t: TemplateSend): string {
  const params = t.bodyParams?.length ? ` (${t.bodyParams.join(' | ')})` : '';
  return `[template ${t.name}]${params}`;
}

export { WhatsAppError };
