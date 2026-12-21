import { BadRequestException } from '@nestjs/common';
import type { ZodType } from 'zod';

export function parse<T>(schema: ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path.length ? `${first.path.join('.')}: ` : '';
    throw new BadRequestException(`${where}${first?.message ?? 'dados inválidos'}`);
  }
  return r.data;
}
