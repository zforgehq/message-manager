import { z } from 'zod';

/** Normaliza um número para o formato wa_id do WhatsApp: só dígitos, com DDI. */
export function normalizeWaId(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

export const waIdSchema = z
  .string()
  .transform((v, ctx) => {
    const n = normalizeWaId(v);
    if (!n) {
      ctx.addIssue({ code: 'custom', message: 'número inválido: use DDI + DDD + número, ex.: 5534999998888' });
      return z.NEVER;
    }
    return n;
  });
