-- Credenciais de quem chama a API (Tessera: HMAC-SHA256 por requisição).
-- O segredo fica cifrado com HMAC_SECRET_CIPHER_KEY; o key_id é público.
CREATE TABLE api_accesses (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  description      TEXT,
  key_id           TEXT NOT NULL UNIQUE,
  secret_encrypted TEXT NOT NULL,
  active           BOOLEAN NOT NULL DEFAULT true,
  expires_at       TIMESTAMPTZ,
  last_used_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Qual credencial fez cada acesso.
ALTER TABLE access_log ADD COLUMN key_id TEXT;
