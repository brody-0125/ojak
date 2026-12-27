// 지원하는 언어. 언어를 추가하려면 이 폴더에 파일 하나를 만들고 여기에 적는다.
import go from './go.js';
import java from './java.js';
import kotlin from './kotlin.js';
import rust from './rust.js';
import typescript from './typescript.js';

/** ojak init은 이 순서로 프로젝트 파일을 찾는다. */
export const LANGUAGES = { kotlin, java, go, rust, typescript };
