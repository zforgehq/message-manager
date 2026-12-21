import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { waIdSchema } from '../common/phone';
import { parse } from '../common/zod';
import { templateSchema } from '../messages/messages.controller';
import { DispatchService } from './dispatch.service';

const createBody = z
  .object({
    name: z.string().trim().max(120).optional(),
    /** Texto livre: só chega a quem está com a janela de 24h aberta. Aceita {nome}. */
    text: z.string().trim().min(1).max(4096).optional(),
    /** Template aprovado na Meta. Os bodyParams aceitam {nome}. */
    template: templateSchema.optional(),
    recipients: z.array(waIdSchema).min(1),
  })
  .refine((b) => (b.text === undefined) !== (b.template === undefined), 'informe text ou template (só um)');

const idParam = z.string().regex(/^\d+$/, 'id inválido');

@Controller('dispatches')
export class DispatchController {
  constructor(private readonly dispatches: DispatchService) {}

  /** Cria um disparo. Destinatários sem permissão voltam em "skipped" e não entram na fila. */
  @Post()
  create(@Body() body: unknown) {
    const b = parse(createBody, body);
    const payload = b.text !== undefined ? { text: b.text } : { template: b.template! };
    return this.dispatches.create({ name: b.name, payload, recipients: b.recipients });
  }

  @Get()
  list(@Query('limit') limit?: string) {
    return this.dispatches.list(parse(z.coerce.number().int().min(1).max(200).default(30), limit));
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.dispatches.get(parse(idParam, id));
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string) {
    return this.dispatches.cancel(parse(idParam, id));
  }
}
