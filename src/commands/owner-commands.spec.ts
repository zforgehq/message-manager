import { parseOwnerCommand } from './owner-commands';

describe('parseOwnerCommand', () => {
  it('ignora o que não é comando', () => {
    expect(parseOwnerCommand('oi')).toBeNull();
    expect(parseOwnerCommand(null)).toBeNull();
  });

  it.each([
    ['/ajuda', { kind: 'help' }],
    ['/resumo Ana Paula', { kind: 'summary', who: 'Ana Paula', hours: 24 }],
    ['/resumo Ana 48', { kind: 'summary', who: 'Ana', hours: 48 }],
    ['/resumo 5534999998888 12h', { kind: 'summary', who: '5534999998888', hours: 12 }],
    ['/resumo 5534999998888', { kind: 'summary', who: '5534999998888', hours: 24 }],
    ['/relatório 7', { kind: 'report', days: 7 }],
    ['/relatorio', { kind: 'report', days: 1 }],
    ['/relatorio 999', { kind: 'report', days: 31 }],
    ['/pendentes', { kind: 'pending' }],
    ['/resumo', { kind: 'unknown', raw: '/resumo' }],
    ['/xyz', { kind: 'unknown', raw: '/xyz' }],
  ])('%s', (text, expected) => expect(parseOwnerCommand(text)).toEqual(expected));
});
