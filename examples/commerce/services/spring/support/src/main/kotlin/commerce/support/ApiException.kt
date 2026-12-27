package commerce.support

class ApiException(val status: Int, val code: String, detail: String) : RuntimeException(detail)
