import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { config } from '../config';
import { formatLocal, HOUR } from '../common/time';
import { Contact, ContactsRepository, displayName } from '../messages/contacts.repository';
import { MessagesRepository, StoredMessage } from '../messages/messages.repository';
import { MessagesService } from '../messages/messages.service';
import { NotifierService } from '../messages/notifier.service';
import { AiUnavailableError } from '../ai/ai.service';
import { personalize } from '../dispatch/dispatch.service';
import { ReportsService, summaryToText } from '../reports/reports.service';
import { actionOf, inCooldown, matchesMessage, Monitor } from './monitor.rules';
import { MonitorsRepository } from './monitors.repository';

export function signWebhook(body: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** Avalia os monitores e executa as ações. */
@Injectable()
export class MonitorsEngine implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Monitores');
  private timer: NodeJS.Timeout | null = null;
  private checking = false;

  constructor(
    private readonly repo: MonitorsRepository,
    private readonly contacts: ContactsRepository,
    private readonly messagesRepo: MessagesRepository,
    private readonly messages: MessagesService,
    private readonly notifier: NotifierService,
    private readonly reports: ReportsService,
  ) {}

  onModuleInit() {
    const every = config().MONITOR_SILENCE_CHECK_SECONDS * 1000;
    this.timer = setInterval(() => void this.checkSilence(), every);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Chamado para cada mensagem recebida (exceto do dono e comandos). */
  async onInbound(msg: StoredMessage, contact: Contact): Promise<void> {
    const monitors = await this.repo.forInbound(contact.wa_id);
    for (const m of monitors) {
      let matched = false;
      try {
        matched = matchesMessage(m, { contactWaId: contact.wa_id, text: msg.text });
      } catch (e) {
        this.log.warn(`monitor ${m.id} com gatilho inválido: ${e instanceof Error ? e.message : e}`);
      }
      if (matched) await this.fire(m, contact, msg);
    }
  }

  /** Procura conversas sem resposta para os monitores de silêncio. */
  async checkSilence(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      for (const m of await this.repo.silenceMonitors()) {
        for (const row of await this.repo.unanswered(m, config().OWNER_WA_ID ?? null)) {
          const contact = await this.contacts.get(row.contact_wa_id);
          const msg = await this.messagesRepo.lastInbound(row.contact_wa_id);
          if (contact && msg && msg.id === row.id) await this.fire(m, contact, msg);
        }
      }
    } catch (e) {
      this.log.error(`erro ao checar silêncio: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.checking = false;
    }
  }

  private async fire(m: Monitor, contact: Contact, msg: StoredMessage): Promise<void> {
    const runId = await this.repo.claimRun(m.id, msg.id);
    if (!runId) return;
    if (inCooldown(m)) {
      await this.repo.finishRun(runId, m.id, 'skipped', 'em intervalo de espera (cooldown)');
      return;
    }
    try {
      const detail = await this.execute(m, contact, msg);
      await this.repo.finishRun(runId, m.id, 'ok', detail);
      this.log.log(`monitor "${m.name}" disparou para ${contact.wa_id}: ${detail}`);
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      await this.repo.finishRun(runId, m.id, 'error', err);
      this.log.warn(`monitor "${m.name}" falhou para ${contact.wa_id}: ${err}`);
    }
  }

  private async execute(m: Monitor, contact: Contact, msg: StoredMessage): Promise<string> {
    const action = actionOf(m);
    const name = displayName(contact);
    switch (action.type) {
      case 'reply': {
        await this.messages.send(contact.wa_id, { text: personalize(action.text, contact) }, { origin: 'monitor' });
        return 'resposta enviada';
      }
      case 'notify': {
        const header = m.trigger_type === 'silence'
          ? `⏰ *${m.name}*: ${name} está sem resposta desde ${formatLocal(msg.sent_at)}`
          : `🔔 *${m.name}*: ${name} (+${contact.wa_id})`;
        const body = action.text ? personalize(action.text, contact) : `"${msg.text ?? `[${msg.type}]`}"`;
        await this.notifier.notifyOwner(`${header}\n${body}`, 'monitor');
        return 'aviso enviado ao dono';
      }
      case 'webhook': {
        const body = JSON.stringify({
          event: 'monitor.triggered',
          firedAt: new Date().toISOString(),
          monitor: { id: m.id, name: m.name, trigger: m.trigger_type },
          contact: { waId: contact.wa_id, name, windowOpen: !!contact.last_inbound_at && Date.now() - contact.last_inbound_at.getTime() < 24 * HOUR },
          message: { id: msg.id, wamid: msg.wamid, type: msg.type, text: action.includeText ? msg.text : undefined, sentAt: msg.sent_at },
        });
        const secret = config().MONITOR_WEBHOOK_SECRET;
        const res = await fetch(action.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(secret ? { 'X-MM-Signature': signWebhook(body, secret) } : {}) },
          body,
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error(`webhook respondeu ${res.status}`);
        return `webhook ${res.status}`;
      }
      case 'summary': {
        const since = new Date(Date.now() - action.hours * HOUR);
        try {
          const result = await this.reports.summarizeConversation(contact.wa_id, { since });
          await this.notifier.notifyOwner(`🔔 *${m.name}*\n${summaryToText(result)}`, 'monitor');
          return 'resumo enviado ao dono';
        } catch (e) {
          // Sem IA o dono ainda recebe o aviso, com a mensagem que disparou o monitor.
          if (!(e instanceof AiUnavailableError)) throw e;
          await this.notifier.notifyOwner(
            `🔔 *${m.name}*: ${name} (+${contact.wa_id})\n"${msg.text ?? `[${msg.type}]`}"\n_Sem resumo: ${e.message}._`,
            'monitor',
          );
          return `aviso sem resumo enviado ao dono (${e.message})`;
        }
      }
    }
  }
}
