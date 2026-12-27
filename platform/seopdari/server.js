import { createApp } from './app.js';
import { verifier } from './auth.js';
import { eventMock } from './events.js';
import { grpcMock } from './grpc.js';
import { stopOnSignal } from './shutdown.js';
import { openStore } from './store.js';

const {
  PORT = '8586', DATABASE_URL = 'postgres://app:temp@localhost:5511/app', ORIGINS = 'http://localhost:3100',
  JWT_ISSUER = 'http://localhost:8180/realms/platform', JWT_JWKS = 'http://localhost:8180/realms/platform/protocol/openid-connect/certs',
  JWT_CLIENTS = 'platform-portal,ojak-cli,ojak-ci-read,ojak-ci-propose,ojak-ci',
  GRPC_PORT = '9090', KAFKA_BROKERS = '', KAFKA_USERNAME, KAFKA_PASSWORD, EVENT_INTERVAL_MS = '3000',
} = process.env;

const store = await openStore(DATABASE_URL);
const rpc = await grpcMock(store, Number(GRPC_PORT));
eventMock(store, { brokers: KAFKA_BROKERS, username: KAFKA_USERNAME, password: KAFKA_PASSWORD, interval: Number(EVENT_INTERVAL_MS) });
const kafka = { brokers: KAFKA_BROKERS, username: KAFKA_USERNAME, password: KAFKA_PASSWORD };
const server = createApp({ store, kafka, verify: verifier({ issuer: JWT_ISSUER, jwks: JWT_JWKS, clients: JWT_CLIENTS.split(',') }), origins: ORIGINS.split(','), onArtifact: (a) => (a.type === 'event' ? undefined : rpc.reload()) });
server.listen(Number(PORT), () => console.log(`Mock server :${PORT}`));
stopOnSignal(server);
