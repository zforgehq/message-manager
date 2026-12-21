import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { config } from '../config';
import { Database } from '../db/database.service';

const SIX_HOURS = 6 * 60 * 60 * 1000;

/**
 * Cumpre os prazos da política de privacidade: apaga conversas sem mensagens há
 * RETENTION_DAYS dias e registros de acesso com mais de ACCESS_LOG_DAYS dias.
 */
@Injectable()
export class MaintenanceService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Retenção');
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly db: Database) {}

  onModuleInit() {
    if (!config().MAINTENANCE_ENABLED) return;
    setTimeout(() => void this.run(), 30_000);
    this.timer = setInterval(() => void this.run(), SIX_HOURS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async run(): Promise<{ contacts: number; accessLogs: number }> {
    const c = config();
    try {
      const owner = c.OWNER_WA_ID ?? null;
      // Contatos com opt-in cadastrado e sem conversa ficam; conversas antigas saem.
      const contacts = await this.db.execute(
        `DELETE FROM contacts
         WHERE GREATEST(last_inbound_at, last_outbound_at) < now() - make_interval(days => $1)
           AND ($2::text IS NULL OR wa_id <> $2)`,
        [c.RETENTION_DAYS, owner],
      );
      const ownerMsgs = owner
        ? await this.db.execute(`DELETE FROM messages WHERE contact_wa_id = $1 AND sent_at < now() - make_interval(days => $2)`, [owner, c.RETENTION_DAYS])
        : 0;
      const accessLogs = await this.db.execute(
        `DELETE FROM access_log WHERE created_at < now() - make_interval(days => $1)`,
        [c.ACCESS_LOG_DAYS],
      );
      if (contacts || ownerMsgs || accessLogs) {
        this.log.log(`apagados: ${contacts} conversas antigas, ${ownerMsgs} mensagens antigas do dono, ${accessLogs} registros de acesso`);
      }
      return { contacts, accessLogs };
    } catch (e) {
      this.log.error(`falha na limpeza: ${e instanceof Error ? e.message : e}`);
      return { contacts: 0, accessLogs: 0 };
    }
  }
}
