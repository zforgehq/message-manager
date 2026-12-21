import { Controller, ForbiddenException, Get, HttpCode, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request, Response } from 'express';
import { HmacPublic } from '@zforgehq/tessera/nest';
import { config } from '../config';
import { InboundService } from './inbound.service';
import { verifyMetaSignature } from './signature';
import { parseWebhook } from './webhook.parser';

/** Endpoint que a Meta chama (configure a URL https://SEU_HOST/webhook no app da Meta). */
@HmacPublic()
@Controller('webhook')
export class WebhookController {
  constructor(private readonly inbound: InboundService) {}

  /** Verificação feita pela Meta ao cadastrar o webhook. */
  @Get()
  verify(
    @Res({ passthrough: true }) res: Response,
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ) {
    if (mode !== 'subscribe' || token !== config().WA_VERIFY_TOKEN || !challenge) {
      throw new ForbiddenException('token de verificação inválido');
    }
    res.type('text/plain');
    return challenge;
  }

  @Post()
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<Request>) {
    const sig = req.headers['x-hub-signature-256'];
    if (!verifyMetaSignature(req.rawBody, Array.isArray(sig) ? sig[0] : sig, config().WA_APP_SECRET)) {
      throw new UnauthorizedException('assinatura inválida');
    }
    await this.inbound.handle(parseWebhook(req.body, config().WA_PHONE_NUMBER_ID));
    return 'EVENT_RECEIVED';
  }
}
