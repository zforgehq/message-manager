import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { config } from './config';
import { createPool } from './db/database.service';
import { migrate } from './db/migrate';

async function bootstrap() {
  const c = config();
  const pool = createPool();
  try {
    await migrate(pool, undefined, (m) => Logger.log(m, 'Migração'));
  } finally {
    await pool.end();
  }

  // rawBody: o webhook da Meta é validado pelo HMAC do corpo exatamente como chegou.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Atrás de um proxy (Caddy, Railway, Render), o IP real vem no X-Forwarded-For.
  app.set('trust proxy', 1);
  app.use(helmet());
  app.useBodyParser('json', { limit: '2mb' });
  app.enableShutdownHooks();
  await app.listen(c.PORT, c.HOST);
  Logger.log(`ouvindo em http://${c.HOST}:${c.PORT}${c.WA_DRY_RUN ? ' (WA_DRY_RUN: nada é enviado ao WhatsApp)' : ''}`, 'Message Manager');
}

bootstrap().catch((e) => {
  Logger.error(e instanceof Error ? e.message : e, 'Message Manager');
  process.exit(1);
});
