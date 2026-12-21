import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { config } from '../config';
import { Database } from '../db/database.service';
import { Contact, ContactsRepository, canInitiate, displayName, windowOpen } from '../messages/contacts.repository';
import type { TemplateSend } from '../whatsapp/whatsapp.client';

export type DispatchPayload = { text: string } | { template: TemplateSend };

export interface DispatchRow {
  id: string;
  name: string | null;
  kind: 'text' | 'template';
  payload: DispatchPayload;
  status: 'queued' | 'running' | 'done' | 'canceled';
  created_at: Date;
  finished_at: Date | null;
}

export interface Skipped { waId: string; reason: string }

/** Motivo para não incluir o destinatário no disparo; null = pode incluir. */
export function dispatchSkipReason(c: Contact | undefined, kind: 'text' | 'template'): string | null {
  if (!c) return 'número nunca falou com a API e não está cadastrado com opt-in';
  if (c.opted_out) return 'pediu para não receber mensagens';
  if (!canInitiate(c)) return 'sem opt-in e nunca falou com o número';
  if (kind === 'text' && !windowOpen(c)) return 'janela de 24h fechada: use template';
  return null;
}

/** Troca {nome} pelo nome do contato. */
export function personalize(value: string, c: Pick<Contact, 'wa_id' | 'label' | 'profile_name'>): string {
  return value.replaceAll('{nome}', displayName(c));
}

@Injectable()
export class DispatchService {
  constructor(
    private readonly db: Database,
    private readonly contacts: ContactsRepository,
  ) {}

  async create(input: { name?: string; payload: DispatchPayload; recipients: string[] }) {
    const max = config().DISPATCH_MAX_RECIPIENTS;
    const recipients = [...new Set(input.recipients)];
    if (recipients.length > max) {
      throw new BadRequestException(`no máximo ${max} destinatários por disparo (DISPATCH_MAX_RECIPIENTS)`);
    }
    const kind = 'text' in input.payload ? 'text' : 'template';
    const known = new Map((await this.contacts.getMany(recipients)).map((c) => [c.wa_id, c]));
    const skipped: Skipped[] = [];
    const accepted: string[] = [];
    for (const waId of recipients) {
      const reason = dispatchSkipReason(known.get(waId), kind);
      if (reason) skipped.push({ waId, reason });
      else accepted.push(waId);
    }
    if (!accepted.length) {
      throw new BadRequestException({ message: 'nenhum destinatário pode receber este disparo', skipped });
    }
    const id = await this.db.transaction(async (tx) => {
      const { rows } = await tx.query<{ id: string }>(
        'INSERT INTO dispatches (name, kind, payload) VALUES ($1, $2, $3) RETURNING id',
        [input.name ?? null, kind, JSON.stringify(input.payload)],
      );
      await tx.query(
        'INSERT INTO dispatch_items (dispatch_id, contact_wa_id) SELECT $1, unnest($2::text[])',
        [rows[0].id, accepted],
      );
      return rows[0].id;
    });
    return { id, kind, queued: accepted.length, skipped };
  }

  list(limit: number) {
    return this.db.query(
      `SELECT d.id, d.name, d.kind, d.status, d.created_at, d.finished_at,
              count(i.*)::int AS total,
              count(*) FILTER (WHERE i.status = 'pending')::int AS pending,
              count(*) FILTER (WHERE i.status IN ('sent', 'delivered', 'read'))::int AS sent,
              count(*) FILTER (WHERE i.status IN ('delivered', 'read'))::int AS delivered,
              count(*) FILTER (WHERE i.status = 'read')::int AS read,
              count(*) FILTER (WHERE i.status = 'failed')::int AS failed,
              count(*) FILTER (WHERE i.status = 'skipped')::int AS skipped
       FROM dispatches d LEFT JOIN dispatch_items i ON i.dispatch_id = d.id
       GROUP BY d.id ORDER BY d.id DESC LIMIT $1`,
      [limit],
    );
  }

  async get(id: string) {
    const d = await this.db.one<DispatchRow>('SELECT * FROM dispatches WHERE id = $1', [id]);
    if (!d) throw new NotFoundException('disparo não encontrado');
    const items = await this.db.query(
      `SELECT contact_wa_id AS "waId", status, wamid, error, attempts, updated_at AS "updatedAt"
       FROM dispatch_items WHERE dispatch_id = $1 ORDER BY id`,
      [id],
    );
    return { ...d, items };
  }

  async cancel(id: string) {
    return this.db.transaction(async (tx) => {
      const { rowCount } = await tx.query(
        `UPDATE dispatches SET status = 'canceled', finished_at = now() WHERE id = $1 AND status IN ('queued', 'running')`,
        [id],
      );
      if (!rowCount) throw new NotFoundException('disparo não encontrado ou já terminado');
      const r = await tx.query(
        `UPDATE dispatch_items SET status = 'skipped', error = 'disparo cancelado', updated_at = now()
         WHERE dispatch_id = $1 AND status = 'pending'`,
        [id],
      );
      return { id, canceledItems: r.rowCount ?? 0 };
    });
  }

  /** Atualiza o item a partir do status de entrega que chega pelo webhook. */
  async onStatus(wamid: string, status: string, error: string | null) {
    await this.db.execute(
      `UPDATE dispatch_items SET status = $2, error = COALESCE($3, error), updated_at = now()
       WHERE wamid = $1
         AND NOT (status = 'read' AND $2 IN ('sent', 'delivered'))
         AND NOT (status = 'delivered' AND $2 = 'sent')`,
      [wamid, status, error],
    );
  }
}
