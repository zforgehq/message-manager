import { Injectable } from '@nestjs/common';
import { Database } from '../db/database.service';
import { WINDOW_MS } from '../common/time';

export interface Contact {
  wa_id: string;
  profile_name: string | null;
  label: string | null;
  opted_in: boolean;
  opted_out: boolean;
  last_inbound_at: Date | null;
  last_outbound_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** Janela de atendimento de 24h aberta: dá para mandar texto livre. */
export function windowOpen(c: Pick<Contact, 'last_inbound_at'> | null, now = Date.now()): boolean {
  return !!c?.last_inbound_at && now - c.last_inbound_at.getTime() < WINDOW_MS;
}

/**
 * Pode receber mensagem iniciada por nós (template ou disparo): não pediu para sair
 * e já falou com o número ou autorizou o contato (opt-in).
 */
export function canInitiate(c: Pick<Contact, 'opted_in' | 'opted_out' | 'last_inbound_at'> | null): boolean {
  return !!c && !c.opted_out && (c.opted_in || !!c.last_inbound_at);
}

export function displayName(c: Pick<Contact, 'wa_id' | 'label' | 'profile_name'>): string {
  return c.label || c.profile_name || `+${c.wa_id}`;
}

@Injectable()
export class ContactsRepository {
  constructor(private readonly db: Database) {}

  async touchInbound(waId: string, profileName: string | null, at: Date): Promise<void> {
    await this.db.execute(
      `INSERT INTO contacts (wa_id, profile_name, last_inbound_at) VALUES ($1, $2, $3)
       ON CONFLICT (wa_id) DO UPDATE SET
         profile_name = COALESCE(EXCLUDED.profile_name, contacts.profile_name),
         last_inbound_at = GREATEST(contacts.last_inbound_at, EXCLUDED.last_inbound_at),
         updated_at = now()`,
      [waId, profileName, at],
    );
  }

  async touchOutbound(waId: string, at: Date): Promise<void> {
    await this.db.execute(
      `UPDATE contacts SET last_outbound_at = GREATEST(last_outbound_at, $2), updated_at = now() WHERE wa_id = $1`,
      [waId, at],
    );
  }

  async ensure(waId: string): Promise<Contact> {
    await this.db.execute('INSERT INTO contacts (wa_id) VALUES ($1) ON CONFLICT DO NOTHING', [waId]);
    return (await this.get(waId))!;
  }

  get(waId: string): Promise<Contact | null> {
    return this.db.one<Contact>('SELECT * FROM contacts WHERE wa_id = $1', [waId]);
  }

  getMany(waIds: string[]): Promise<Contact[]> {
    return this.db.query<Contact>('SELECT * FROM contacts WHERE wa_id = ANY($1::text[])', [waIds]);
  }

  /** Procura por número (parcial), apelido ou nome de perfil. */
  search(term: string | undefined, limit: number, offset: number): Promise<Contact[]> {
    const q = term?.trim();
    if (!q) {
      return this.db.query<Contact>(
        `SELECT * FROM contacts ORDER BY GREATEST(last_inbound_at, last_outbound_at) DESC NULLS LAST LIMIT $1 OFFSET $2`,
        [limit, offset],
      );
    }
    return this.db.query<Contact>(
      `SELECT * FROM contacts
       WHERE wa_id LIKE '%' || $1 || '%' OR label ILIKE '%' || $1 || '%' OR profile_name ILIKE '%' || $1 || '%'
       ORDER BY GREATEST(last_inbound_at, last_outbound_at) DESC NULLS LAST LIMIT $2 OFFSET $3`,
      [q.replace(/[%_\\]/g, (m) => `\\${m}`), limit, offset],
    );
  }

  async update(waId: string, patch: { label?: string | null; optedIn?: boolean; optedOut?: boolean }): Promise<Contact | null> {
    return this.db.one<Contact>(
      `UPDATE contacts SET
         label = CASE WHEN $2 THEN $3 ELSE label END,
         opted_in = COALESCE($4, opted_in),
         opted_out = COALESCE($5, opted_out),
         updated_at = now()
       WHERE wa_id = $1 RETURNING *`,
      [waId, patch.label !== undefined, patch.label ?? null, patch.optedIn ?? null, patch.optedOut ?? null],
    );
  }

  /** Apaga o contato e, em cascata, mensagens, itens de disparo e monitores dele. */
  async delete(waId: string): Promise<boolean> {
    return (await this.db.execute('DELETE FROM contacts WHERE wa_id = $1', [waId])) > 0;
  }
}
