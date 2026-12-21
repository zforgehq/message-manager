export type OwnerCommand =
  | { kind: 'help' }
  | { kind: 'summary'; who: string; hours: number }
  | { kind: 'report'; days: number }
  | { kind: 'pending' }
  | { kind: 'unknown'; raw: string };

export const HELP_TEXT = [
  '*Comandos do Message Manager*',
  '/resumo <número ou nome> [horas] — resumo da conversa (padrão: 24h)',
  '/relatorio [dias] — relatório de todas as conversas (padrão: 1 dia)',
  '/pendentes — conversas esperando sua resposta (7 dias)',
  '/ajuda — esta lista',
].join('\n');

const clampInt = (v: string | undefined, def: number, min: number, max: number) => {
  const n = v ? Number.parseInt(v, 10) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

/** Lê um comando mandado pelo dono. null se a mensagem não é comando (não começa com "/"). */
export function parseOwnerCommand(text: string | null): OwnerCommand | null {
  const t = text?.trim();
  if (!t?.startsWith('/')) return null;
  const [rawCmd, ...args] = t.split(/\s+/);
  const cmd = rawCmd.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
  switch (cmd) {
    case '/ajuda':
    case '/help':
      return { kind: 'help' };
    case '/resumo': {
      if (!args.length) return { kind: 'unknown', raw: t };
      const last = args.at(-1)!;
      const hasHours = args.length > 1 && /^\d{1,4}h?$/i.test(last);
      const who = (hasHours ? args.slice(0, -1) : args).join(' ');
      return { kind: 'summary', who, hours: clampInt(hasHours ? last.replace(/h$/i, '') : undefined, 24, 1, 24 * 30) };
    }
    case '/relatorio':
      return { kind: 'report', days: clampInt(args[0], 1, 1, 31) };
    case '/pendentes':
      return { kind: 'pending' };
    default:
      return { kind: 'unknown', raw: t };
  }
}
