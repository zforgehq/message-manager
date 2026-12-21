import { TesseraAccessError, TesseraAccessService } from '@zforgehq/tessera';
import { config } from '../config';
import { Database } from '../db/database.service';
import { migrate } from '../db/migrate';
import { accessEntity, ApiPrincipal } from './access-entity';

const HELP = `Acessos à API (Tessera)

  pnpm access create <nome> [--descricao "..."] [--expira 2027-12-31]
  pnpm access list
  pnpm access rotate <keyId>     troca o segredo, mantém o keyId
  pnpm access disable <keyId>
  pnpm access enable <keyId>
  pnpm access remove <keyId>

O segredo aparece só no create e no rotate: guarde na hora.`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

async function idOf(db: Database, keyId: string | undefined): Promise<string> {
  if (!keyId) throw new Error('informe o keyId');
  const row = await db.one<{ id: string }>('SELECT id FROM api_accesses WHERE key_id = $1', [keyId]);
  if (!row) throw new Error(`acesso ${keyId} não encontrado`);
  return row.id;
}

function printIssued(keyId: string, secretKey: string) {
  console.log(`\nkeyId:     ${keyId}\nsecretKey: ${secretKey}\n\nGuarde o secretKey agora: ele não é mostrado de novo.`);
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd || cmd === 'help' || cmd === '--help') {
    console.log(HELP);
    return;
  }
  const db = new Database();
  try {
    await migrate(db.pool, undefined, () => undefined);
    const access = new TesseraAccessService<ApiPrincipal>({
      entity: accessEntity(db),
      secretCipher: { key: config().HMAC_SECRET_CIPHER_KEY },
    });
    switch (cmd) {
      case 'create': {
        const name = args[0];
        if (!name || name.startsWith('--')) throw new Error('informe o nome: pnpm access create <nome>');
        const issued = await access.create({
          values: { name, description: flag(args, 'descricao') ?? null },
          expiresAt: flag(args, 'expira') ?? null,
        });
        console.log(`acesso "${name}" criado`);
        printIssued(issued.access.keyId, issued.secretKey);
        break;
      }
      case 'list': {
        const page = await access.list({ pageSize: 100 });
        if (!page.items.length) console.log('nenhum acesso');
        for (const a of page.items) {
          console.log([a.keyId.padEnd(20), a.status.padEnd(8), String(a.values.name ?? ''), a.lastUsedAt ? `último uso ${a.lastUsedAt}` : 'nunca usado'].join('  '));
        }
        break;
      }
      case 'rotate': {
        const issued = await access.rotate(await idOf(db, args[0]));
        console.log('segredo trocado; o anterior deixou de valer');
        printIssued(issued.access.keyId, issued.secretKey);
        break;
      }
      case 'disable':
      case 'enable':
        await access.setActive(await idOf(db, args[0]), cmd === 'enable');
        console.log(`acesso ${args[0]} ${cmd === 'enable' ? 'ativado' : 'desativado'}`);
        break;
      case 'remove':
        await access.remove(await idOf(db, args[0]));
        console.log(`acesso ${args[0]} excluído`);
        break;
      default:
        throw new Error(`comando desconhecido: ${cmd}\n\n${HELP}`);
    }
  } finally {
    await db.onModuleDestroy();
  }
}

main().catch((e) => {
  console.error(e instanceof TesseraAccessError ? `${e.message}${e.field ? ` (${e.field})` : ''}` : e instanceof Error ? e.message : e);
  process.exit(1);
});
