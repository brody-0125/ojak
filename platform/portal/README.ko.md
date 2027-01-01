# 포털 코드

[English](README.md)

포털 실행 방법은 [포털 운영 가이드](../docs/portal.ko.md#포털)를 참고하세요. 색상, 서체, 컴포넌트 규칙은 [디자인 가이드](design.ko.md)에 정리했습니다.

화면은 Astro, TypeScript, Tailwind CSS로 작성했습니다. 포털 서버(`platform/lib/portal-server.js`)는 요청마다 `src/server.ts`의 `render()`를 부르며, `platform/lib/portal.js`가 레지스트리에서 읽어 만든 데이터를 넘깁니다. 서비스 맵에만 React Flow를 적용하고 나머지 화면은 브라우저 API를 직접 사용합니다.

## 폴더별 역할

| `src/` 아래 폴더 | 두는 것 | 두지 않는 것 |
| --- | --- | --- |
| `pages/` | 주소마다 파일 하나. 데이터를 고르고 컴포넌트를 배치합니다. `summary/`에는 드로어가 불러오는 요약이 있습니다 | 계산, 여러 곳에서 쓰는 모양 |
| `layouts/` | 모든 페이지의 틀 | 한 페이지에만 있는 내용 |
| `components/` | Tailwind 클래스를 붙인 마크업. `ui/`에는 표, 패널, 메뉴처럼 어디서나 쓰는 것이 있습니다. 나머지는 포털의 영역별로 나눕니다: `site/`(위쪽 막대, 왼쪽 메뉴, 드로어), `contract/`, `relations/`, `map/`, `search/`, `filter/`, `panels/` | 계산, 브라우저 동작 |
| `lib/catalog/` | 지금 요청의 데이터, 데이터를 고르는 함수, 페이지의 주소 | 사람이 읽는 문구 |
| `lib/views/` | 데이터를 한 화면이 보여 줄 모양으로 바꾸는 함수 | 마크업 |
| `lib/map/` | 서비스 맵의 계산. 그릴 카드와 선, 카드의 자리, 선의 경로 | 마크업, 페이지에 접근하는 코드 |
| `client/` | 브라우저에서 하는 동작. 요소는 Tailwind 클래스가 아니라 `data-` 속성으로 찾습니다 | 문구, 색 |
| `i18n/` | 언어별 문구와 언어를 정하는 규칙 | |
| `styles/` | `tokens.css`(값), `base.css`(클래스가 없는 요소의 모양), `classes.ts`(여러 곳에서 쓰는 클래스), `map.css`(서비스 맵 그림의 모양) | |

`lib/`의 코드는 서버에서 실행합니다. `lib/map/`은 브라우저와 테스트에서도 실행하므로, Astro를 가져오거나 페이지에 접근하지 않습니다.

import 경로의 `@/`는 `src/`입니다.

## 고치는 방법

### 페이지 추가

1. `src/pages/` 아래에 파일을 만듭니다. 파일의 경로가 주소가 되며, 모든 주소는 `/`로 끝납니다.
2. `const { t } = Astro.locals`로 번역 함수를 받고, 내용을 `<Page title={...}>` 안에 넣습니다. 목록에는 항목의 수를 `count`로, 여러 절로 나뉜 페이지에는 절의 목록을 `outline`으로 넘깁니다. 제목 옆의 버튼은 `actions`, 제목 아래의 설명은 `lead` 슬롯에 넣습니다.
3. 데이터를 새로운 모양으로 바꿔야 하면 `src/lib/views/`에 함수를 만들고 페이지에서 부릅니다.
4. 다른 페이지에서 링크할 주소라면 `src/lib/catalog/links.ts`의 `link`에 추가합니다.

### 브라우저 동작 추가

`src/client/`에 파일을 만들고, 마크업이 있는 컴포넌트의 `<script>`에서 가져옵니다. 동작이 찾을 요소에는 `data-` 속성을 붙입니다. 요소는 `client/dom.ts`의 `make()`로 만듭니다. 이 함수는 글을 글자로만 넣으므로, 스펙에 적힌 이름이 HTML로 실행되지 않습니다.

모든 페이지에서 함께 쓰는 동작은 속성이나 컴포넌트를 붙이기만 하면 됩니다.

| 속성이나 컴포넌트 | 하는 일 |
| --- | --- |
| `data-scroll` | 내용이 상자보다 넓거나 길 때 키보드로 상자에 들어가 스크롤할 수 있게 합니다 |
| `<Menu>` | Esc를 누르거나 바깥을 누르면 메뉴를 닫고 초점을 되돌립니다 |
| `<Command>` | 명령과 복사 버튼을 보여 줍니다. 브라우저가 복사를 막으면 직접 복사할 글을 보여 줍니다 |

### 입력 칸과 표 추가

`components/ui/`의 `Field`, `Select`, `Check`, `Table`을 씁니다. 앞의 세 컴포넌트는 레이블과 도움말을 컨트롤에 연결합니다. `Table`에는 화면 낭독기가 읽을 이름을 반드시 넘겨야 합니다. 접근성 규칙은 [design.ko.md](design.ko.md#접근성)에 있습니다.

### 페이지에 필터 추가

1. 폼에 `components/filter/`의 `<FilterMenu fields={filterFields(t, ['team', 'domain'])} />`와 `<Applied />`를 넣습니다. 목록 페이지에는 둘이 모두 들어 있는 `<ListFilter>`를 쓰고, `<tr>`마다 `filterItem()`의 값을 `data-item`으로 적습니다.
2. 페이지의 스크립트에서는 주소를 열 때 `openFilter()`를, `listen()`이나 `onClear()`가 변경을 알릴 때 `storeFilter()`를 부릅니다(`client/filter/`). 짧은 예시는 `client/list-filter.ts`입니다.
3. 새 필드는 `platform/lib/filter.js`의 `FIELDS`, `src/lib/views/filters.ts`의 `filterFields()`, `openapi.yaml`의 `FilterCondition`에 추가합니다.

### 문구 추가와 수정

화면의 문구는 `src/i18n/messages/`에 언어마다 파일 하나로 있고, 화면별로 묶여 있습니다.

- `t('group.name')`으로 씁니다. `en.json`에 없는 이름을 쓰면 타입 검사가 실패합니다.
- 바뀌는 값은 중괄호로 적습니다. `"개정 {number}"`는 `t('...', { number })`로 씁니다.
- 수에 따라 달라지는 문구는 복수형마다 하나씩 적고, 수를 `count`로 넘깁니다. 영어는 `{ "one": "{count} result", "other": "{count} results" }`처럼 적고, 한국어는 `other`만 적습니다.
- 문장 안에 링크, 코드, 시각이 있으면 문구에 `<a>`, `<code>`, `<time>`을 적고 `<Text of="group.name" />`으로 보여 줍니다. 그러면 언어마다 어순을 다르게 쓸 수 있습니다.

스펙에 있는 이름과 설명은 번역하지 않습니다. 서버의 API(`/api/v1`)와 `/llms.txt`는 영어로만 제공합니다.

### 언어 추가

`src/i18n/messages/`에 `ja.json` 같은 파일을 하나 만들고 `en.json`의 모든 항목을 적습니다. 그러면 위쪽 `설정` 메뉴의 언어 목록에 나옵니다. 인증 프록시인 까치도 로그인 과정에서 안내 화면을 몇 가지 보여 주므로, `platform/kkachi/messages/`에도 같은 이름의 파일을 추가합니다.

포털은 `설정`에서 고른 언어(쿠키 `ojak-locale`), 브라우저의 언어, 영어의 순서로 언어를 정합니다. 링크 하나를 어느 언어를 쓰는 사람에게나 보낼 수 있도록 주소에는 언어를 넣지 않습니다.

### 색과 크기 변경

`src/styles/tokens.css`의 값을 고칩니다. `--color-card`는 `bg-card`, `border-card`, `fill-card`로, `--text-small`은 `text-small`로 씁니다. 어두운 테마의 값도 같은 파일에 있습니다. 색은 `design.md`와 `design.ko.md`에도 적혀 있으므로 함께 고칩니다.

모든 값을 이 파일에서 관리하도록 Tailwind의 기본 색, 글자 크기, 모서리 크기는 꺼 두었습니다. Tailwind는 모르는 클래스를 오류 없이 무시합니다. 토큰이 없는 색과 글자 크기 클래스는 `test/theme.test.js`가 찾습니다.

서비스 맵의 그림에는 Tailwind 클래스 대신 `map.css`의 선택자를 씁니다. 카드를 가리키면 선과 카드 수백 개의 모양이 함께 바뀌는데, 선택자를 쓰면 그림에 클래스 하나만 붙이면 됩니다.

## 확인

```sh
npm run check    # 타입과 서식
npm run format   # 서식을 고침
npm run build
cd .. && npm test
```

| `platform/test`의 테스트 | 확인하는 것 |
| --- | --- |
| `i18n.test.js` | 언어마다 항목, 넣는 값, 링크가 같은지. 쓰지 않는 항목이나 컴포넌트에 직접 적은 문구가 없는지 |
| `theme.test.js` | 색이 `design.md`와 같고 대비가 충분한지. 색 값을 `tokens.css`에만 적었는지 |
| `accessibility.test.js` | 모든 종류의 화면에서 레이블, 제목, 표, 영역의 이름, 다른 요소를 가리키는 속성 |
| `map.test.js` | 서비스 맵에 그리는 것과 그 자리 |
| `portal-server.test.js` | 실제 레지스트리에 연결한 페이지, API, 언어, 갱신 |
| `safety.test.js` | 스펙에 적힌 글이 HTML로 실행되지 않는지 |

`set:html`, `innerHTML`, 인라인 스크립트는 쓰지 않습니다. `layouts/Page.astro`의 Content Security Policy는 포털이 제공하는 스크립트만 허용합니다.

## 서비스 맵 검증

서비스 맵은 React Flow로 화면을 그릴 때와 이미지를 내보낼 때 같은 필터 결과와 Dagre 좌표를 사용합니다. 맵 아래 목록에서 현재 표시된 관계의 방향과 개수를 확인할 수 있습니다. 카드를 옮기면 URL에 저장된 위치만 바뀌고 카탈로그는 바뀌지 않습니다.

이벤트 하나의 관계만 표시하려면 페이지에 `FlowCanvas.astro`를 하나 배치합니다. `choose`에 이벤트 ID를 `focus`로 지정하고 깊이를 1로 설정합니다. 반환된 배치 정보가 있으면 `serviceFlow`로 그래프를 그리고, 없으면 반환된 안내 문구를 표시합니다. 드래그 핸들러를 생략하면 카드 위치가 고정됩니다.

브라우저에서 검증하려면 저장소 루트에서 다음 명령을 실행합니다. 테스트는 레지스트리에 연결하지 않고 로컬 커머스 예제의 스냅샷을 Chromium에 전달합니다. Chromium을 이미 설치했다면 `CHROMIUM_EXECUTABLE_PATH`에 실행 파일 경로를 지정하고 설치 단계를 건너뜁니다.

```sh
npm --prefix platform ci
cd platform/portal
npm ci
npm run build
npx playwright install chromium
node --test test/map-browser.mjs
```
