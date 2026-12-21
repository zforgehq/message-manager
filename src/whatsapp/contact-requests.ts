import { normalize } from '../monitors/monitor.rules';

export type ContactRequest = 'opt_out' | 'opt_in' | 'delete_data';

const OPT_OUT = new Set(['parar', 'pare', 'sair', 'stop', 'cancelar', 'descadastrar', 'nao quero mais receber']);
const OPT_IN = new Set(['voltar', 'quero receber', 'start']);
const DELETE = new Set(['excluir meus dados', 'apagar meus dados', 'deletar meus dados']);

export const REPLIES: Record<ContactRequest, string> = {
  opt_out: 'Pronto, você não vai mais receber mensagens iniciadas por este número. Para voltar, responda VOLTAR.',
  opt_in: 'Pronto, você voltou a receber mensagens deste número. Para sair, responda PARAR.',
  delete_data: 'Pronto: suas conversas e dados de contato foram excluídos deste sistema.',
};

/** Pedidos do titular que a política de privacidade promete atender pelo próprio WhatsApp. */
export function classifyContactRequest(text: string | null): ContactRequest | null {
  if (!text) return null;
  const t = normalize(text).replace(/[.!?]+$/, '').trim();
  if (DELETE.has(t)) return 'delete_data';
  if (OPT_OUT.has(t)) return 'opt_out';
  if (OPT_IN.has(t)) return 'opt_in';
  return null;
}
