import { memberId } from '../support/auth.ts';
import { route } from '../support/http.ts';
import { myPage } from './service.ts';

export const myPageRoutes = [route('GET', '/my-page', async (req) => ({ status: 200, body: await myPage(memberId(req)) }))];
