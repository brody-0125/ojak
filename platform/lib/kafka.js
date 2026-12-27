import { existsSync, readFileSync } from 'node:fs';
import { Kafka, logLevel } from 'kafkajs';
import { fail } from './fail.js';

const MECHANISMS = ['plain', 'scram-sha-256', 'scram-sha-512', 'none'];

/** 이 컴퓨터의 Kafka인가. local/compose.yml의 예시용 계정을 알려 줄 때만 쓴다. */
const local = (brokers) => /^(localhost|127\.0\.0\.1):/.test(brokers);
/**
 * 연결 정보는 환경 변수로만 받는다. TLS와 인증 방식은 따로 고른다.
 * KAFKA_SASL_MECHANISM(기본값 plain), KAFKA_SSL=true, 사설 인증서를 쓰면 KAFKA_CA_FILE
 * none은 인증이 없는 Kafka다. 직접 적었을 때만 비밀번호 없이 연결한다.
 */
export function kafkaConfig(env = process.env) {
  const { KAFKA_BROKERS = 'localhost:9092', KAFKA_USERNAME: username = 'admin', KAFKA_PASSWORD: password } = env;
  const mechanism = env.KAFKA_SASL_MECHANISM || 'plain', secure = env.KAFKA_SSL || String(Boolean(env.KAFKA_CA_FILE));
  if (!MECHANISMS.includes(mechanism)) fail(`KAFKA_SASL_MECHANISM is one of ${MECHANISMS.join(', ')}: ${mechanism}`);
  if (!['true', 'false'].includes(secure)) fail(`KAFKA_SSL is true or false: ${secure}`);
  if (mechanism !== 'none' && !password) fail(`There is no password for the Kafka account ${username}. Set KAFKA_PASSWORD, or KAFKA_SASL_MECHANISM=none for Kafka without a login${local(KAFKA_BROKERS) ? '. For the Kafka that platform/local/up.sh starts, use KAFKA_PASSWORD=temp-admin-kafka' : ''}`);
  if (env.KAFKA_CA_FILE && !existsSync(env.KAFKA_CA_FILE)) fail(`The file of KAFKA_CA_FILE does not exist: ${env.KAFKA_CA_FILE}`);
  const ca = secure === 'true' && env.KAFKA_CA_FILE && readFileSync(env.KAFKA_CA_FILE, 'utf8');
  if (ca && !ca.includes('BEGIN CERTIFICATE')) fail(`KAFKA_CA_FILE has no PEM certificate: ${env.KAFKA_CA_FILE}`);
  return { clientId: `ojak-${username}`, brokers: KAFKA_BROKERS.split(','), logLevel: logLevel.NOTHING, ssl: ca ? { ca: [ca] } : secure === 'true', ...(mechanism !== 'none' && { sasl: { mechanism, username, password } }) };
}
export const connect = (options = {}) => new Kafka({ ...kafkaConfig(), ...options });

export async function withAdmin(work) {
  const config = kafkaConfig(), admin = connect().admin();
  try {
    await admin.connect();
    return await work(admin, { authenticated: Boolean(config.sasl) });
  } catch (e) {
    if (!/Connection|SASL|Retries/.test(e.name)) throw e;
    return fail(`Could not connect to Kafka (${config.brokers.join(', ')}). Check the address, TLS, authentication and account: ${e.message}`);
  } finally { await admin.disconnect(); }
}
