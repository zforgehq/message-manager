import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { waIdSchema } from '../common/phone';
import { parse } from '../common/zod';
import { canInitiate, Contact, ContactsRepository, windowOpen } from '../messages/contacts.repository';
import { MessagesRepository } from '../messages/messages.repository';

const listQuery = z.object({
  search: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const createBody = z.object({
  waId: waIdSchema,
  label: z.string().trim().max(100).optional(),
  /** Marque true só se a pessoa autorizou receber mensagens suas. */
  optedIn: z.boolean().default(false),
});

const patchBody = z.object({
  label: z.string().trim().max(100).nullable().optional(),
  optedIn: z.boolean().optional(),
  optedOut: z.boolean().optional(),
});

const messagesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(100),
  before: z.coerce.date().optional(),
});

export function presentContact(c: Contact) {
  return {
    waId: c.wa_id,
    profileName: c.profile_name,
    label: c.label,
    optedIn: c.opted_in,
    optedOut: c.opted_out,
    windowOpen: windowOpen(c),
    canInitiate: canInitiate(c),
    lastInboundAt: c.last_inbound_at,
    lastOutboundAt: c.last_outbound_at,
    createdAt: c.created_at,
  };
}

@Controller('contacts')
export class ContactsController {
  constructor(
    private readonly contacts: ContactsRepository,
    private readonly messages: MessagesRepository,
  ) {}

  @Get()
  async list(@Query() q: unknown) {
    const { search, limit, offset } = parse(listQuery, q);
    return (await this.contacts.search(search, limit, offset)).map(presentContact);
  }

  @Post()
  async create(@Body() body: unknown) {
    const b = parse(createBody, body);
    await this.contacts.ensure(b.waId);
    const c = await this.contacts.update(b.waId, { label: b.label, optedIn: b.optedIn || undefined });
    return presentContact(c!);
  }

  @Get(':waId')
  async get(@Param('waId') waId: string) {
    const c = await this.contacts.get(parse(waIdSchema, waId));
    if (!c) throw new NotFoundException('contato não encontrado');
    return presentContact(c);
  }

  @Patch(':waId')
  async update(@Param('waId') waId: string, @Body() body: unknown) {
    const c = await this.contacts.update(parse(waIdSchema, waId), parse(patchBody, body));
    if (!c) throw new NotFoundException('contato não encontrado');
    return presentContact(c);
  }

  /** Exclusão de dados a pedido do titular: apaga contato, conversas e itens de disparo. */
  @Delete(':waId')
  @HttpCode(204)
  async remove(@Param('waId') waId: string) {
    if (!(await this.contacts.delete(parse(waIdSchema, waId)))) throw new NotFoundException('contato não encontrado');
  }

  @Get(':waId/messages')
  async messagesOf(@Param('waId') waId: string, @Query() q: unknown) {
    const { limit, before } = parse(messagesQuery, q);
    const rows = await this.messages.list(parse(waIdSchema, waId), { limit, before });
    return rows.map((m) => ({
      id: m.id, wamid: m.wamid, direction: m.direction, type: m.type, text: m.text,
      mediaId: m.media_id, mediaMime: m.media_mime, status: m.status, error: m.error, origin: m.origin, sentAt: m.sent_at,
    }));
  }
}
