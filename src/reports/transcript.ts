import type { StoredMessage } from '../messages/messages.repository';

const MEDIA_LABEL: Record<string, string> = {
  image: 'imagem', audio: 'áudio', video: 'vídeo', document: 'documento', sticker: 'figurinha', template: 'template',
};

export function messageLine(m: StoredMessage, contactName: string, fmt: (d: Date) => string): string {
  const who = m.direction === 'out' ? 'EU' : contactName;
  const media = MEDIA_LABEL[m.type] && m.type !== 'template' ? `[${MEDIA_LABEL[m.type]}] ` : '';
  const body = (m.text ?? '').replace(/\r?\n/g, ' ⏎ ').trim();
  const failed = m.status === 'failed' ? ' (não entregue)' : '';
  return `[${fmt(m.sent_at)}] ${who}: ${media}${body || (media ? '' : `[${m.type}]`)}${failed}`.trimEnd();
}

export function renderTranscript(contactName: string, messages: StoredMessage[], fmt: (d: Date) => string): string {
  return messages.map((m) => messageLine(m, contactName, fmt)).join('\n');
}

export interface ConversationStats {
  waId: string;
  inbound: number;
  outbound: number;
  failed: number;
  firstAt: Date | null;
  lastAt: Date | null;
  /** Média, em minutos, entre a primeira mensagem do contato e a primeira resposta enviada. */
  avgFirstResponseMinutes: number | null;
  /** A última mensagem do período é do contato e ainda não teve resposta. */
  awaitingReply: boolean;
}

/** Estatísticas de uma conversa. As mensagens devem estar em ordem cronológica. */
export function conversationStats(waId: string, messages: StoredMessage[]): ConversationStats {
  let inbound = 0, outbound = 0, failed = 0;
  let pendingSince: Date | null = null;
  const waits: number[] = [];
  for (const m of messages) {
    if (m.direction === 'in') {
      inbound++;
      pendingSince ??= m.sent_at;
    } else {
      outbound++;
      if (m.status === 'failed') failed++;
      if (pendingSince && m.status !== 'failed') {
        waits.push(m.sent_at.getTime() - pendingSince.getTime());
        pendingSince = null;
      }
    }
  }
  const avg = waits.length ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length / 60000) : null;
  return {
    waId, inbound, outbound, failed,
    firstAt: messages[0]?.sent_at ?? null,
    lastAt: messages.at(-1)?.sent_at ?? null,
    avgFirstResponseMinutes: avg,
    awaitingReply: messages.at(-1)?.direction === 'in',
  };
}

export function groupByContact(messages: StoredMessage[]): Map<string, StoredMessage[]> {
  const map = new Map<string, StoredMessage[]>();
  for (const m of messages) {
    const list = map.get(m.contact_wa_id);
    if (list) list.push(m);
    else map.set(m.contact_wa_id, [m]);
  }
  return map;
}
