import type { Redis } from 'ioredis';
import type { Pool, PoolClient } from 'pg';
import type { Layout, SectionConfig } from '../../domain/model/layout.ts';
import type { LayoutRepository } from '../../domain/port/outbound/ports.ts';

const CACHE_SECONDS = 60;

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS page_version (
  slug       text NOT NULL,
  version    integer NOT NULL,
  title      text NOT NULL,
  sections   jsonb NOT NULL,
  status     text NOT NULL CHECK (status IN ('DRAFT', 'PUBLISHED')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (slug, version)
);
CREATE UNIQUE INDEX IF NOT EXISTS page_one_draft ON page_version (slug) WHERE status = 'DRAFT';`;

/** 게시된 구성만 Redis에 캐시한다. 게시하면 캐시를 지우고, 놓쳐도 60초 뒤에는 새 구성을 읽는다. */
export class PgLayoutRepository implements LayoutRepository {
  readonly #db: Pool;
  readonly #redis: Redis;

  constructor(db: Pool, redis: Redis) {
    this.#db = db;
    this.#redis = redis;
  }

  async findPublished(slug: string): Promise<Layout | null> {
    const key = `layout:${slug}`;
    // Redis가 멈춰도 DB에서 읽어 화면을 보낸다.
    const cached = await this.#redis.get(key).catch(() => null);
    if (cached) return JSON.parse(cached);
    const { rows } = await this.#db.query<Layout>(
      `SELECT slug, title, version, sections FROM page_version WHERE slug = $1 AND status = 'PUBLISHED' ORDER BY version DESC LIMIT 1`, [slug]);
    if (!rows[0]) return null;
    await this.#redis.set(key, JSON.stringify(rows[0]), 'EX', CACHE_SECONDS).catch(() => null);
    return rows[0];
  }

  saveDraft(slug: string, title: string, sections: SectionConfig[]): Promise<number> {
    return this.#locked(slug, async (tx) => {
      const body = JSON.stringify(sections);
      const updated = await tx.query(
        `UPDATE page_version SET title = $2, sections = $3, updated_at = now() WHERE slug = $1 AND status = 'DRAFT' RETURNING version`, [slug, title, body]);
      if (updated.rows[0]) return updated.rows[0].version;
      const inserted = await tx.query(
        `INSERT INTO page_version (slug, version, title, sections, status)
         SELECT $1, coalesce(max(version), 0) + 1, $2, $3, 'DRAFT' FROM page_version WHERE slug = $1 RETURNING version`, [slug, title, body]);
      return inserted.rows[0].version;
    });
  }

  async publishDraft(slug: string): Promise<number | null> {
    const version = await this.#locked(slug, async (tx) => {
      const { rows } = await tx.query(
        `UPDATE page_version SET status = 'PUBLISHED', updated_at = now() WHERE slug = $1 AND status = 'DRAFT' RETURNING version`, [slug]);
      return rows[0]?.version ?? null;
    });
    if (version !== null) await this.#redis.del(`layout:${slug}`).catch(() => null);
    return version;
  }

  async #locked<T>(slug: string, work: (tx: PoolClient) => Promise<T>): Promise<T> {
    const tx = await this.#db.connect();
    try {
      await tx.query('BEGIN');
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [slug]);
      const result = await work(tx);
      await tx.query('COMMIT');
      return result;
    } catch (e) {
      await tx.query('ROLLBACK');
      throw e;
    } finally {
      tx.release();
    }
  }
}
