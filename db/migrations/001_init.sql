-- Contatos: quem conversa com o número. wa_id = número com DDI, só dígitos.
CREATE TABLE contacts (
  wa_id            TEXT PRIMARY KEY,
  profile_name     TEXT,
  label            TEXT,
  opted_in         BOOLEAN NOT NULL DEFAULT false,
  opted_out        BOOLEAN NOT NULL DEFAULT false,
  last_inbound_at  TIMESTAMPTZ,
  last_outbound_at TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Mensagens recebidas e enviadas. O texto fica cifrado (body_enc).
CREATE TABLE messages (
  id            BIGSERIAL PRIMARY KEY,
  wamid         TEXT UNIQUE,
  contact_wa_id TEXT NOT NULL REFERENCES contacts(wa_id) ON DELETE CASCADE,
  direction     TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  type          TEXT NOT NULL,
  body_enc      TEXT,
  media_id      TEXT,
  media_mime    TEXT,
  status        TEXT NOT NULL,
  error         TEXT,
  origin        TEXT,
  sent_at       TIMESTAMPTZ NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX messages_contact_time ON messages (contact_wa_id, sent_at);
CREATE INDEX messages_time ON messages (sent_at);

-- Disparos pedidos pela API: um registro por pedido e um item por destinatário.
CREATE TABLE dispatches (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT,
  kind        TEXT NOT NULL CHECK (kind IN ('text', 'template')),
  payload     JSONB NOT NULL,
  status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'canceled')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE dispatch_items (
  id            BIGSERIAL PRIMARY KEY,
  dispatch_id   BIGINT NOT NULL REFERENCES dispatches(id) ON DELETE CASCADE,
  contact_wa_id TEXT NOT NULL REFERENCES contacts(wa_id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'delivered', 'read', 'failed', 'skipped')),
  wamid         TEXT,
  error         TEXT,
  attempts      INT NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (dispatch_id, contact_wa_id)
);
CREATE INDEX dispatch_items_pending ON dispatch_items (status, id) WHERE status = 'pending';
CREATE INDEX dispatch_items_wamid ON dispatch_items (wamid);

-- Monitores: regra (gatilho + ação) aplicada às conversas.
CREATE TABLE monitors (
  id               BIGSERIAL PRIMARY KEY,
  name             TEXT NOT NULL,
  enabled          BOOLEAN NOT NULL DEFAULT true,
  contact_wa_id    TEXT REFERENCES contacts(wa_id) ON DELETE CASCADE,
  trigger_type     TEXT NOT NULL CHECK (trigger_type IN ('any', 'keyword', 'regex', 'silence')),
  trigger_value    TEXT,
  silence_minutes  INT,
  action_type      TEXT NOT NULL CHECK (action_type IN ('reply', 'notify', 'webhook', 'summary')),
  action_config    JSONB NOT NULL DEFAULT '{}'::jsonb,
  cooldown_minutes INT NOT NULL DEFAULT 0,
  last_fired_at    TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE monitor_runs (
  id         BIGSERIAL PRIMARY KEY,
  monitor_id BIGINT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  message_id BIGINT REFERENCES messages(id) ON DELETE SET NULL,
  status     TEXT NOT NULL CHECK (status IN ('ok', 'error', 'skipped')),
  detail     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (monitor_id, message_id)
);
CREATE INDEX monitor_runs_monitor ON monitor_runs (monitor_id, created_at DESC);

-- Registros de acesso à API (Marco Civil da Internet: 6 meses).
CREATE TABLE access_log (
  id         BIGSERIAL PRIMARY KEY,
  ip         TEXT,
  method     TEXT NOT NULL,
  path       TEXT NOT NULL,
  status     INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX access_log_time ON access_log (created_at);
