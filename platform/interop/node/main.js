import { fileURLToPath } from 'node:url';
import kafkajs from 'kafkajs';
import protobuf from 'protobufjs';
import { connect } from '../../lib/kafka.js';

const specs = process.env.PROTO_ROOT ?? fileURLToPath(new URL('../../../examples/commerce/specs/proto', import.meta.url));
const root = new protobuf.Root();
root.resolvePath = (_, target) => (target.startsWith('google/') || target.startsWith('/') ? target : `${specs}/${target}`);
const Shipped = root.loadSync('commerce/wms/v1/outbound_shipped.proto').lookupType('commerce.wms.v1.OutboundShipped');
const kafka = connect({ retry: { retries: 1 } });
const [mode, ...args] = process.argv.slice(2);

if (mode === 'produce') {
  const [topic, compression] = args;
  const type = { none: kafkajs.CompressionTypes.None, gzip: kafkajs.CompressionTypes.GZIP }[compression];
  if (type === undefined) { console.log('지원하지 않음'); process.exit(3); }
  const producer = kafka.producer();
  await producer.connect();
  const value = Buffer.from(Shipped.encode({ orderId: 'ord_interop', packages: [{ packageId: 'p1', trackingNumber: 'T1', lines: Array(100).fill({ skuId: 'SKU', quantity: 5 }) }] }).finish());
  await producer.send({ topic, compression: type, messages: [{ key: 'ord_interop', value, headers: { ce_id: '1' } }] });
  await producer.disconnect();
} else {
  await Promise.all(args.map(async (topic) => {
    const consumer = kafka.consumer({ groupId: `interop-node-${Date.now()}-${topic}` });
    await consumer.connect();
    await consumer.subscribe({ topic, fromBeginning: true });
    const result = await new Promise((resolve) => {
      setTimeout(() => resolve('시간 초과'), 15_000).unref();
      consumer.on(consumer.events.CRASH, (e) => resolve(e.payload.error.message));
      consumer.run({ eachMessage: async ({ message }) => {
        try {
          const m = Shipped.decode(message.value);
          resolve(m.orderId === 'ord_interop' && m.packages[0].lines.length === 100 && message.headers.ce_id.toString() === '1' ? 'ok' : '값이 다름');
        } catch (e) { resolve(e.message); }
      } });
    });
    console.log(`${topic}\t${result.split('\n')[0]}`);
  }));
  process.exit(0);
}
