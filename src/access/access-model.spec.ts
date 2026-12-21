import { createMemoryAccessModel, TesseraAccessService } from '@zforgehq/tessera';
import { createAccessModel } from './access-model';
import { accessEntity, KEY_ID_PREFIX } from './access-entity';

function fakeDb(rows: Record<string, unknown>[] = []) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const db = {
    one: jest.fn(async (sql: string, params: unknown[]) => { calls.push({ sql, params }); return sql.includes('count(*)') ? { total: String(rows.length) } : rows[0] ?? null; }),
    query: jest.fn(async (sql: string, params: unknown[]) => { calls.push({ sql, params }); return rows; }),
    execute: jest.fn(async (sql: string, params: unknown[]) => { calls.push({ sql, params }); return 1; }),
  };
  return { db, calls };
}

describe('modelo de acessos em Postgres', () => {
  it('monta consultas parametrizadas, com IS NULL e busca escapada', async () => {
    const { db, calls } = fakeDb([{ id: 'a' }]);
    const model = createAccessModel(db as never);
    await model.findOne({ where: { key_id: 'mm_1', expires_at: null } });
    expect(calls[0]).toEqual({ sql: 'SELECT * FROM api_accesses WHERE "key_id" = $1 AND "expires_at" IS NULL LIMIT 1', params: ['mm_1'] });

    const page = await model.findMany({ where: { active: true }, search: { term: '50%_n8n', columns: ['name'] }, limit: 20, offset: 40 });
    expect(page.total).toBe(1);
    expect(calls[1].sql).toBe('SELECT * FROM api_accesses WHERE "active" = $1 AND ("name" ILIKE $2) ORDER BY "created_at" DESC, "id" LIMIT 20 OFFSET 40');
    expect(calls[1].params).toEqual([true, '%50\\%\\_n8n%']);
  });

  it('insere, atualiza e remove só colunas conhecidas', async () => {
    const { db, calls } = fakeDb();
    const model = createAccessModel(db as never);
    await model.insert({ id: '1', name: 'n8n', key_id: 'k' });
    await model.update({ where: { id: '1' } }, { active: false });
    await model.remove({ where: { id: '1' } });
    expect(calls.map((c) => [c.sql, c.params])).toEqual([
      ['INSERT INTO api_accesses ("id", "name", "key_id") VALUES ($1, $2, $3)', ['1', 'n8n', 'k']],
      ['UPDATE api_accesses SET "active" = $1 WHERE "id" = $2', [false, '1']],
      ['DELETE FROM api_accesses WHERE "id" = $1', ['1']],
    ]);
    await expect(model.insert({ 'x"; DROP TABLE contacts; --': 1 })).rejects.toThrow(/não permitida/);
  });

  it('entidade gera keyId com prefixo, cifra o segredo e devolve o principal', async () => {
    const entity = { ...accessEntity({} as never), model: createMemoryAccessModel() };
    const access = new TesseraAccessService({ entity, secretCipher: { key: 'c'.repeat(64) } });
    const issued = await access.create({ values: { name: 'n8n' } });
    expect(issued.access.keyId).toMatch(new RegExp(`^${KEY_ID_PREFIX}[0-9a-f]{16}$`));
    expect(issued.secretKey).toMatch(/^[0-9a-f]{64}$/);
    const cred = await access.findCredential(issued.access.keyId);
    expect(cred?.secret).toBeDefined();
    expect(cred?.principal).toEqual({ accessId: issued.access.id, keyId: issued.access.keyId, name: 'n8n' });
    await access.setActive(issued.access.id, false);
    expect(await access.findCredential(issued.access.keyId)).toBeNull();
  });
});
