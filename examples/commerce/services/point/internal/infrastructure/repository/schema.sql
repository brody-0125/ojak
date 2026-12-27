CREATE TABLE IF NOT EXISTS account (
  member_id text PRIMARY KEY,
  balance   bigint NOT NULL DEFAULT 0,
  closed    boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS point_transaction (
  seq        bigserial PRIMARY KEY,
  member_id  text NOT NULL REFERENCES account,
  amount     bigint NOT NULL,
  reason     text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS point_transaction_member ON point_transaction (member_id, seq DESC);
CREATE TABLE IF NOT EXISTS point_hold (
  id         text PRIMARY KEY,
  order_id   text NOT NULL UNIQUE,
  member_id  text NOT NULL REFERENCES account,
  amount     bigint NOT NULL,
  restored   bigint NOT NULL,
  status     text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS point_hold_active ON point_hold (member_id) WHERE status = 'HELD';
CREATE TABLE IF NOT EXISTS processed_event (
  event_id     text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
