import { Injectable, Logger } from '@nestjs/common';
import { config } from '../config';
import { ContactsRepository, windowOpen } from './contacts.repository';
import { MessagesService, Origin } from './messages.service';

/** Limite de texto de uma mensagem do WhatsApp. */
export const WA_TEXT_LIMIT = 4096;

export function splitForWhatsApp(text: string, limit = WA_TEXT_LIMIT): string[] {
  if (text.length <= limit) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    let cut = rest.lastIndexOf('\n', limit);
    if (cut < limit * 0.5) cut = rest.lastIndexOf(' ', limit);
    if (cut < limit * 0.5) cut = limit;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Manda avisos para o número do dono (OWNER_WA_ID). */
@Injectable()
export class NotifierService {
  private readonly log = new Logger('Avisos');

  constructor(
    private readonly contacts: ContactsRepository,
    private readonly messages: MessagesService,
  ) {}

  get configured(): boolean {
    return !!config().OWNER_WA_ID;
  }

  /**
   * Dentro da janela de 24h manda o texto inteiro. Fora dela usa o template
   * OWNER_NOTIFY_TEMPLATE (1 variável), com o texto resumido na variável.
   */
  async notifyOwner(text: string, origin: Origin): Promise<void> {
    const c = config();
    if (!c.OWNER_WA_ID) throw new Error('OWNER_WA_ID não configurado');
    const owner = await this.contacts.ensure(c.OWNER_WA_ID);
    if (windowOpen(owner)) {
      for (const part of splitForWhatsApp(text)) {
        await this.messages.deliver(owner.wa_id, { text: part }, origin);
      }
      return;
    }
    if (!c.OWNER_NOTIFY_TEMPLATE) {
      throw new Error('a janela de 24h com o seu número está fechada e OWNER_NOTIFY_TEMPLATE não foi definido; mande qualquer mensagem para o número da API para reabrir');
    }
    // Variáveis de template não aceitam quebra de linha nem mais de 4 espaços seguidos.
    const flat = text.replace(/\s*\n+\s*/g, ' · ').replace(/\s{4,}/g, ' ');
    const param = flat.length > 1000 ? `${flat.slice(0, 997)}...` : flat;
    this.log.log('janela fechada com o dono: aviso enviado por template');
    await this.messages.deliver(owner.wa_id, {
      template: { name: c.OWNER_NOTIFY_TEMPLATE, language: c.OWNER_NOTIFY_TEMPLATE_LANG, bodyParams: [param] },
    }, origin);
  }
}
