import { config } from '../config';

export function formatLocal(d: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: config().TZ_DISPLAY,
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(d);
}

export const HOUR = 60 * 60 * 1000;
export const WINDOW_MS = 24 * HOUR;
