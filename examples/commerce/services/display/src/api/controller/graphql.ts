import { log } from '@commerce/gateway';
import { buildSchema, execute, GraphQLError, type GraphQLSchema } from 'graphql';
import { DisplayError } from '../../domain/model/layout.ts';
import type { Action, Client, Page, ProductCard, Section } from '../../domain/model/page.ts';
import type { DisplayUseCase, EditPageUseCase } from '../../domain/port/inbound/display-use-case.ts';
import type { RegisteredQueries } from './registered-queries.ts';

/** domain 결과를 GraphQL 타입으로 바꾼다. */
const action = (a: Action) => (a.kind === 'Navigate' ? { __typename: 'NavigateAction', url: a.url } : { __typename: 'AddToCartAction', skuId: a.skuId });
const card = (p: ProductCard) => ({ ...p, action: action(p.action) });
function section(s: Section) {
  const type = { __typename: `${s.kind}Section` };
  switch (s.kind) {
    case 'HeroBanner': return { ...type, ...s, action: s.action && action(s.action) };
    case 'ProductCarousel': return { ...type, ...s, products: s.products.map(card) };
    case 'ProductDetail': return { ...type, ...s, product: card(s.product) };
    case 'ReviewSummary': return { ...type, ...s };
  }
}
const page = (p: Page | null) => p && { ...p, sections: p.sections.map(section) };

type Context = { caller?: string };
const error = (code: string, message: string) => new GraphQLError(message, { extensions: { code } });

export function createGraphql(sdl: string, display: DisplayUseCase, editor: EditPageUseCase, queries: (schema: GraphQLSchema) => RegisteredQueries) {
  const schema = buildSchema(sdl);
  const registered = queries(schema);

  const edit = async <T>(context: Context, work: () => Promise<T>): Promise<T> => {
    if (context.caller !== 'backoffice') throw error('CALLER_NOT_ALLOWED', '승인된 호출자가 아닙니다.');
    try {
      return await work();
    } catch (e) {
      throw e instanceof DisplayError ? error(e.code, e.message) : e;
    }
  };
  const rootValue = {
    page: async (a: { slug: string; client: Client }) => page(await display.page(a.slug, a.client)),
    productPage: async (a: { productId: string; client: Client }) => page(await display.productPage(a.productId, a.client)),
    savePageDraft: (a: { input: { slug: string; title: string; sectionsJson: string } }, c: Context) =>
      edit(c, () => editor.saveDraft(a.input.slug, a.input.title, a.input.sectionsJson)),
    publishPage: (a: { slug: string }, c: Context) => edit(c, () => editor.publish(a.slug)),
  };

  return async (body: { queryId?: unknown; query?: unknown; variables?: Record<string, unknown> }, caller?: string) => {
    const document = registered.find(body);
    if (!document) return { errors: [error('QUERY_NOT_REGISTERED', '등록된 쿼리만 실행할 수 있습니다.')] };
    const result = await execute({ schema, document, rootValue, variableValues: body.variables, contextValue: { caller } satisfies Context });
    for (const e of result.errors ?? []) {
      if (e.extensions.code || !e.originalError) continue;
      log('error', '조회 실패', { error: e.originalError });
      Object.assign(e.extensions, { code: 'INTERNAL' });
      e.message = '처리하지 못했습니다.';
    }
    return result;
  };
}
