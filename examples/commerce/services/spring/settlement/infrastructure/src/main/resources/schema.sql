CREATE TABLE IF NOT EXISTS seller_terms (
  seller_id      text NOT NULL,
  effective_from date NOT NULL,
  commission_bp  int NOT NULL,
  PRIMARY KEY (seller_id, effective_from)
);
CREATE TABLE IF NOT EXISTS statement (
  statement_id      text PRIMARY KEY,
  seller_id         text NOT NULL,
  period_start      date NOT NULL,
  sales             bigint NOT NULL,
  platform_discount bigint NOT NULL,
  seller_discount   bigint NOT NULL,
  commission        bigint NOT NULL,
  payout            bigint NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  -- 배치를 여러 번 실행하거나 서버 여러 대가 함께 실행해도 한 주에 한 번만 정산한다.
  UNIQUE (seller_id, period_start)
);
-- 입점 셀러의 판매. statement_id가 비어 있으면 아직 정산하지 않았다.
CREATE TABLE IF NOT EXISTS sale (
  order_id          text NOT NULL,
  order_line_id     int NOT NULL,
  seller_id         text NOT NULL,
  sku_id            text NOT NULL,
  quantity          int NOT NULL,
  amount            bigint NOT NULL,
  platform_discount bigint NOT NULL,
  seller_discount   bigint NOT NULL,
  completed_at      timestamptz NOT NULL,
  statement_id      text REFERENCES statement,
  commission        bigint,
  PRIMARY KEY (order_id, order_line_id)
);
CREATE INDEX IF NOT EXISTS sale_unsettled ON sale (completed_at, seller_id) WHERE statement_id IS NULL;
CREATE INDEX IF NOT EXISTS sale_statement ON sale (statement_id);
CREATE INDEX IF NOT EXISTS sale_seller ON sale (seller_id, completed_at);
