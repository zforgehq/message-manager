import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { HmacPublic } from '@zforgehq/tessera/nest';
import { Database } from '../db/database.service';

@HmacPublic()
@Controller('health')
export class HealthController {
  constructor(private readonly db: Database) {}

  @Get()
  async health() {
    try {
      await this.db.query('SELECT 1');
      return { ok: true };
    } catch {
      throw new ServiceUnavailableException({ ok: false });
    }
  }
}
