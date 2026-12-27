import http from 'node:http';
import { log, traced } from '@commerce/gateway';
import { checkoutRoutes } from './checkout/controller.ts';
import { myPageRoutes } from './my-page/controller.ts';
import { relayRoutes } from './relay/controller.ts';
import { closeCache } from './support/cache.ts';
import { createHandler } from './support/http.ts';
import { trackingRoutes } from './tracking/controller.ts';

const port = Number(process.env.PORT ?? 8080);
const handle = createHandler([...checkoutRoutes, ...myPageRoutes, ...trackingRoutes, ...relayRoutes]);
const server = http.createServer(traced('storefront-bff', handle));
server.listen(port, () => log('info', `storefront-bff 시작 :${port}`));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => { closeCache(); process.exit(0); }));
}
