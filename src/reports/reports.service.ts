import { Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { AiChoice, AiService, AiUnavailableError } from '../ai/ai.service';
import { formatLocal } from '../common/time';
import { config } from '../config';
import { displayName, ContactsRepository } from '../messages/contacts.repository';
import { MessagesRepository } from '../messages/messages.repository';
import { conversationStats, ConversationStats, groupByContact, renderTranscript } from './transcript';

export const ConversationSummary = z.object({
  resumo: z.string().describe('O que aconteceu na conversa, em 2 a 6 frases'),
  assuntos: z.array(z.string()).describe('Assuntos tratados, curtos'),
  pendencias: z.array(z.string()).describe('O que ficou para o dono responder, fazer ou decidir; vazio se nada'),
  sentimento: z.enum(['positivo', 'neutro', 'negativo', 'misto']),
  urgente: z.boolean().describe('true se há algo que precise de resposta do dono logo'),
});
export type ConversationSummary = z.infer<typeof ConversationSummary>;

export const PeriodReport = z.object({
  visaoGeral: z.string().describe('Panorama do período em um parágrafo'),
  conversas: z.array(z.object({
    contato: z.string(),
    resumo: z.string(),
    pendencias: z.array(z.string()),
  })).describe('Uma entrada por conversa relevante, da mais para a menos importante'),
  alertas: z.array(z.string()).describe('Riscos, reclamações, urgências ou mensagens suspeitas; vazio se nada'),
});
export type PeriodReport = z.infer<typeof PeriodReport>;

const DAY = 24 * 60 * 60 * 1000;

export interface ConversationSummaryResult {
  waId: string;
  contact: string;
  since: Date;
  until: Date;
  messages: number;
  stats: ConversationStats;
  summary: ConversationSummary;
  /** Provedor e modelo que geraram o resumo. */
  generatedBy: { provider: string; model: string };
}

export interface PeriodReportResult {
  from: Date;
  to: Date;
  totals: { conversations: number; inbound: number; outbound: number; failed: number; awaitingReply: number };
  conversations: (ConversationStats & { contact: string })[];
  ai: PeriodReport | null;
  /** Provedor e modelo que geraram a parte de IA; null sem IA. */
  generatedBy: { provider: string; model: string } | null;
  /** Por que a análise da IA não saiu, quando foi pedida e falhou. As contagens valem mesmo assim. */
  aiError: string | null;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly contacts: ContactsRepository,
    private readonly messages: MessagesRepository,
    private readonly ai: AiService,
  ) {}

  async summarizeConversation(waId: string, opts: { since?: Date; until?: Date } & AiChoice = {}): Promise<ConversationSummaryResult> {
    const contact = await this.contacts.get(waId);
    if (!contact) throw new NotFoundException('contato não encontrado');
    const until = opts.until ?? new Date();
    const since = opts.since ?? new Date(until.getTime() - 7 * DAY);
    const msgs = await this.messages.list(waId, { since, until, limit: 20_000 });
    if (!msgs.length) throw new NotFoundException('nenhuma mensagem com esse contato no período');
    const name = displayName(contact);
    const r = await this.ai.structured(
      'summary',
      ConversationSummary,
      `Resuma a conversa com ${name} entre ${formatLocal(since)} e ${formatLocal(until)}.`,
      renderTranscript(name, msgs, formatLocal),
      { provider: opts.provider, model: opts.model },
    );
    return {
      waId, contact: name, since, until, messages: msgs.length, stats: conversationStats(waId, msgs),
      summary: r.data, generatedBy: { provider: r.provider, model: r.model },
    };
  }

  async periodReport(opts: { from?: Date; to?: Date; waIds?: string[]; ai: boolean } & AiChoice): Promise<PeriodReportResult> {
    const to = opts.to ?? new Date();
    const from = opts.from ?? new Date(to.getTime() - 7 * DAY);
    const owner = config().OWNER_WA_ID;
    // A conversa com o dono (comandos e avisos) não entra no relatório.
    const msgs = (await this.messages.inPeriod(from, to, opts.waIds)).filter((m) => m.contact_wa_id !== owner);
    const byContact = groupByContact(msgs);
    const contacts = new Map((await this.contacts.getMany([...byContact.keys()])).map((c) => [c.wa_id, c]));
    const name = (waId: string) => (contacts.get(waId) ? displayName(contacts.get(waId)!) : `+${waId}`);

    const conversations = [...byContact.entries()]
      .map(([waId, list]) => ({ ...conversationStats(waId, list), contact: name(waId) }))
      .sort((a, b) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0));
    const totals = conversations.reduce(
      (t, c) => ({
        conversations: t.conversations + 1, inbound: t.inbound + c.inbound, outbound: t.outbound + c.outbound,
        failed: t.failed + c.failed, awaitingReply: t.awaitingReply + (c.awaitingReply ? 1 : 0),
      }),
      { conversations: 0, inbound: 0, outbound: 0, failed: 0, awaitingReply: 0 },
    );

    let ai: PeriodReport | null = null;
    let generatedBy: PeriodReportResult['generatedBy'] = null;
    let aiError: string | null = null;
    if (opts.ai && msgs.length) {
      const material = conversations
        .map((c) => `## ${c.contact} (+${c.waId})\n${renderTranscript(c.contact, byContact.get(c.waId)!, formatLocal)}`)
        .join('\n\n');
      try {
        const r = await this.ai.structured(
          'report',
          PeriodReport,
          `Faça o relatório das conversas entre ${formatLocal(from)} e ${formatLocal(to)}: ${totals.conversations} conversas, ${totals.inbound} mensagens recebidas e ${totals.outbound} enviadas.`,
          material,
          { provider: opts.provider, model: opts.model },
        );
        ai = r.data;
        generatedBy = { provider: r.provider, model: r.model };
      } catch (e) {
        // Sem IA o relatório sai só com as contagens, que não dependem dela.
        if (!(e instanceof AiUnavailableError)) throw e;
        aiError = e.message;
      }
    }
    return { from, to, totals, conversations, ai, generatedBy, aiError };
  }
}

