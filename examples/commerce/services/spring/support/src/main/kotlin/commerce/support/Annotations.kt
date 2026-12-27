package commerce.support

/** 제한 API. 적힌 서비스만 호출할 수 있다. 컨트롤러에 적으면 그 안의 모든 API에 적용하고, 메서드에 적은 것이 우선한다. */
@Target(AnnotationTarget.FUNCTION, AnnotationTarget.CLASS)
@Retention(AnnotationRetention.RUNTIME)
annotation class AllowCallers(vararg val value: String)
