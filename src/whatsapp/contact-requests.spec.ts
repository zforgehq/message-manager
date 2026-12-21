import { classifyContactRequest } from './contact-requests';

describe('classifyContactRequest', () => {
  it.each([
    ['PARAR', 'opt_out'],
    ['  Sair. ', 'opt_out'],
    ['Não quero mais receber', 'opt_out'],
    ['voltar', 'opt_in'],
    ['Excluir meus dados', 'delete_data'],
    ['apagar meus dados!', 'delete_data'],
  ])('%s -> %s', (text, kind) => expect(classifyContactRequest(text)).toBe(kind));

  it.each(['não vou parar de falar disso', 'oi', '', null])('não confunde conversa comum: %s', (text) =>
    expect(classifyContactRequest(text)).toBeNull());
});
