import type { AccessEntityModel, AccessFindManyQuery, AccessRow, AccessWhere } from '@zforgehq/tessera';
import type { Database } from '../db/database.service';

const TABLE = 'api_accesses';
const COLUMNS = new Set([
  'id', 'name', 'description', 'key_id', 'secret_encrypted', 'active', 'expires_at', 'last_used_at', 'created_at', 'updated_at',
]);

/** Nome de coluna validado contra a lista (os nomes vêm da Tessera, nunca de quem chama a API). */
function col(name: string): string {
  if (!COLUMNS.has(name)) throw new Error(`${TABLE}: coluna não permitida '${name}'`);
  return `"${name}"`;
}

function whereSql(where: AccessWhere, params: unknown[]): string {
  const parts = Object.entries(where).map(([name, value]) => {
    if (value === null) return `${col(name)} IS NULL`;
    params.push(value);
    return `${col(name)} = $${params.length}`;
  });
  return parts.length ? parts.join(' AND ') : 'TRUE';
}

/** Entidade de acessos da Tessera sobre a tabela api_accesses (Postgres, SQL direto). */
export function createAccessModel(db: Database): Required<AccessEntityModel> {
  return {
    async findOne({ where }) {
      const params: unknown[] = [];
      return db.one<AccessRow>(`SELECT * FROM ${TABLE} WHERE ${whereSql(where, params)} LIMIT 1`, params);
    },

    async findMany(query: AccessFindManyQuery) {
      const params: unknown[] = [];
      const conditions = [whereSql(query.where, params)];
      if (query.search?.columns.length) {
        params.push(`%${query.search.term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
        conditions.push(`(${query.search.columns.map((c) => `${col(c)} ILIKE $${params.length}`).join(' OR ')})`);
      }
      const where = conditions.join(' AND ');
      const order = query.orderBy
        ? `ORDER BY ${col(query.orderBy.column)} ${query.orderBy.direction === 'asc' ? 'ASC' : 'DESC'}, "id"`
        : 'ORDER BY "created_at" DESC, "id"';
      const [rows, counted] = await Promise.all([
        db.query<AccessRow>(`SELECT * FROM ${TABLE} WHERE ${where} ${order} LIMIT ${Number(query.limit)} OFFSET ${Number(query.offset)}`, params),
        db.one<{ total: string }>(`SELECT count(*) AS total FROM ${TABLE} WHERE ${where}`, params),
      ]);
      return { rows, total: Number(counted?.total ?? 0) };
    },

    async insert(values) {
      const names = Object.keys(values);
      await db.execute(
        `INSERT INTO ${TABLE} (${names.map(col).join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
        names.map((n) => values[n]),
      );
    },

    async update({ where }, values) {
      const names = Object.keys(values);
      if (!names.length) return;
      const params: unknown[] = names.map((n) => values[n]);
      const sets = names.map((n, i) => `${col(n)} = $${i + 1}`).join(', ');
      await db.execute(`UPDATE ${TABLE} SET ${sets} WHERE ${whereSql(where, params)}`, params);
    },

    async remove({ where }) {
      const params: unknown[] = [];
      await db.execute(`DELETE FROM ${TABLE} WHERE ${whereSql(where, params)}`, params);
    },
  };
}
