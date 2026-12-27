import { log } from '@commerce/gateway';
import { Redis } from 'ioredis';

const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6607', { maxRetriesPerRequest: 1 });
redis.on('error', (e) => log('error', 'Redis 오류', { error: e.message }));

/** 화면 응답을 잠깐 보관한다. Redis가 멈춰도 원래 값을 만들어 돌려준다. */
export async function cached<T>(key: string, seconds: number, load: () => Promise<T>): Promise<T> {
  const hit = await redis.get(key).catch(() => null);
  if (hit) return JSON.parse(hit);
  const value = await load();
  await redis.set(key, JSON.stringify(value), 'EX', seconds).catch(() => null);
  return value;
}

export const evict = (key: string) => redis.del(key).catch(() => 0);
export const myPageKey = (member: string) => `my-page:${member}`;
export const closeCache = () => redis.disconnect();
