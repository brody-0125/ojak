// 서버 구동과 조립. 어댑터를 아는 파일은 이것뿐이다.
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { callerOf, log, traced } from '@commerce/gateway';
import { connect } from '@commerce/gateway/kafka';
import { Redis } from 'ioredis';
import pg from 'pg';
import { DisplayService } from '../domain/service/display-service.ts';
import { delivery, readers } from '../events/generated/topics.ts';
import { createClients } from '../infrastructure/adapter/clients.ts';
import { ProductAdapter, ReviewAdapter } from '../infrastructure/adapter/product-adapter.ts';
import { PgLayoutRepository, SCHEMA } from '../infrastructure/repository/pg-layout-repository.ts';
import { handlers } from './adapter/events.ts';
import { createGraphql } from './controller/graphql.ts';
import { RegisteredQueries } from './controller/registered-queries.ts';

const env = process.env;
const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

const db = new pg.Pool({ connectionString: env.DATABASE_URL ?? 'postgres://app:temp@localhost:5506/app' });
const redis = new Redis(env.REDIS_URL ?? 'redis://localhost:6606', { maxRetriesPerRequest: 1 });
redis.on('error', (e) => log('error', 'Redis 오류', { error: e.message }));
await db.query(SCHEMA);

const clients = createClients(env);
const service = new DisplayService(new PgLayoutRepository(db, redis), new ProductAdapter(clients, redis), new ReviewAdapter(clients), {
  sectionDropped: (id, cause) => log('warn', `섹션 제외 ${id}`, { error: cause }),
});
const graphql = createGraphql(readFileSync(env.SCHEMA_FILE ?? path('../../../../specs/graphql/display.graphql'), 'utf8'), service, service,
  (schema) => new RegisteredQueries(path('../../queries'), schema));

const kafka = await connect('display', delivery);
await kafka.consume(readers, handlers(service));

const server = http.createServer(traced('display', async (req, res) => {
  const reply = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body));
  if (req.url === '/health') return reply(200, { status: 'UP' });
  if (req.method !== 'POST' || req.url !== '/graphql') return reply(404, { errors: [{ message: '없는 경로입니다.' }] });
  // 한글은 여러 바이트라 조각마다 문자열로 바꾸면 깨질 수 있다. 다 받은 뒤 한 번에 바꾼다.
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > 200_000) return reply(413, { errors: [{ message: '요청이 너무 큽니다.' }] });
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { body = null; }
  if (!body || typeof body !== 'object') return reply(400, { errors: [{ message: 'JSON 형식이 아닙니다.' }] });
  try {
    reply(200, await graphql(body, callerOf(req)));
  } catch (e) {
    log('error', '요청 처리 실패', { error: e });
    reply(500, { errors: [{ message: '처리하지 못했습니다.' }] });
  }
}));
server.listen(Number(env.PORT ?? 8081), () => log('info', `display 시작 :${env.PORT ?? 8081}`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close(() => void kafka.close().finally(() => process.exit(0))));
