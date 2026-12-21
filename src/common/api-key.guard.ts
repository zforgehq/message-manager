import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SetMetadata } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { config } from '../config';

export const PUBLIC_ROUTE = 'mm:public';
/** Marca uma rota como pública (sem x-api-key): webhook da Meta e health. */
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);

const digest = (v: string) => createHash('sha256').update(v).digest();

export function apiKeyMatches(received: string | undefined, expected: string): boolean {
  if (!received) return false;
  return timingSafeEqual(digest(received), digest(expected));
}

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const header = req.headers['x-api-key'];
    if (!apiKeyMatches(Array.isArray(header) ? header[0] : header, config().API_KEY)) {
      throw new UnauthorizedException('x-api-key ausente ou inválida');
    }
    return true;
  }
}
