// Kafka 연결, 재시도, 실패 토픽, 추적만 맡는다. HTTP만 쓰는 서비스는 이 파일을 불러오지 않는다.
import { readFileSync } from 'node:fs';
import kafkajs, { type Consumer, type IHeaders, type KafkaConfig, type Producer } from 'kafkajs';
import { continueTrace, log, required, TRACE_HEADER, traceparent } from './index.ts';

const { CompressionTypes, Kafka, logLevel, Partitioners } = kafkajs;
const CODECS: Record<string, kafkajs.CompressionTypes> = { none: CompressionTypes.None, gzip: CompressionTypes.GZIP };

/** AsyncAPI에 적힌 전달 설정이다. 값은 생성 코드가 갖고 있다. */
export interface Delivery { group: string; consumes: readonly string[]; attempts: number; deadLetter: string; compression: string }
/** outbox에서 꺼낸 이벤트다. */
export interface OutgoingEvent { id: string; topic: string; key: string; body: Uint8Array; at: Date; traceparent?: string }
export interface Meta { id: string; topic: string; key?: string }
type Readers = Record<string, (body: Uint8Array) => unknown>;
/** 구독하는 토픽마다 처리 함수가 하나씩 있어야 컴파일된다. */
export type Handlers<R extends Readers> = { [T in keyof R]: (event: ReturnType<R[T]>, meta: Meta) => Promise<void> };

/** 필수 필드는 생성 코드의 read가 확인한다. */
export const jsonReader = <T>(name: string, read: (json: unknown) => T) => (body: Uint8Array): T => {
  const json: unknown = JSON.parse(Buffer.from(body).toString());
  if (json === null || typeof json !== 'object') throw new Error(`${name} is not an object`);
  return read(json);
};
export const jsonWriter = <T>(write: (event: T) => unknown) => (event: T): Uint8Array => Buffer.from(JSON.stringify(write(event)));

const MECHANISMS = ['plain', 'scram-sha-256', 'scram-sha-512', 'none'] as const;
/**
 * TLS와 인증 방식을 환경 변수로 따로 고른다. KAFKA_SASL_MECHANISM(기본값 plain), KAFKA_SSL=true, 사설 인증서를 쓰면 KAFKA_CA_FILE
 * none은 인증이 없는 Kafka다. 직접 적었을 때만 비밀번호 없이 연결한다.
 */
export function security(service: string): Pick<KafkaConfig, 'ssl' | 'sasl'> {
  const { KAFKA_CA_FILE: file } = process.env, name = process.env.KAFKA_SASL_MECHANISM || 'plain', secure = process.env.KAFKA_SSL || String(Boolean(file));
  const mechanism = MECHANISMS.find((m) => m === name);
  if (!mechanism) throw new Error(`KAFKA_SASL_MECHANISM must be one of ${MECHANISMS.join(', ')}: ${name}`);
  if (secure !== 'true' && secure !== 'false') throw new Error(`KAFKA_SSL must be true or false: ${secure}`);
  const ca = secure === 'true' && file ? readFileSync(file, 'utf8') : undefined;
  if (ca && !ca.includes('BEGIN CERTIFICATE')) throw new Error(`KAFKA_CA_FILE has no PEM certificate: ${file}`);
  const ssl = ca ? { ca: [ca] } : secure === 'true';
  return mechanism === 'none' ? { ssl } : { ssl, sasl: { mechanism, username: service, password: required('KAFKA_PASSWORD') } as KafkaConfig['sasl'] };
}

/** 서비스 계정으로 연결한다. 압축 방식과 재시도는 계약에 적힌 것을 쓴다. */
export async function connect(service: string, delivery: Delivery, options: Partial<KafkaConfig> = {}) {
  const compression = CODECS[delivery.compression];
  if (compression === undefined) throw new Error(`Unsupported compression ${delivery.compression}`);
  const kafka = new Kafka({
    clientId: service, brokers: (process.env.KAFKA_BROKERS ?? 'localhost:9092').split(','), logLevel: logLevel.WARN,
    ...security(service), ...options,
  });
  // Java와 같은 방식으로 파티션을 골라, 발행 언어가 바뀌어도 같은 키의 순서를 지킨다.
  const producer: Producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner });
  await producer.connect();
  const consumers: Consumer[] = [];
  let closing = false;
  const send = (topic: string, key: string | Buffer | null, body: Uint8Array | null, headers: IHeaders) => producer.send({ topic, compression, messages: [{ key, value: body && Buffer.from(body), headers }] });

  return {
    /** 저장될 때까지 기다린다. */
    async publish(e: OutgoingEvent): Promise<void> {
      await send(e.topic, e.key, e.body, { ce_id: e.id, ce_type: e.topic, ce_source: service, ce_time: e.at.toISOString(), [TRACE_HEADER]: e.traceparent ?? traceparent() });
    },
    /** 처리를 마친 뒤에만 오프셋을 저장한다. 계속 실패하는 메시지는 실패 토픽으로 보낸다. */
    async consume<R extends Readers>(readers: R, handlers: Handlers<R>): Promise<void> {
      const consumer = kafka.consumer({ groupId: delivery.group });
      consumers.push(consumer);
      await consumer.connect();
      await consumer.subscribe({ topics: [...delivery.consumes], fromBeginning: true });
      await consumer.run({ eachMessage: async ({ topic, message, heartbeat }) => {
        const header = (name: string) => message.headers?.[name]?.toString(), id = header('ce_id');
        for (let i = 1; ; i++) {
          try {
            if (!id) throw new Error('The ce_id header is missing');
            const event = readers[topic](message.value ?? Buffer.alloc(0));
            return await continueTrace(header(TRACE_HEADER), () => handlers[topic](event as ReturnType<R[string]>, { id, topic, key: message.key?.toString() }));
          } catch (e) {
            continueTrace(header(TRACE_HEADER), () => log('warn', `Event handling failed: ${topic}, attempt ${i} of ${delivery.attempts}`, { event_id: id, error: e }));
          }
          if (i >= delivery.attempts && await send(delivery.deadLetter, message.key, message.value, message.headers ?? {}).then(() => true, () => false)) {
            // 기록하지 않으면 처리하지 못한 이벤트가 아무 표시 없이 실패 토픽으로 간다.
            continueTrace(header(TRACE_HEADER), () => log('error', `Event moved to the dead letter topic ${delivery.deadLetter}: ${topic}`, { event_id: id }));
            return;
          }
          // 끝내는 중이면 오프셋을 저장하지 않고 나가, 다시 시작할 때 이 메시지부터 읽는다.
          if (closing) throw new Error('Shutting down');
          await new Promise((r) => setTimeout(r, Math.min(i, 10) * 200));
          await heartbeat();
        }
      } });
    },
    async close(): Promise<void> {
      closing = true;
      await Promise.all(consumers.map((c) => c.disconnect()));
      await producer.disconnect();
    },
  };
}
