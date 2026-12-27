CREATE TABLE IF NOT EXISTS stock (
  sku_id   text PRIMARY KEY,
  on_hand  integer NOT NULL DEFAULT 0,
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0)
);
CREATE TABLE IF NOT EXISTS reservation (
  id         text PRIMARY KEY,
  order_id   text NOT NULL UNIQUE,
  status     text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS reservation_expiry ON reservation (expires_at) WHERE status = 'HELD';
CREATE TABLE IF NOT EXISTS reservation_line (
  reservation_id text NOT NULL REFERENCES reservation (id),
  sku_id         text NOT NULL,
  quantity       integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (reservation_id, sku_id)
);
CREATE TABLE IF NOT EXISTS processed_event (
  event_id     text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS outbox (
  seq        bigserial PRIMARY KEY,
  event_id   text NOT NULL,
  topic      text NOT NULL,
  key        text NOT NULL,
  payload    jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at    timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_unsent ON outbox (seq) WHERE sent_at IS NULL;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS traceparent text NOT NULL DEFAULT '';
