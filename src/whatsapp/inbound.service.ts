import { Injectable, Logger } from '@nestjs/common';
import { config } from '../config';
import { OwnerCommandsService } from '../commands/owner-commands.service';
import { parseOwnerCommand } from '../commands/owner-commands';
import { DispatchService } from '../dispatch/dispatch.service';
import { ContactsRepository } from '../messages/contacts.repository';
import { MessagesRepository, StoredMessage } from '../messages/messages.repository';
import { MessagesService } from '../messages/messages.service';
import { MonitorsEngine } from '../monitors/monitors.engine';
import { classifyContactRequest, REPLIES } from './contact-requests';
import { InboundMessage, ParsedWebhook } from './webhook.parser';
import { WhatsAppClient } from './whatsapp.client';

/** Grava o que chega pelo webhook e dispara o processamento (comandos, pedidos do titular, monitores). */
@Injectable()
export class InboundService {
  private readonly log = new Logger('Webhook');

  constructor(
    private readonly contacts: ContactsRepository,
    private readonly messages: MessagesRepository,
    private readonly sender: MessagesService,
    private readonly wa: WhatsAppClient,
    private readonly dispatches: DispatchService,
    private readonly monitors: MonitorsEngine,
    private readonly commands: OwnerCommandsService,
  ) {}

  /** Grava tudo e devolve as mensagens novas. O processamento continua em segundo plano. */
  async handle(parsed: ParsedWebhook): Promise<StoredMessage[]> {
    const fresh: { stored: StoredMessage; raw: InboundMessage }[] = [];
    for (const raw of parsed.messages) {
      await this.contacts.touchInbound(raw.from, raw.profileName, raw.timestamp);
      const stored = await this.messages.insert({
        wamid: raw.wamid, contactWaId: raw.from, direction: 'in', type: raw.type, text: raw.text,
        mediaId: raw.mediaId, mediaMime: raw.mediaMime, status: 'received', sentAt: raw.timestamp,
      });
      if (stored) fresh.push({ stored, raw });
    }
    for (const s of parsed.statuses) {
      await this.messages.updateStatus(s.wamid, s.status, s.error);
      await this.dispatches.onStatus(s.wamid, s.status, s.error);
    }
    if (fresh.length) {
      setImmediate(() => void this.process(fresh.map((f) => f.stored)));
    }
    return fresh.map((f) => f.stored);
  }

  private async process(list: StoredMessage[]) {
    for (const msg of list) {
      try {
        await this.processOne(msg);
      } catch (e) {
        this.log.error(`erro ao processar ${msg.wamid}: ${e instanceof Error ? e.stack ?? e.message : e}`);
      }
    }
  }

  private async processOne(msg: StoredMessage) {
    if (msg.wamid) await this.wa.markRead(msg.wamid);
    const owner = config().OWNER_WA_ID;

    if (owner && msg.contact_wa_id === owner) {
      const cmd = parseOwnerCommand(msg.text);
      if (cmd) await this.commands.run(cmd);
      return;
    }

    const request = classifyContactRequest(msg.text);
    if (request) {
      await this.handleContactRequest(msg.contact_wa_id, request);
      return;
    }

    const contact = await this.contacts.get(msg.contact_wa_id);
    if (contact) await this.monitors.onInbound(msg, contact);
  }

  private async handleContactRequest(waId: string, request: keyof typeof REPLIES) {
    if (request === 'delete_data') {
      await this.contacts.delete(waId);
      // A confirmação sai direto pela API, sem gravar: o contato acabou de pedir para apagar tudo.
      await this.wa.sendText(waId, REPLIES.delete_data);
      this.log.log(`dados de um contato excluídos a pedido dele`);
      return;
    }
    await this.contacts.update(waId, request === 'opt_out' ? { optedOut: true } : { optedOut: false, optedIn: true });
    await this.sender.deliver(waId, { text: REPLIES[request] }, 'system');
  }
}
