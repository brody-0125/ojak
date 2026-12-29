// A complete temporary catalog avoids registry discovery of unrelated contracts.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stringify } from 'yaml';

export function writeMockCatalog(root, { rest = false, graphql = false, event = false, protobuf = false, eventOwner = 'mockfixture', eventVersion = '1.0.0' } = {}) {
  const write = (file, value) => {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof value === 'string' ? value : stringify(value));
  };
  mkdirSync(join(root, 'specs'), { recursive: true });
  write('platform/policy.yaml', '{}');
  if (graphql) write('specs/graphql/mockfixture.graphql', 'type Query { status: Int! }\n');
  if (rest) write('specs/openapi/mockfixture.yaml', {
    openapi: '3.1.0', info: { title: 'Mock fixture REST', version: '1.0.0' },
    paths: { '/status': { get: { operationId: 'status', responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'integer', example: 7 } } } } } } } },
  });
  if (event || protobuf) {
    const topic = `commerce.${eventOwner}.changed.v1`;
    const payload = { type: 'object', properties: { value: { type: 'integer' } }, required: ['value'] };
    if (protobuf) write(`specs/proto/commerce/${eventOwner}/v1/changed.proto`, `syntax = "proto3";\npackage commerce.${eventOwner}.v1;\nmessage Changed { int32 value = 1; }\n`);
    else write(`specs/json-schema/${eventOwner}.changed.v1.schema.json`, JSON.stringify(payload));
    write(`specs/asyncapi/${eventOwner}.yaml`, {
      asyncapi: '3.0.0', info: { title: 'Fixture events', version: eventVersion },
      channels: { changed: { address: topic, messages: { Changed: { $ref: '#/components/messages/Changed' } } } },
      operations: { publishChanged: { action: 'send', channel: { $ref: '#/channels/changed' } } },
      components: { messages: { Changed: { name: topic, contentType: protobuf ? 'application/x-protobuf' : 'application/json',
        payload: { $ref: protobuf ? `../proto/commerce/${eventOwner}/v1/changed.proto` : `../json-schema/${eventOwner}.changed.v1.schema.json` }, ...(!protobuf && { examples: [{ payload: { value: 7 } }] }) } } },
    });
  }
}
