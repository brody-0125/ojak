// gRPC 모의 호출을 보내고 결과를 한 줄씩 출력한다. 인자는 host:port, proto 파일이다.
import grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';

const [address = 'localhost:9090', proto = new URL('../acceptance/fixtures/stock.proto', import.meta.url).pathname] = process.argv.slice(2);
const { commerce } = grpc.loadPackageDefinition(loadSync(proto, { keepCase: true, enums: String, defaults: false }));
const client = new commerce.stock.v1.StockService(address, grpc.credentials.createInsecure());
const call = (name, method, input) => new Promise((done) => {
  const out = (e, value) => { console.log(name, JSON.stringify(e ? { code: grpc.status[e.code], details: e.details } : value)); done(); };
  if (method === 'Watch') client.Watch(input, { deadline: Date.now() + 3000 }).on('data', (d) => out(null, d)).on('error', out);
  else client[method](input, { deadline: Date.now() + 3000 }, out);
});
await call('available', 'GetStock', { sku: 'SKU-1', warehouse: 'W1' });
await call('soldout', 'GetStock', { sku: 'SKU-2', warehouse: 'W1' });
await call('nomatch', 'GetStock', { sku: 'SKU-9', warehouse: 'W1' });
await call('partial', 'GetStock', { sku: 'SKU-1' });
await call('intarg', 'Reserve', { sku_id: 'SKU-1', quantity: 1 });
await call('intarg2', 'Reserve', { sku_id: 'SKU-1', quantity: 2 });
await call('stream', 'Watch', { sku: 'SKU-1', warehouse: 'W1' });
client.close();
