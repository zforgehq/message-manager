import { Injectable, Logger } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { normalizeWaId } from '../common/phone';
import { ContactsRepository, displayName } from '../messages/contacts.repository';
import { NotifierService } from '../messages/notifier.service';
import { ReportsService, reportToText, summaryToText } from '../reports/reports.service';
import { HELP_TEXT, OwnerCommand } from './owner-commands';

const HOUR = 60 * 60 * 1000;

/** Executa comandos que o dono manda pelo próprio WhatsApp e responde por lá. */
@Injectable()
export class OwnerCommandsService {
  private readonly log = new Logger('Comandos');

  constructor(
    private readonly contacts: ContactsRepository,
    private readonly reports: ReportsService,
    private readonly notifier: NotifierService,
  ) {}

  async run(cmd: OwnerCommand): Promise<void> {
    let reply: string;
    try {
      reply = await this.answer(cmd);
    } catch (e) {
      reply = e instanceof HttpException ? `Não deu: ${e.message}` : 'Não deu para executar o comando agora.';
      if (!(e instanceof HttpException)) this.log.error(e instanceof Error ? e.stack ?? e.message : String(e));
    }
    await this.notifier.notifyOwner(reply, 'command');
  }

  private async answer(cmd: OwnerCommand): Promise<string> {
    switch (cmd.kind) {
      case 'help':
        return HELP_TEXT;
      case 'unknown':
        return `Comando não reconhecido: ${cmd.raw}\n\n${HELP_TEXT}`;
      case 'pending': {
        const r = await this.reports.periodReport({ ai: false, from: new Date(Date.now() - 7 * 24 * HOUR) });
        const waiting = r.conversations.filter((c) => c.awaitingReply);
        if (!waiting.length) return 'Nenhuma conversa esperando resposta nos últimos 7 dias. ✅';
        return ['*Esperando sua resposta*', ...waiting.map((c) => `• ${c.contact} (+${c.waId})`)].join('\n');
      }
      case 'report': {
        const r = await this.reports.periodReport({ ai: true, from: new Date(Date.now() - cmd.days * 24 * HOUR) });
        if (!r.totals.conversations) return `Nenhuma mensagem nos últimos ${cmd.days} dia(s).`;
        return reportToText(r);
      }
      case 'summary': {
        const asNumber = /^\+?[\d\s()-]+$/.test(cmd.who) ? normalizeWaId(cmd.who) : null;
        const matches = asNumber ? await this.contacts.search(asNumber, 5, 0) : await this.contacts.search(cmd.who, 5, 0);
        if (!matches.length) return `Não achei contato para "${cmd.who}".`;
        const exact = matches.find((c) => c.wa_id === asNumber);
        if (!exact && matches.length > 1) {
          return ['Achei mais de um contato; mande o número:', ...matches.map((c) => `• ${displayName(c)}: ${c.wa_id}`)].join('\n');
        }
        const target = exact ?? matches[0];
        const r = await this.reports.summarizeConversation(target.wa_id, { since: new Date(Date.now() - cmd.hours * HOUR) });
        return summaryToText(r);
      }
    }
  }
}
