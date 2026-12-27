CREATE TABLE IF NOT EXISTS payment (
  payment_id        text PRIMARY KEY,
  order_id          text NOT NULL UNIQUE,
  member_id         text NOT NULL,
  amount            bigint NOT NULL CHECK (amount >= 0),
  refunded_amount   bigint NOT NULL CHECK (refunded_amount BETWEEN 0 AND amount),
  method            text NOT NULL,
  status            text NOT NULL,
  expires_at        timestamptz NOT NULL,
  captured_at       timestamptz,
  pg_transaction_id text
);
-- 결과를 아직 모르는 승인 요청
ALTER TABLE payment ADD COLUMN IF NOT EXISTS approval_id text;
ALTER TABLE payment ADD COLUMN IF NOT EXISTS approval_requested_at timestamptz;
CREATE INDEX IF NOT EXISTS payment_unresolved ON payment (approval_requested_at) WHERE approval_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payment_transaction ON payment (pg_transaction_id);
CREATE TABLE IF NOT EXISTS refund (
  request_id        text PRIMARY KEY,
  payment_id        text NOT NULL REFERENCES payment,
  claim_id          text,
  pg_transaction_id text NOT NULL,
  amount            bigint NOT NULL CHECK (amount > 0),
  late              boolean NOT NULL,
  attempts          integer NOT NULL,
  next_attempt_at   timestamptz NOT NULL,
  done_at           timestamptz
);
CREATE INDEX IF NOT EXISTS refund_due ON refund (next_attempt_at) WHERE done_at IS NULL;
CREATE INDEX IF NOT EXISTS refund_transaction ON refund (pg_transaction_id);
CREATE INDEX IF NOT EXISTS refund_payment ON refund (payment_id);
CREATE TABLE IF NOT EXISTS pg_mismatch (
  pg_transaction_id text PRIMARY KEY,
  detail            text NOT NULL,
  found_at          timestamptz NOT NULL DEFAULT now()
);
