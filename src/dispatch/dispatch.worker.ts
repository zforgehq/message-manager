import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { config } from '../config';
import { Database } from '../db/database.service';
import { ContactsRepository } from '../messages/contacts.repository';
import { MessagesService, OutboundContent, sendBlocker } from '../messages/messages.service';
import { WhatsAppError } from '../whatsapp/whatsapp.client';
import { DispatchPayload, personalize } from './dispatch.service';

const MAX_ATTEMPTS = 3;

interface ClaimedItem {
  id: string;
  dispatch_id: string;
  contact_wa_id: string;
  attempts: number;
  payload: DispatchPayload;
}

/** Envia os itens pendentes, um por vez, no ritmo de DISPATCH_PER_MINUTE. */
@Injectable()
export class DispatchWorker implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Disparos');
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(
    private readonly db: Database,
    private readonly contacts: ContactsRepository,
    private readonly messages: MessagesService,
  ) {}

  onModuleInit() {
    if (config().DISPATCH_WORKER_ENABLED) this.schedule(1000);
  }

  onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private schedule(ms: number) {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.tick()
        .catch((e) => this.log.error(`erro no envio: ${e instanceof Error ? e.message : e}`))
        .then((worked) => this.schedule(worked ? Math.ceil(60_000 / config().DISPATCH_PER_MINUTE) : 3000));
    }, ms);
  }

  /** Processa um item. Devolve true se havia item (para manter o ritmo) e false se a fila estava vazia. */
  async tick(): Promise<boolean> {
    const item = await this.db.one<ClaimedItem>(
      `UPDATE dispatch_items i SET attempts = attempts + 1, updated_at = now()
       FROM dispatches d
       WHERE i.id = (
         SELECT i2.id FROM dispatch_items i2 JOIN dispatches d2 ON d2.id = i2.dispatch_id
         WHERE i2.status = 'pending' AND d2.status IN ('queued', 'running') AND i2.updated_at <= now()
         ORDER BY i2.id FOR UPDATE OF i2 SKIP LOCKED LIMIT 1
       ) AND d.id = i.dispatch_id
       RETURNING i.id, i.dispatch_id, i.contact_wa_id, i.attempts, d.payload`,
    );
    if (!item) return false;
    await this.db.execute(`UPDATE dispatches SET status = 'running' WHERE id = $1 AND status = 'queued'`, [item.dispatch_id]);

    const contact = await this.contacts.get(item.contact_wa_id);
    let content: OutboundContent;
    if ('text' in item.payload) {
      content = { text: contact ? personalize(item.payload.text, contact) : item.payload.text };
    } else {
      const t = item.payload.template;
      content = { template: { ...t, bodyParams: t.bodyParams?.map((p) => (contact ? personalize(p, contact) : p)) } };
    }

    const blocker = contact ? sendBlocker(contact, content) : 'contato apagado';
    if (blocker) {
      await this.finishItem(item, 'skipped', null, blocker);
    } else {
      try {
        const m = await this.messages.deliver(item.contact_wa_id, content, 'dispatch');
        await this.finishItem(item, 'sent', m.wamid, null);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (e instanceof WhatsAppError && e.retryable && item.attempts < MAX_ATTEMPTS) {
          // Volta para a fila e espera um pouco antes de tentar de novo.
          await this.db.execute(
            `UPDATE dispatch_items SET error = $2, updated_at = now() + interval '1 minute' * $3 WHERE id = $1`,
            [item.id, msg, item.attempts * 2],
          );
        } else {
          await this.finishItem(item, 'failed', null, msg);
        }
      }
    }
    await this.db.execute(
      `UPDATE dispatches SET status = 'done', finished_at = now()
       WHERE id = $1 AND status = 'running'
         AND NOT EXISTS (SELECT 1 FROM dispatch_items WHERE dispatch_id = $1 AND status = 'pending')`,
      [item.dispatch_id],
    );
    return true;
  }

  private async finishItem(item: ClaimedItem, status: string, wamid: string | null, error: string | null) {
    await this.db.execute(
      `UPDATE dispatch_items SET status = $2, wamid = $3, error = $4, updated_at = now() WHERE id = $1`,
      [item.id, status, wamid, error],
    );
  }
}
