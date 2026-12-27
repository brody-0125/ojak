CREATE TABLE IF NOT EXISTS sku (
  sku_id        text PRIMARY KEY,
  barcode       text NOT NULL UNIQUE,
  name          text NOT NULL,
  home_location text NOT NULL UNIQUE
);
CREATE SEQUENCE IF NOT EXISTS location_seq;
CREATE TABLE IF NOT EXISTS stock (
  location text NOT NULL,
  sku_id   text NOT NULL REFERENCES sku,
  quantity integer NOT NULL CHECK (quantity >= 0),
  PRIMARY KEY (location, sku_id)
);
CREATE TABLE IF NOT EXISTS task (
  seq              bigint GENERATED ALWAYS AS IDENTITY,
  task_id          text PRIMARY KEY,
  type             text NOT NULL,
  status           text NOT NULL,
  reference_id     text,
  worker           text,
  lease_expires_at timestamptz,
  lines            jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS task_open ON task (type, seq) WHERE status IN ('READY', 'ASSIGNED');
CREATE INDEX IF NOT EXISTS task_reference ON task (reference_id, type);
CREATE TABLE IF NOT EXISTS outbound (
  outbound_order_id text PRIMARY KEY,
  order_id          text NOT NULL UNIQUE,
  status            text NOT NULL,
  package_id        text UNIQUE,
  doc               jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS cancelled_order (
  order_id     text PRIMARY KEY,
  cancelled_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS inbound (
  inbound_order_id text PRIMARY KEY,
  status           text NOT NULL,
  doc              jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS return_receipt (
  return_id text PRIMARY KEY,
  doc       jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS scan (
  scan_id     text PRIMARY KEY,
  task_id     text NOT NULL,
  worker      text NOT NULL,
  status      text NOT NULL,
  code        text,
  remaining   integer NOT NULL,
  doc         jsonb NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scan_review ON scan (recorded_at) WHERE status = 'NEEDS_REVIEW';
CREATE TABLE IF NOT EXISTS request_log (
  request_id  text PRIMARY KEY,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
