import { randomBytes } from 'node:crypto';
import type { AccessRow, TesseraAccessEntity } from '@zforgehq/tessera';
import type { Database } from '../db/database.service';
import { createAccessModel } from './access-model';

/** Quem fez a requisição, disponível em request.user depois da verificação. */
export interface ApiPrincipal {
  accessId: string;
  keyId: string;
  name: string;
}

export const KEY_ID_PREFIX = 'mm_';

export function accessEntity(db: Database): TesseraAccessEntity<ApiPrincipal> {
  return {
    model: createAccessModel(db),
    label: { singular: 'Acesso à API', plural: 'Acessos à API' },
    columns: {
      id: 'id',
      keyId: 'key_id',
      secretKey: 'secret_encrypted',
      active: 'active',
      expiresAt: 'expires_at',
      lastUsedAt: 'last_used_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
    fields: {
      name: { label: 'Nome', type: 'text', required: true, searchable: true, maxLength: 120, description: 'Quem usa o acesso, ex.: n8n, script de relatório.' },
      description: { label: 'Descrição', type: 'textarea', maxLength: 500, listed: false },
    },
    generateKeyId: () => `${KEY_ID_PREFIX}${randomBytes(8).toString('hex')}`,
    toPrincipal: (row: AccessRow) => ({ accessId: String(row.id), keyId: String(row.key_id), name: String(row.name) }),
  };
}

