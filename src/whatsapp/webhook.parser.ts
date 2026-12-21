/** Mensagem recebida, já normalizada a partir do webhook da Cloud API. */
export interface InboundMessage {
  wamid: string;
  from: string;
  profileName: string | null;
  timestamp: Date;
  type: string;
  /** Texto, legenda ou descrição legível do conteúdo (ex.: localização, botão). */
  text: string | null;
  mediaId: string | null;
  mediaMime: string | null;
}

export interface StatusUpdate {
  wamid: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  recipient: string;
  timestamp: Date;
  error: string | null;
}

export interface ParsedWebhook {
  messages: InboundMessage[];
  statuses: StatusUpdate[];
}

type Obj = Record<string, any>;
const MEDIA_TYPES = ['image', 'audio', 'video', 'document', 'sticker'] as const;
const STATUS = new Set(['sent', 'delivered', 'read', 'failed']);

function toDate(ts: unknown): Date {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : new Date();
}

function describe(m: Obj): Pick<InboundMessage, 'text' | 'mediaId' | 'mediaMime'> {
  const none = { mediaId: null, mediaMime: null };
  switch (m.type) {
    case 'text':
      return { text: m.text?.body ?? null, ...none };
    case 'button':
      return { text: m.button?.text ?? null, ...none };
    case 'interactive': {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      return { text: r?.title ?? null, ...none };
    }
    case 'location': {
      const l = m.location ?? {};
      const label = [l.name, l.address].filter(Boolean).join(' - ');
      return { text: `[localização${label ? `: ${label}` : ''} (${l.latitude}, ${l.longitude})]`, ...none };
    }
    case 'reaction':
      return { text: m.reaction?.emoji ? `[reação ${m.reaction.emoji}]` : '[reação removida]', ...none };
    case 'contacts':
      return { text: '[cartão de contato]', ...none };
    default:
      if ((MEDIA_TYPES as readonly string[]).includes(m.type)) {
        const media = m[m.type] ?? {};
        return { text: media.caption ?? media.filename ?? null, mediaId: media.id ?? null, mediaMime: media.mime_type ?? null };
      }
      return { text: null, ...none };
  }
}

/**
 * Extrai mensagens e status do corpo do webhook. Ignora eventos de outros números
 * (phone_number_id diferente do configurado) e campos que não são "messages".
 */
export function parseWebhook(body: unknown, phoneNumberId: string): ParsedWebhook {
  const out: ParsedWebhook = { messages: [], statuses: [] };
  const root = body as Obj;
  if (root?.object !== 'whatsapp_business_account' || !Array.isArray(root.entry)) return out;

  for (const entry of root.entry) {
    for (const change of entry?.changes ?? []) {
      if (change?.field !== 'messages') continue;
      const value = change.value ?? {};
      if (value.metadata?.phone_number_id !== phoneNumberId) continue;
      const names = new Map<string, string>();
      for (const c of value.contacts ?? []) if (c?.wa_id) names.set(c.wa_id, c.profile?.name ?? null);

      for (const m of value.messages ?? []) {
        if (!m?.id || !m?.from || m.type === 'unsupported' || m.type === 'system') continue;
        out.messages.push({
          wamid: m.id,
          from: String(m.from),
          profileName: names.get(m.from) ?? null,
          timestamp: toDate(m.timestamp),
          type: String(m.type),
          ...describe(m),
        });
      }
      for (const s of value.statuses ?? []) {
        if (!s?.id || !STATUS.has(s.status)) continue;
        const err = s.errors?.[0];
        out.statuses.push({
          wamid: s.id,
          status: s.status,
          recipient: String(s.recipient_id ?? ''),
          timestamp: toDate(s.timestamp),
          error: err ? `${err.code ?? ''} ${err.title ?? err.message ?? ''}`.trim() : null,
        });
      }
    }
  }
  return out;
}
