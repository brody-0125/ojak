// orval이 부르는 함수. 앱마다 다르게 하려면 이 파일만 고친다.
import { http, type ApiError } from '@front/http';
export { http };
export type ErrorType<T> = ApiError<T>;
