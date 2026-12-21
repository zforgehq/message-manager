import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../db/database.service';
import { Cipher } from '../common/crypto';

export const CIPHER = Symbol('CIPHER');

export interface StoredMessage {
  id: string;
  wamid: string | null;
  contact_wa_id: string;
  direction: 'in' | 'out';
  type: string;
  text: string | null;
  media_id: string | null;
  media_mime: string | null;
  status: string;
  error: string | null;
  origin: string | null;
  sent_at: Date;
}

type Row = Omit<StoredMessage, 'text'> & { body_enc: string | null };

export interface NewMessage {
  wamid: string | null;
  contactWaId: string;
  direction: 'in' | 'out';
  type: string;
  text: string | null;
  mediaId?: string | null;
  mediaMime?: string | null;
  status: string;
  error?: string | null;
  origin?: string | null;
  sentAt: Date;
}

@Injectable()
export class MessagesRepository {
  constructor(
    private readonly db: Database,
    @Inject(CIPHER) private readonly cipher: Cipher,
  ) {}

  private open(r: Row): StoredMessage {
    const { body_enc, ...rest } = r;
    return { ...rest, text: this.cipher.decrypt(body_enc) };
  }

  /** Grava a mensagem. Devolve null se o wamid já existia (webhook repetido pela Meta). */
  async insert(m: NewMessage): Promise<StoredMessage | null> {
    const row = await this.db.one<Row>(
      `INSERT INTO messages (wamid, contact_wa_id, direction, type, body_enc, media_id, media_mime, status, error, origin, sent_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (wamid) DO NOTHING RETURNING *`,
      [m.wamid, m.contactWaId, m.direction, m.type, this.cipher.encrypt(m.text), m.mediaId ?? null, m.mediaMime ?? null,
        m.status, m.error ?? null, m.origin ?? null, m.sentAt],
    );
    return row ? this.open(row) : null;
  }

  /** Atualiza o status de entrega de uma mensagem enviada (nunca volta de "read" para "delivered"). */
  async updateStatus(wamid: string, status: string, error: string | null): Promise<void> {
    await this.db.execute(
      `UPDATE messages SET status = $2, error = COALESCE($3, error)
       WHERE wamid = $1 AND direction = 'out'
         AND NOT (status = 'read' AND $2 IN ('sent', 'delivered'))
         AND NOT (status = 'delivered' AND $2 = 'sent')`,
      [wamid, status, error],
    );
  }

  async list(waId: string, opts: { limit: number; before?: Date; since?: Date; until?: Date }): Promise<StoredMessage[]> {
    const rows = await this.db.query<Row>(
      `SELECT * FROM (
         SELECT * FROM messages
         WHERE contact_wa_id = $1
           AND ($2::timestamptz IS NULL OR sent_at < $2)
           AND ($3::timestamptz IS NULL OR sent_at >= $3)
           AND ($4::timestamptz IS NULL OR sent_at < $4)
         ORDER BY sent_at DESC, id DESC LIMIT $5
       ) t ORDER BY sent_at ASC, id ASC`,
      [waId, opts.before ?? null, opts.since ?? null, opts.until ?? null, opts.limit],
    );
    return rows.map((r) => this.open(r));
  }

  /** Todas as mensagens do período, de todos os contatos (ou só dos informados), em ordem. */
  async inPeriod(from: Date, to: Date, waIds?: string[]): Promise<StoredMessage[]> {
    const rows = await this.db.query<Row>(
      `SELECT * FROM messages
       WHERE sent_at >= $1 AND sent_at < $2 AND ($3::text[] IS NULL OR contact_wa_id = ANY($3::text[]))
       ORDER BY contact_wa_id, sent_at, id`,
      [from, to, waIds?.length ? waIds : null],
    );
    return rows.map((r) => this.open(r));
  }

  async lastInbound(waId: string): Promise<StoredMessage | null> {
    const row = await this.db.one<Row>(
      `SELECT * FROM messages WHERE contact_wa_id = $1 AND direction = 'in' ORDER BY sent_at DESC, id DESC LIMIT 1`,
      [waId],
    );
    return row ? this.open(row) : null;
  }
}
