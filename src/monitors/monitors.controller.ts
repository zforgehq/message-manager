import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { waIdSchema } from '../common/phone';
import { parse } from '../common/zod';
import { ContactsRepository } from '../messages/contacts.repository';
import { actionOf, actionSchema, Monitor, triggerTypes, validRegex } from './monitor.rules';
import { MonitorInput, MonitorsRepository } from './monitors.repository';

const monitorBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    enabled: z.boolean().default(true),
    /** Sem contato, o monitor vale para todas as conversas. */
    contactWaId: waIdSchema.nullable().default(null),
    trigger: z.discriminatedUnion('type', [
      z.object({ type: z.literal('any') }),
      /** Palavras ou expressões separadas por vírgula; ignora maiúsculas e acentos. */
      z.object({ type: z.literal('keyword'), value: z.string().trim().min(1).max(500) }),
      z.object({ type: z.literal('regex'), value: z.string().min(1).max(300).refine(validRegex, 'expressão regular inválida') }),
      /** Conversa sem resposta sua há N minutos. */
      z.object({ type: z.literal('silence'), minutes: z.number().int().min(1).max(60 * 24 * 7) }),
    ]),
    action: actionSchema,
    /** Depois de disparar, espera N minutos antes de disparar de novo. */
    cooldownMinutes: z.number().int().min(0).max(60 * 24 * 30).default(0),
  })
  .refine((b) => !(b.trigger.type === 'silence' && b.action.type === 'reply'), {
    message: 'monitor de silêncio não pode responder sozinho ao contato fora da conversa; use notify, summary ou webhook',
    path: ['action'],
  });

const idParam = z.string().regex(/^\d+$/, 'id inválido');

function toInput(b: z.infer<typeof monitorBody>): MonitorInput {
  return {
    name: b.name, enabled: b.enabled, contactWaId: b.contactWaId,
    triggerType: b.trigger.type,
    triggerValue: 'value' in b.trigger ? b.trigger.value : null,
    silenceMinutes: b.trigger.type === 'silence' ? b.trigger.minutes : null,
    action: b.action, cooldownMinutes: b.cooldownMinutes,
  };
}

export function presentMonitor(m: Monitor) {
  const trigger = m.trigger_type === 'silence'
    ? { type: m.trigger_type, minutes: m.silence_minutes }
    : m.trigger_type === 'any' ? { type: m.trigger_type } : { type: m.trigger_type, value: m.trigger_value };
  return {
    id: m.id, name: m.name, enabled: m.enabled, contactWaId: m.contact_wa_id, trigger, action: actionOf(m),
    cooldownMinutes: m.cooldown_minutes, lastFiredAt: m.last_fired_at, createdAt: m.created_at,
  };
}

@Controller('monitors')
export class MonitorsController {
  constructor(
    private readonly repo: MonitorsRepository,
    private readonly contacts: ContactsRepository,
  ) {}

  @Get()
  async list() {
    return (await this.repo.list()).map(presentMonitor);
  }

  @Post()
  async create(@Body() body: unknown) {
    const input = toInput(parse(monitorBody, body));
    await this.checkContact(input.contactWaId);
    return presentMonitor(await this.repo.create(input));
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return presentMonitor(await this.repo.get(parse(idParam, id)));
  }

  @Put(':id')
  async replace(@Param('id') id: string, @Body() body: unknown) {
    const input = toInput(parse(monitorBody, body));
    await this.checkContact(input.contactWaId);
    return presentMonitor(await this.repo.replace(parse(idParam, id), input));
  }

  @Post(':id/enable')
  async enable(@Param('id') id: string) {
    return presentMonitor(await this.repo.setEnabled(parse(idParam, id), true));
  }

  @Post(':id/disable')
  async disable(@Param('id') id: string) {
    return presentMonitor(await this.repo.setEnabled(parse(idParam, id), false));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string) {
    await this.repo.delete(parse(idParam, id));
  }

  @Get(':id/runs')
  runs(@Param('id') id: string, @Query('limit') limit?: string) {
    return this.repo.runs(parse(idParam, id), parse(z.coerce.number().int().min(1).max(500).default(50), limit));
  }

  private async checkContact(waId: string | null) {
    if (waId && !(await this.contacts.get(waId))) {
      throw new BadRequestException('contato não encontrado: cadastre-o em POST /contacts ou espere ele mandar mensagem');
    }
  }
}
