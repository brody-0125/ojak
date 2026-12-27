// 모의 스펙과 시험 기록을 PostgreSQL에 둔다.
import pg from 'pg';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS mock (
  id text PRIMARY KEY, name text NOT NULL, title text NOT NULL, version text NOT NULL, spec json NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (title, version));
CREATE TABLE IF NOT EXISTS contract_test (
  id uuid PRIMARY KEY, mock_id text NOT NULL, endpoint text NOT NULL, requested_by text,
  in_progress boolean NOT NULL, success boolean NOT NULL, results jsonb NOT NULL, tested_at timestamptz NOT NULL DEFAULT now());
-- 이벤트 시험의 기록은 모의 스펙이 아닌 산출물을 가리킨다.
ALTER TABLE contract_test DROP CONSTRAINT IF EXISTS contract_test_mock_id_fkey;
CREATE INDEX IF NOT EXISTS contract_test_recent ON contract_test (mock_id, tested_at DESC);
CREATE TABLE IF NOT EXISTS artifact (
  id text PRIMARY KEY, title text NOT NULL, version text NOT NULL, type text NOT NULL, content text NOT NULL, examples json NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(), UNIQUE (title, version));`;
/** API 하나에 남기는 시험 기록의 수 */
const KEPT_TESTS = 100;

const test = (row) => row && {
  id: row.id, serviceId: row.mock_id, testedEndpoint: row.endpoint, inProgress: row.in_progress, success: row.success,
  testDate: row.tested_at.getTime(), testCaseResults: row.results,
};

export async function openStore(connectionString) {
  const pool = new pg.Pool({ connectionString, max: 10 });
  pool.on('error', (e) => console.error(`PostgreSQL connection error: ${e.message}`));
  for (let i = 0; ; i++) {
    try { await pool.query(SCHEMA); break; } catch (e) { if (i >= 30) throw e; await new Promise((r) => setTimeout(r, 1000)); }
  }
  // 다시 시작하기 전에 끝나지 않은 시험은 실패로 닫는다.
  await pool.query('UPDATE contract_test SET in_progress = false WHERE in_progress');
  const one = async (sql, values) => (await pool.query(sql, values)).rows[0];
  return {
    ping: () => pool.query('SELECT 1'),
    /** 같은 제목과 버전은 마지막에 올린 것이 남는다. 다른 이름이 쓰는 제목이면 takeOver가 아닐 때 false다. */
    async saveMock({ name, title, version, spec }, takeOver) {
      const row = await one(`INSERT INTO mock (id, name, title, version, spec) VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (title, version) DO UPDATE SET name = excluded.name, spec = excluded.spec, updated_at = now() WHERE $6 OR mock.name = excluded.name RETURNING id`,
      [`${title}:${version}`, name, title, version, spec, takeOver]);
      return Boolean(row);
    },
    mock: (title, version) => one('SELECT id, spec FROM mock WHERE title = $1 AND version = $2', [title, version]),
    services: async (limit) => (await pool.query('SELECT id, title AS name, version FROM mock ORDER BY title, version LIMIT $1', [limit])).rows,
    /** 스키마를 올리면 예시는 그대로 두고 내용을 바꾼다. */
    saveArtifact: ({ title, version, type, content }) => pool.query(`INSERT INTO artifact (id, title, version, type, content) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (title, version) DO UPDATE SET type = excluded.type, content = excluded.content, updated_at = now()`, [`${title}:${version}`, title, version, type, content]),
    saveExamples: async ({ title, version, examples }) => (await pool.query('UPDATE artifact SET examples = $3, updated_at = now() WHERE title = $1 AND version = $2', [title, version, examples])).rowCount > 0,
    artifact: (title, version) => one('SELECT * FROM artifact WHERE title = $1 AND version = $2', [title, version]),
    async deleteArtifact(id) {
      const found = await one('DELETE FROM artifact WHERE id = $1 RETURNING type', [id]);
      if (found) await pool.query('DELETE FROM contract_test WHERE mock_id = $1', [id]);
      return found?.type;
    },
    artifacts: async (type) => (await pool.query('SELECT * FROM artifact WHERE type = $1 ORDER BY id', [type])).rows,
    startTest: async (id, mockId, endpoint, who) => test(await one(`INSERT INTO contract_test (id, mock_id, endpoint, requested_by, in_progress, success, results)
      VALUES ($1, $2, $3, $4, true, false, '[]') RETURNING *`, [id, mockId, endpoint, who])),
    async finishTest(id, { success, testCaseResults }) {
      await pool.query('UPDATE contract_test SET in_progress = false, success = $2, results = $3 WHERE id = $1', [id, success, JSON.stringify(testCaseResults)]);
      await pool.query('DELETE FROM contract_test WHERE id IN (SELECT id FROM contract_test WHERE mock_id = (SELECT mock_id FROM contract_test WHERE id = $1) ORDER BY tested_at DESC OFFSET $2)', [id, KEPT_TESTS]);
    },
    test: async (id) => test(await one('SELECT * FROM contract_test WHERE id = $1', [id])),
    tests: async (mockId, page, size) => (await pool.query('SELECT * FROM contract_test WHERE mock_id = $1 ORDER BY tested_at DESC LIMIT $2 OFFSET $3', [mockId, size, page * size])).rows.map(test),
  };
}
