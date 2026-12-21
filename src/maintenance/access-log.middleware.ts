import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { Database } from '../db/database.service';

/** Registra cada acesso (IP, método, caminho sem query, status), como pede o Marco Civil. */
@Injectable()
export class AccessLogMiddleware implements NestMiddleware {
  private readonly log = new Logger('Acesso');

  constructor(private readonly db: Database) {}

  use(req: Request, res: Response, next: NextFunction) {
    res.on('finish', () => {
      const path = (req.originalUrl ?? req.url).split('?')[0].slice(0, 300);
      if (path === '/health') return;
      this.db
        .execute('INSERT INTO access_log (ip, method, path, status) VALUES ($1, $2, $3, $4)', [req.ip ?? null, req.method, path, res.statusCode])
        .catch((e: unknown) => this.log.warn(`não gravou acesso: ${e instanceof Error ? e.message : e}`));
    });
    next();
  }
}
