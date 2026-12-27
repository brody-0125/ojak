// 화면 위의 계정 메뉴. 로그인하지 않았으면 로그인 버튼이 된다.
import { make, need } from './dom';
import { t } from './i18n';
import { goLogin, goLogout, type Person, watchPerson } from './session';

/** 이미지를 받지 못하면 이름의 첫 글자로 돌아간다. 이미지를 가진 서버에는 어느 화면을 보고 있는지 알리지 않는다. */
function draw(avatar: Element, { name, picture }: Person) {
  avatar.replaceChildren();
  avatar.setAttribute('data-letter', [...name][0]);
  if (!picture) return;
  const image = make('img', { alt: '', class: 'size-full object-cover', referrerpolicy: 'no-referrer' });
  image.onload = () => {
    avatar.removeAttribute('data-letter');
    avatar.replaceChildren(image);
  };
  image.src = picture;
}

class Account extends HTMLElement {
  connectedCallback() {
    const realm = this.dataset.realm!;
    const logIn = need('[data-log-in]', this);
    const menu = need<HTMLDetailsElement>('details', this);
    const summary = need('summary', this);
    const status = need('[role=status]', this);
    const go = (to: (realm: string) => Promise<void>) => {
      status.textContent = '';
      to(realm).catch((e: Error) => {
        status.textContent = e.message;
      });
    };

    logIn.onclick = () => go(goLogin);
    need('[data-log-out]', this).onclick = () => go(goLogout);
    watchPerson(realm, (who) => {
      if (who) {
        for (const place of this.querySelectorAll('[data-name]')) place.textContent = who.name;
        for (const avatar of this.querySelectorAll('[data-avatar]')) draw(avatar, who);
        need('[data-id]', this).textContent = who.id === who.name ? '' : who.id;
        summary.setAttribute('aria-label', t('account.menuOf', { name: who.name }));
      }
      menu.hidden = !who;
      logIn.hidden = Boolean(who);
    });
  }
}
if (!customElements.get('ojak-account')) customElements.define('ojak-account', Account);