/** Texto curto para mandar pelo WhatsApp. */
export function summaryToText(r: ConversationSummaryResult): string {
  const s = r.summary;
  const lines = [`*Resumo: ${r.contact}*${s.urgente ? ' ⚠️ urgente' : ''}`, `${formatLocal(r.since)} a ${formatLocal(r.until)} · ${r.messages} mensagens`, '', s.resumo];
  if (s.pendencias.length) lines.push('', '*Pendências*', ...s.pendencias.map((p) => `• ${p}`));
  return lines.join('\n');
}

export function reportToText(r: PeriodReportResult): string {
  const t = r.totals;
  const lines = [
    `*Relatório* ${formatLocal(r.from)} a ${formatLocal(r.to)}`,
    `${t.conversations} conversas · ${t.inbound} recebidas · ${t.outbound} enviadas · ${t.awaitingReply} aguardando resposta`,
  ];
  if (r.ai) {
    lines.push('', r.ai.visaoGeral);
    const pend = r.ai.conversas.filter((c) => c.pendencias.length);
    if (pend.length) lines.push('', '*Pendências*', ...pend.flatMap((c) => c.pendencias.map((p) => `• ${c.contato}: ${p}`)));
    if (r.ai.alertas.length) lines.push('', '*Alertas*', ...r.ai.alertas.map((a) => `• ${a}`));
  } else {
    const waiting = r.conversations.filter((c) => c.awaitingReply).slice(0, 15);
    if (waiting.length) lines.push('', '*Aguardando resposta*', ...waiting.map((c) => `• ${c.contact}`));
    if (r.aiError) lines.push('', `_Sem análise da IA: ${r.aiError}._`);
  }
  return lines.join('\n');
}
