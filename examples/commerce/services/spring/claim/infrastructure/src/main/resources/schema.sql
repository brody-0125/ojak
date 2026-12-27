CREATE TABLE IF NOT EXISTS claims (
  claim_id   text PRIMARY KEY,
  order_id   text NOT NULL,
  member_id  text NOT NULL,
  type       text NOT NULL,
  status     text NOT NULL,
  idem_key   text NOT NULL,
  -- 같은 멱등 키로 내용이 다른 신청을 보냈는지 비교한다.
  request    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  doc        jsonb NOT NULL,
  UNIQUE (member_id, idem_key)
);
CREATE INDEX IF NOT EXISTS claims_order ON claims (order_id);
CREATE INDEX IF NOT EXISTS claims_unfinished ON claims (created_at) WHERE type = 'CANCEL' AND status = 'REQUESTED';
