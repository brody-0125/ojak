CREATE TABLE IF NOT EXISTS shipment (
  id              text PRIMARY KEY,
  order_id        text NOT NULL,
  package_id      text NOT NULL UNIQUE,
  tracking_number text NOT NULL UNIQUE,
  label_zpl       text NOT NULL,
  status          text NOT NULL,
  address         jsonb NOT NULL,
  history         jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS return_pickup (
  claim_id        text PRIMARY KEY,
  order_id        text NOT NULL,
  tracking_number text NOT NULL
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
  payload    bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at    timestamptz
);
CREATE INDEX IF NOT EXISTS outbox_unsent ON outbox (seq) WHERE sent_at IS NULL;
ALTER TABLE outbox ADD COLUMN IF NOT EXISTS traceparent text NOT NULL DEFAULT '';
