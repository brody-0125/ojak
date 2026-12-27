CREATE TABLE IF NOT EXISTS orders (
  order_id     text PRIMARY KEY,
  member_id    text NOT NULL,
  status       text NOT NULL,
  created_at   timestamptz NOT NULL,
  expires_at   timestamptz NOT NULL,
  delivered_at timestamptz,
  open_claim   boolean NOT NULL,
  doc          jsonb NOT NULL
);
-- 같은 멱등 키로 내용이 다른 주문을 보냈는지 비교한다.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS request text;
CREATE INDEX IF NOT EXISTS orders_member ON orders (member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_unpaid ON orders (expires_at) WHERE status = 'PENDING_PAYMENT';
CREATE INDEX IF NOT EXISTS orders_delivered ON orders (delivered_at) WHERE status = 'DELIVERED';
