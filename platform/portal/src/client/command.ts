// 명령 옆의 복사 버튼. 명령을 바꾸는 쪽(client/add-command.ts)은 show를 부른다.
import { copy } from './clipboard';
import { need } from './dom';
import { t } from './i18n';

export class Command extends HTMLElement {
  connectedCallback() {
    need('button', this).onclick = async () => {
      this.say(t((await copy(this.text.textContent!, this.shown)) ? 'command.copied' : 'command.copyYourself'));
    };
  }
  /** 명령을 바꾼다. 앞에서 복사했다고 적은 말은 지운다. */
  show(text: string) {
    if (this.text.textContent === text) return;
    this.text.textContent = text;
    this.shown.hidden = true;
    this.say('');
  }
  private say(text: string) {
    need('[role=status]', this).textContent = text;
  }
  private get text() {
    return need('[data-command]', this);
  }
  private get shown() {
    return need<HTMLTextAreaElement>('textarea', this);
  }
}
if (!customElements.get('ojak-command')) customElements.define('ojak-command', Command);
