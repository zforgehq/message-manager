import { Body, Controller, HttpException, Post } from '@nestjs/common';
import { z } from 'zod';
import { waIdSchema } from '../common/phone';
import { parse } from '../common/zod';
import { WhatsAppError } from '../whatsapp/whatsapp.client';
import { MessagesService } from './messages.service';

export const templateSchema = z.object({
  name: z.string().regex(/^[a-z0-9_]+$/, 'nome de template: minúsculas, números e _'),
  language: z.string().default('pt_BR'),
  bodyParams: z.array(z.string().min(1).max(1024)).max(20).optional(),
});

const sendBody = z
  .object({
    to: waIdSchema,
    text: z.string().trim().min(1).max(4096).optional(),
    template: templateSchema.optional(),
  })
  .refine((b) => (b.text === undefined) !== (b.template === undefined), 'informe text ou template (só um)');

export function rethrowWhatsApp(e: unknown): never {
  if (e instanceof WhatsAppError) {
    throw new HttpException({ message: `WhatsApp recusou: ${e.message}`, code: e.code }, e.windowClosed ? 400 : 502);
  }
  throw e;
}

@Controller('messages')
export class MessagesController {
  constructor(private readonly messages: MessagesService) {}

  /** Envia uma mensagem avulsa: texto (janela de 24h aberta) ou template aprovado. */
  @Post()
  async send(@Body() body: unknown) {
    const b = parse(sendBody, body);
    const content = b.text !== undefined ? { text: b.text } : { template: b.template! };
    const m = await this.messages.send(b.to, content, { origin: 'api' }).catch(rethrowWhatsApp);
    return { id: m.id, wamid: m.wamid, status: m.status, sentAt: m.sent_at };
  }
}
