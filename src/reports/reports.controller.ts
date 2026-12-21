import { Body, Controller, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { waIdSchema } from '../common/phone';
import { parse } from '../common/zod';
import { AI_PROVIDER_IDS } from '../config';

/** Escolha opcional de IA por pedido; sem ela, vale AI_PROVIDER e o modelo padrão do provedor. */
const aiChoice = {
  provider: z.enum(AI_PROVIDER_IDS).optional(),
  model: z.string().min(1).max(100).optional(),
};
import { ReportsService } from './reports.service';

const summaryBody = z.object({
  since: z.coerce.date().optional(),
  until: z.coerce.date().optional(),
  ...aiChoice,
}).default({});

const reportBody = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  waIds: z.array(waIdSchema).max(500).optional(),
  /** false: só estatísticas, sem chamar a IA. */
  ai: z.boolean().default(true),
  ...aiChoice,
}).default({ ai: true });

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  /** Resumo de uma conversa (padrão: últimos 7 dias). */
  @Post('conversations/:waId/summary')
  summary(@Param('waId') waId: string, @Body() body: unknown) {
    return this.reports.summarizeConversation(parse(waIdSchema, waId), parse(summaryBody, body ?? {}));
  }

  /** Relatório de todas as conversas do período (padrão: últimos 7 dias). */
  @Post()
  report(@Body() body: unknown) {
    return this.reports.periodReport(parse(reportBody, body ?? {}));
  }
}
