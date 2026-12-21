import { z } from 'zod';

export const triggerTypes = ['any', 'keyword', 'regex', 'silence'] as const;

export const actionSchema = z.discriminatedUnion('type', [
  /** Responde ao contato (só funciona com a janela de 24h aberta, o que é o caso logo após a mensagem dele). Aceita {nome}. */
  z.object({ type: z.literal('reply'), text: z.string().trim().min(1).max(4096) }),
  /** Avisa você (OWNER_WA_ID). Sem text, manda o nome do monitor, o contato e a mensagem. */
  z.object({ type: z.literal('notify'), text: z.string().trim().max(1000).optional() }),
  /** Chama uma URL (ex.: webhook do n8n) com os dados do evento. */
  z.object({ type: z.literal('webhook'), url: z.string().url().refine((u) => /^https?:\/\//.test(u), 'use http ou https'), includeText: z.boolean().default(true) }),
  /** Gera o resumo das últimas N horas da conversa e manda para você. */
  z.object({ type: z.literal('summary'), hours: z.number().int().min(1).max(24 * 30).default(24) }),
]);
export type MonitorAction = z.infer<typeof actionSchema>;

export interface Monitor {
  id: string;
  name: string;
  enabled: boolean;
  contact_wa_id: string | null;
  trigger_type: (typeof triggerTypes)[number];
  trigger_value: string | null;
  silence_minutes: number | null;
  action_type: MonitorAction['type'];
  action_config: Record<string, unknown>;
  cooldown_minutes: number;
  last_fired_at: Date | null;
  created_at: Date;
}

export function actionOf(m: Monitor): MonitorAction {
  return actionSchema.parse({ ...m.action_config, type: m.action_type });
}

/** Minúsculas, sem acentos e com espaços simples, para comparar palavras-chave. */
export function normalize(s: string): string {
  return s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export function keywordsOf(value: string | null): string[] {
  return (value ?? '').split(',').map(normalize).filter(Boolean);
}

/** A mensagem recebida dispara o monitor? (gatilho "silence" é avaliado à parte, por tempo.) */
export function matchesMessage(m: Monitor, msg: { contactWaId: string; text: string | null }): boolean {
  if (!m.enabled) return false;
  if (m.contact_wa_id && m.contact_wa_id !== msg.contactWaId) return false;
  switch (m.trigger_type) {
    case 'any':
      return true;
    case 'keyword': {
      if (!msg.text) return false;
      const padded = ` ${normalize(msg.text).replace(/[^\p{L}\p{N} ]/gu, ' ')} `;
      return keywordsOf(m.trigger_value).some((k) => padded.includes(` ${k} `));
    }
    case 'regex':
      return !!msg.text && !!m.trigger_value && new RegExp(m.trigger_value, 'iu').test(msg.text);
    default:
      return false;
  }
}

export function inCooldown(m: Pick<Monitor, 'cooldown_minutes' | 'last_fired_at'>, now = Date.now()): boolean {
  return m.cooldown_minutes > 0 && !!m.last_fired_at && now - m.last_fired_at.getTime() < m.cooldown_minutes * 60_000;
}

export function validRegex(value: string): boolean {
  try {
    new RegExp(value, 'iu');
    return true;
  } catch {
    return false;
  }
}
