import { readdirSync, readFileSync } from 'node:fs';
import { parse, print, validate, type DocumentNode, type GraphQLSchema } from 'graphql';

/** 앱이 미리 등록한 쿼리. queries/의 파일이 전부이며, 스키마와 맞지 않으면 서버가 뜨지 않는다. */
export class RegisteredQueries {
  readonly #byName = new Map<string, DocumentNode>();
  readonly #byText = new Map<string, DocumentNode>();

  constructor(directory: string, schema: GraphQLSchema) {
    for (const file of readdirSync(directory).filter((f) => f.endsWith('.graphql'))) {
      const document = parse(readFileSync(`${directory}/${file}`, 'utf8'));
      const errors = validate(schema, document);
      if (errors.length > 0) throw new Error(`${file}: ${errors.map((e) => e.message).join(', ')}`);
      this.#byName.set(file.replace('.graphql', ''), document);
      this.#byText.set(print(document), document);
    }
  }

  /** 전문 대신 queryId로 이름만 보내도 된다. 공백 차이는 무시한다. */
  find(request: { queryId?: unknown; query?: unknown }): DocumentNode | undefined {
    if (typeof request.queryId === 'string') return this.#byName.get(request.queryId);
    if (typeof request.query !== 'string' || request.query.length > 10_000) return undefined;
    try {
      return this.#byText.get(print(parse(request.query, { maxTokens: 1000 })));
    } catch {
      return undefined;
    }
  }
}
