// 포털 로그인. Keycloak이 발급한 JWT로 모의 서버와 Apicurio를 부른다. 토큰은 이 페이지의 메모리에만 둔다.
import Keycloak from 'keycloak-js';
import { button as buttonClass, row } from '@/styles/classes';
import { make } from './dom';
import { t } from './i18n';

/** 로그인하면 풀리는 문제. 화면은 이유 옆에 로그인 버튼을 둔다. */
class LoginNeeded extends Error {}
/** 다시 시도하면 풀릴 수 있는 문제. */
class Unreachable extends Error {}

/** 화면에 보여 줄 로그인한 사람. id는 로그인할 때 적는 사용자 이름이다. */
export type Person = { id: string; name: string; picture?: string };

const PERSON = 'signed-in-person',
  BACK = 'signed-in-back',
  PLACE = 'signed-in-place';
let session: Promise<Keycloak> | undefined;
const watchers: ((person: Person | null) => void)[] = [];

function login(realmUrl: string) {
  return (session ??= (async () => {
    const [url, realm] = realmUrl.split('/realms/');
    const keycloak = new Keycloak({ url, realm, clientId: 'platform-portal' });
    // 이미 로그인한 사람은 화면을 옮기지 않고 확인한다.
    // 제3자 쿠키를 막는 브라우저에서 화면 전체가 로그인 서버로 이동하지 않게 fallback을 끈다.
    const checked = keycloak.init({
      onLoad: 'check-sso',
      pkceMethod: 'S256',
      checkLoginIframe: false,
      silentCheckSsoRedirectUri: `${location.origin}/silent-check-sso.html`,
      silentCheckSsoFallback: false,
      messageReceiveTimeout: 4000,
    });
    // keycloak-js는 로그인 서버가 답하지 않으면 끝없이 기다린다.
    await Promise.race([checked, new Promise((_, stop) => setTimeout(stop, 8000))]);
    tell(keycloak);
    return keycloak;
  })().catch((error) => {
    session = undefined;
    tell();
    // 로그인 화면에서 취소하거나 거절되면 Keycloak이 이유를 보낸다.
    if (error?.error) throw new LoginNeeded(t('account.notCompleted'));
    throw new Unreachable(t('account.loginServerDown'));
  }));
}

function tell(keycloak?: Keycloak) {
  const person = keycloak?.authenticated ? personOf({ ...keycloak.tokenParsed, ...keycloak.idTokenParsed }) : null;
  if (person) sessionStorage.setItem(PERSON, JSON.stringify(person));
  else sessionStorage.removeItem(PERSON);
  for (const watcher of watchers) watcher(person);
}

/** OpenID Connect의 표준 클레임. 이름이나 이미지는 로그인 서버의 설정에 따라 없을 수 있다. */
function personOf({ preferred_username, name, picture }: Record<string, unknown>): Person {
  const id = String(preferred_username);
  const text = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
  return { id, name: text(name) || id, picture: imageUrl(text(picture)) };
}
/** 이미지는 https 주소만 받는다. 로컬에서 시험하는 localhost만 예외다. */
function imageUrl(address: string) {
  if (!URL.canParse(address)) return undefined;
  const { protocol, hostname, href } = new URL(address);
  return protocol === 'https:' || (protocol === 'http:' && hostname === 'localhost') ? href : undefined;
}

/** 로그인한 사람이 바뀔 때마다 알려 준다. 확인하는 동안에는 이 탭에서 마지막으로 확인한 사람을 쓴다. */
export function watchPerson(realmUrl: string, show: (person: Person | null) => void) {
  show(JSON.parse(sessionStorage.getItem(PERSON) ?? 'null'));
  watchers.push(show);
  login(realmUrl).then(back, () => undefined);
}

