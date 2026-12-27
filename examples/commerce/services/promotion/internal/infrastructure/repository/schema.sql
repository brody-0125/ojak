CREATE TABLE IF NOT EXISTS target_group (
  id         text PRIMARY KEY,
  type       text NOT NULL,
  name       text NOT NULL,
  member_ids text[] NOT NULL
);
-- 발행 조건. 발급한 쿠폰의 할인과 정산이 달라지지 않도록 저장한 뒤에는 바꾸지 않는다.
CREATE TABLE IF NOT EXISTS campaign (
  id              text PRIMARY KEY,
  name            text NOT NULL,
  tier            text NOT NULL,
  combinable      boolean NOT NULL,
  discount_amount bigint NOT NULL,
  discount_rate   int NOT NULL,
  min_amount      bigint NOT NULL,
  target_type     text NOT NULL,
  target_id       text NOT NULL,
  seller_rate     int NOT NULL,
  valid_days      int NOT NULL
);
CREATE TABLE IF NOT EXISTS coupon (
  id          text PRIMARY KEY,
  member_id   text NOT NULL,
  campaign_id text NOT NULL REFERENCES campaign,
  expires_at  timestamptz NOT NULL,
  UNIQUE (member_id, campaign_id)
);
CREATE TABLE IF NOT EXISTS coupon_hold (
  id         text PRIMARY KEY,
  order_id   text NOT NULL UNIQUE,
  coupon_ids text[] NOT NULL,
  status     text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS coupon_hold_coupons ON coupon_hold USING gin (coupon_ids) WHERE status IN ('HELD', 'USED');
CREATE TABLE IF NOT EXISTS processed_event (
  event_id     text PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
