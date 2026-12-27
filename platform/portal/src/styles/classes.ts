// 여러 곳에서 같은 모양으로 쓰는 클래스 묶음. Astro 컴포넌트와 브라우저에서 만드는 요소가 함께 쓴다.
// 한 컴포넌트에서만 쓰는 클래스는 그 컴포넌트에 적는다.
/** 입력 칸의 테두리, 바탕, 글자색 */
const outline = 'border border-control-border bg-card text-text';
/** 버튼과 입력 칸은 높이가 같다. 손가락으로 누르는 화면에서는 키우고, iOS가 입력 칸을 확대하지 않게 글자도 키운다. */
const size = 'min-h-control pointer-coarse:min-h-touch pointer-coarse:text-touch';

/** 잘못 적은 칸은 테두리를 바꾸고, 이유는 브라우저가 말풍선으로 알려 준다. */
export const input = `min-w-0 rounded-control px-2.5 py-1 ${outline} ${size} enabled:hover:border-text read-only:bg-sunken user-invalid:border-bad`;
export const select = `min-w-0 cursor-pointer rounded-control px-2 py-1 ${outline} ${size} hover:border-text`;
export const codeInput = `w-full font-mono text-code ${input}`;

const shape = `inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-control border border-transparent font-medium whitespace-nowrap no-underline ${size}`;
/**
 * 화면에 보이는 것만 바꾸거나 다른 곳으로 가는 버튼. 테두리 없이 옅은 바탕으로 구분한다.
 * 투명한 테두리는 색을 직접 정하는 고대비 화면에서 버튼의 자리를 보여 준다.
 */
export const button = `${shape} bg-text/6 px-3 py-1 text-text hover:bg-text/10 active:bg-text/15`;
/** 도구 모음이나 줄 끝에 두는 버튼. 가리킬 때만 바탕이 보인다. */
export const quietButton = `${shape} px-2.5 py-1 text-text hover:bg-text/6 active:bg-text/10`;
/** 그림만 있는 버튼. 이름은 aria-label과 title에 적는다. */
export const iconButton = `${shape} min-w-control px-2 py-1 text-muted hover:bg-text/6 hover:text-text active:bg-text/10 pointer-coarse:min-w-touch`;
/** 맵처럼 그림 위에 뜨는 버튼 */
export const floatingButton = `${shape} min-w-control border-border! bg-card px-2 py-1 text-text shadow-float hover:bg-sunken active:bg-border pointer-coarse:min-w-touch`;
/** 폼을 보내는 버튼. 처리하는 동안 disabled 대신 aria-disabled를 써서 키보드 초점을 잃지 않게 한다. */
export const submitButton = `${shape} justify-self-start bg-primary px-4 py-1 text-on-primary hover:bg-primary-hover active:bg-primary-active aria-disabled:cursor-default aria-disabled:bg-primary aria-disabled:opacity-60`;
export const menuItem = `flex w-full cursor-pointer items-center gap-2 rounded-small px-3 py-1 text-left hover:bg-text/6 active:bg-text/10 ${size}`;
export const textButton = 'min-h-6 cursor-pointer text-accent underline';

/** 체크박스. 이름표까지 누를 수 있게 label 안에 두고 줄의 높이를 지킨다. */
export const checkbox = 'size-4.5 shrink-0 cursor-pointer accent-primary pointer-coarse:size-5.5';
export const checkLine = 'flex min-h-7 cursor-pointer items-center gap-2 pointer-coarse:min-h-touch';

/** 입력 칸 위의 이름표와 아래의 도움말 */
export const fieldLabel = 'text-small font-medium';
export const hint = 'm-0 text-small text-muted';

const badgeShape =
  'inline-block rounded-pill border border-transparent px-2 align-[0.08em] text-badge leading-relaxed font-medium whitespace-nowrap';
/** 상태를 알리는 라벨. 색만으로 구분하지 않게 낱말을 함께 적는다. */
export const badge = {
  /** 따로 살필 것이 없는 보통 상태. 눈에 띄지 않게 테두리 없이 적는다. */
  quiet: 'text-small text-muted',
  plain: `${badgeShape} bg-text/8 text-text`,
  ok: `${badgeShape} bg-ok/12 text-ok`,
  bad: `${badgeShape} bg-bad/12 text-bad`,
  warn: `${badgeShape} bg-warn/12 text-warn`,
};

/** 한 줄에 늘어놓고 좁으면 다음 줄로 넘긴다. */
export const row = 'flex flex-wrap items-baseline gap-x-3 gap-y-2';
export const codes = 'flex flex-wrap gap-x-1.5 gap-y-1';
export const notice = 'rounded-control bg-warn/12 px-3.5 py-2';
/** 표에서 수를 적는 칸 */
export const number = 'text-right tabular-nums';
/** 가로로 넘치는 상자. 넘칠 때는 client/scrollable.ts가 키보드로 움직일 수 있게 한다. */
export const scrollable = 'overflow-x-auto';

/** 목록과 검색 결과의 항목. 이름을 진하게 적고, 경로나 설명은 이름 아래에 작게 적는다. 줄 전체가 링크처럼 눌린다. */
export const itemName = 'text-body font-medium text-text no-underline hover:underline';
/** 줄 안에 있는 다른 링크. 항목의 이름보다 눈에 띄지 않게 한다. */
export const itemLink = 'text-text no-underline hover:underline';
export const itemDetail = 'mt-0.5 block text-small text-muted wrap-anywhere';
/** 카드 하나가 링크인 것 */
export const linkCard =
  'relative rounded-panel border border-border bg-card p-4 hover:bg-text/4 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent';
/** 카드의 링크를 카드 전체로 넓힌다. 초점은 카드에 그린다. */
export const wholeCard = 'font-medium text-text no-underline after:absolute after:inset-0 focus-visible:outline-0';
export const itemPath = 'font-mono text-code';
/** 표가 좁으면 숨기고 이름 아래에 옮겨 적는 열과, 옮겨 적은 것. 화면이 넓어도 드로어를 열면 표가 좁아진다. */
export const wideOnly = '@max-[44rem]:hidden';
export const narrowOnly = '@min-[44rem]:hidden';
