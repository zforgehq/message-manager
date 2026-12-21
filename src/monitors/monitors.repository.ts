import { Injectable, NotFoundException } from '@nestjs/common';
import { Database } from '../db/database.service';
import { Monitor, MonitorAction } from './monitor.rules';

export interface MonitorInput {
  name: string;
  enabled: boolean;
  contactWaId: string | null;
  triggerType: Monitor['trigger_type'];
  triggerValue: string | null;
  silenceMinutes: number | null;
  action: MonitorAction;
  cooldownMinutes: number;
}

@Injectable()
export class MonitorsRepository {
  constructor(private readonly db: Database) {}

  list(): Promise<Monitor[]> {
    return this.db.query<Monitor>('SELECT * FROM monitors ORDER BY id');
  }

  async get(id: string): Promise<Monitor> {
    const m = await this.db.one<Monitor>('SELECT * FROM monitors WHERE id = $1', [id]);
    if (!m) throw new NotFoundException('monitor não encontrado');
    return m;
  }

  /** Monitores ligados que olham mensagens recebidas deste contato. */
  forInbound(waId: string): Promise<Monitor[]> {
    return this.db.query<Monitor>(
      `SELECT * FROM monitors WHERE enabled AND trigger_type <> 'silence' AND (contact_wa_id IS NULL OR contact_wa_id = $1) ORDER BY id`,
      [waId],
    );
  }

  silenceMonitors(): Promise<Monitor[]> {
    return this.db.query<Monitor>(`SELECT * FROM monitors WHERE enabled AND trigger_type = 'silence' ORDER BY id`);
  }

  async create(i: MonitorInput): Promise<Monitor> {
    const { type, ...cfg } = i.action;
    return (await this.db.one<Monitor>(
      `INSERT INTO monitors (name, enabled, contact_wa_id, trigger_type, trigger_value, silence_minutes, action_type, action_config, cooldown_minutes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [i.name, i.enabled, i.contactWaId, i.triggerType, i.triggerValue, i.silenceMinutes, type, JSON.stringify(cfg), i.cooldownMinutes],
    ))!;
  }

  async replace(id: string, i: MonitorInput): Promise<Monitor> {
    const { type, ...cfg } = i.action;
    const m = await this.db.one<Monitor>(
      `UPDATE monitors SET name = $2, enabled = $3, contact_wa_id = $4, trigger_type = $5, trigger_value = $6,
         silence_minutes = $7, action_type = $8, action_config = $9, cooldown_minutes = $10, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, i.name, i.enabled, i.contactWaId, i.triggerType, i.triggerValue, i.silenceMinutes, type, JSON.stringify(cfg), i.cooldownMinutes],
    );
    if (!m) throw new NotFoundException('monitor não encontrado');
    return m;
  }

  async setEnabled(id: string, enabled: boolean): Promise<Monitor> {
    const m = await this.db.one<Monitor>('UPDATE monitors SET enabled = $2, updated_at = now() WHERE id = $1 RETURNING *', [id, enabled]);
    if (!m) throw new NotFoundException('monitor não encontrado');
    return m;
  }

  async delete(id: string): Promise<void> {
    if (!(await this.db.execute('DELETE FROM monitors WHERE id = $1', [id]))) throw new NotFoundException('monitor não encontrado');
  }

  /** Reserva a execução (monitor + mensagem). false se já rodou para esta mensagem. */
  async claimRun(monitorId: string, messageId: string): Promise<string | null> {
    const r = await this.db.one<{ id: string }>(
      `INSERT INTO monitor_runs (monitor_id, message_id, status) VALUES ($1, $2, 'skipped')
       ON CONFLICT (monitor_id, message_id) DO NOTHING RETURNING id`,
      [monitorId, messageId],
    );
    return r?.id ?? null;
  }

  async finishRun(runId: string, monitorId: string, status: 'ok' | 'error' | 'skipped', detail: string | null) {
    await this.db.execute('UPDATE monitor_runs SET status = $2, detail = $3 WHERE id = $1', [runId, status, detail]);
    if (status === 'ok') await this.db.execute('UPDATE monitors SET last_fired_at = now() WHERE id = $1', [monitorId]);
  }

  runs(monitorId: string, limit: number) {
    return this.db.query(
      `SELECT r.id, r.status, r.detail, r.created_at AS "createdAt", m.contact_wa_id AS "waId", m.wamid
       FROM monitor_runs r LEFT JOIN messages m ON m.id = r.message_id
       WHERE r.monitor_id = $1 ORDER BY r.id DESC LIMIT $2`,
      [monitorId, limit],
    );
  }

  /**
   * Conversas cuja última mensagem é do contato, está sem resposta há mais de N minutos
   * e chegou depois que o monitor foi criado (pela hora de gravação: o horário da Meta vem só em segundos).
   */
  unanswered(m: Monitor, ownerWaId: string | null) {
    return this.db.query<{ id: string; contact_wa_id: string }>(
      `SELECT id, contact_wa_id FROM (
         SELECT DISTINCT ON (contact_wa_id) id, contact_wa_id, direction, sent_at, status, created_at
         FROM messages
         WHERE sent_at > now() - interval '7 days'
           AND ($1::text IS NULL OR contact_wa_id = $1)
           AND ($2::text IS NULL OR contact_wa_id <> $2)
           AND NOT (direction = 'out' AND status = 'failed')
         ORDER BY contact_wa_id, sent_at DESC, id DESC
       ) last
       WHERE direction = 'in' AND sent_at < now() - make_interval(mins => $3) AND created_at > $4
         AND NOT EXISTS (SELECT 1 FROM monitor_runs r WHERE r.monitor_id = $5 AND r.message_id = last.id)
       LIMIT 50`,
      [m.contact_wa_id, ownerWaId, m.silence_minutes ?? 60, m.created_at, m.id],
    );
  }
}
