import { normalizeWaId } from './phone';

describe('normalizeWaId', () => {
  it.each([
    ['+55 (34) 99999-8888', '5534999998888'],
    ['5534999998888', '5534999998888'],
    ['1 650 555 1234', '16505551234'],
  ])('%s -> %s', (input, out) => expect(normalizeWaId(input)).toBe(out));

  it.each(['123', 'abc', '1234567890123456'])('recusa %s', (input) => expect(normalizeWaId(input)).toBeNull());
});