/** 로그인하고 돌아오면 주소의 # 뒤와 보던 자리를 되돌린다. Keycloak은 # 뒤에 결과를 담아 보낸다. */
function back() {
  const place = sessionStorage.getItem(PLACE);
  sessionStorage.removeItem(PLACE);
  if (!place) return;
  const { hash, top, height } = JSON.parse(place);
  // 패널의 내용은 나중에 채워지므로, 그 전에도 보던 자리까지 내려갈 수 있게 높이를 맞춰 둔다.
  document.body.style.minHeight = `${height}px`;
  if (hash) history.replaceState(null, '', hash);
  requestAnimationFrame(() => scrollTo({ top, behavior: 'instant' }));
}

const redirectUri = () => {
  sessionStorage.setItem(BACK, location.pathname + location.search);
  sessionStorage.setItem(
    PLACE,
    JSON.stringify({ hash: location.hash, top: scrollY, height: document.body.offsetHeight }),
  );
  return `${location.origin}/signed-in.html`;
};
export const goLogin = async (realmUrl: string) => (await login(realmUrl)).login({ redirectUri: redirectUri() });
export async function goLogout(realmUrl: string) {
  // 페이지를 여는 로그인은 포털 앞의 까치(인증 프록시)가 쿠키로 따로 기억한다. 프록시 없이 연 포털에는 이 주소가 없다.
  await fetch('/-/logout', { method: 'POST' }).catch(() => undefined);
  await (await login(realmUrl)).logout({ redirectUri: redirectUri() });
}

export const call = <T>(realmUrl: string, url: string, body?: unknown): Promise<T> =>
  request(realmUrl, url, body).then((r) => r.json());

export async function request(realmUrl: string, url: string, body?: unknown): Promise<Response> {
  const keycloak = await login(realmUrl),
    expired = t('account.expired');
  if (!keycloak.authenticated) throw new LoginNeeded(expired);
  if (
    !(await keycloak.updateToken(30).then(
      () => true,
      () => false,
    ))
  ) {
    // 로그인이 끝났으면 keycloak-js가 토큰을 지운다. 토큰이 남아 있으면 서버에 닿지 못한 것이다.
    if (keycloak.authenticated) throw new Unreachable(t('account.loginServerDown'));
    tell();
    throw new LoginNeeded(expired);
  }
  const headers = {
    authorization: `Bearer ${keycloak.token}`,
    ...(body ? { 'content-type': typeof body === 'string' ? 'application/x-yaml' : 'application/json' } : {}),
  };
  const response = await fetch(
    url,
    body ? { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) } : { headers },
  ).catch(() => {
    throw new Error(t('account.serverDown'));
  });
  if (response.status === 401) throw new LoginNeeded(expired);
  if (response.status === 403)
    throw new Error(t('account.denied', { name: String(keycloak.tokenParsed!.preferred_username) }));
  if (!response.ok)
    throw Object.assign(new Error(t('account.rejected', { status: response.status })), { status: response.status });
  return response;
}

/** 로그인하지 않았으면 이유와 로그인 버튼을 보여 주고 거짓을 돌려준다. 이름과 로그아웃은 화면 위의 계정 메뉴에 있다. */
export async function ready(box: Element, realmUrl: string, reason: string) {
  box.textContent = t('account.checking');
  try {
    if (!(await login(realmUrl)).authenticated) throw new LoginNeeded(reason);
    box.replaceChildren();
    return true;
  } catch (error) {
    box.replaceChildren(problem(realmUrl, error));
    return false;
  }
}

/** 무엇이 잘못됐는지와, 사용자가 바로 할 수 있는 일. leave는 로그인하러 떠나기 전에 부른다. */
export function problem(realmUrl: string, error: unknown, leave?: () => void) {
  const line = make('div', { class: row }, (error as Error).message);
  const act = (label: string, run: () => unknown) => {
    const button = make('button', { class: buttonClass, type: 'button' }, label);
    button.onclick = run;
    line.append(button);
  };
  if (error instanceof LoginNeeded)
    act(t('account.logIn'), async () => {
      leave?.();
      try {
        await goLogin(realmUrl);
      } catch (e) {
        line.replaceWith(problem(realmUrl, e, leave));
      }
    });
  else if (error instanceof Unreachable) act(t('account.tryAgain'), () => location.reload());
  return line;
}
