// 올린 산출물을 읽는다. 스키마는 GraphQL SDL, proto3, AsyncAPI 3이고, 예시는 kind가 APIExamples인 문서다.
import { buildSchema } from 'graphql';
import protobuf from 'protobufjs';
import { parse } from 'yaml';
import { messages } from './events.js';

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const found = (title, version, type, content) => {
  if (!title || !version || String(version).includes(':')) throw new Error('the artifact needs a name and a version without ":"');
  return { title: String(title), version: String(version), type, content };
};

export function readSchema(text) {
  if (/^\s*syntax\s*=\s*"proto3"/m.test(text)) {
    const { package: pkg, root, imports } = protobuf.parse(text, { keepCase: true });
    if (imports?.some((i) => !i.startsWith('google/protobuf/'))) throw new Error('a proto file can import only google/protobuf files');
    const [name, ...others] = Object.values(root.lookup(pkg ?? '')?.nested ?? {}).filter((o) => o instanceof protobuf.Service).map((s) => s.name);
    if (!name || others.length) throw new Error('a proto file needs a package and exactly one service');
    const parts = pkg.split('.');
    return found(`${pkg}.${name}`, parts.length > 1 ? parts.at(-1) : pkg, 'grpc', text);
  }
  const id = text.match(/^#\s*mockId:\s*(.+?)\s*:\s*(\S+)\s*$/m);
  if (id) {
    const schema = buildSchema(text);
    if (!schema.getQueryType() && !schema.getMutationType()) throw new Error('a GraphQL mock schema needs a query or mutation root');
    return found(id[1], id[2], 'graphql', text);
  }
  const doc = parse(text);
  if (String(doc?.asyncapi).startsWith('3.')) {
    const artifact = found(doc.info?.title, doc.info?.version, 'event', text);
    messages(artifact); // 발행할 때 읽지 못할 문서는 여기서 거절한다.
    return artifact;
  }
  throw new Error('the schema must be GraphQL with a "# mockId: name : version" line, proto3 or AsyncAPI 3');
}

export function readExamples(text) {
  const doc = parse(text);
  if (doc?.kind !== 'APIExamples' || !isObject(doc.operations)) throw new Error('examples must be a document of kind APIExamples');
  if (!Object.values(doc.operations).every((op) => isObject(op) && Object.values(op).every(isObject))) throw new Error('every operation and example must be a mapping');
  return { title: String(doc.metadata?.name), version: String(doc.metadata?.version), examples: doc.operations };
}
