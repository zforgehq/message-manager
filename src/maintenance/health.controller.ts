import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '../common/api-key.guard';
import { Database } from '../db/database.service';

@Public()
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
