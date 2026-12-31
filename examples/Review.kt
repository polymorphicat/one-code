package review

/** @param name Display label */
data class User(val name: String?)

@Deprecated("Use greeting")
suspend fun label(user: User): String {
    /* outer /* nested */ still a comment */
    val names = listOf("Ada", "Lin")
    val message = """Hello ${names.map { it.uppercase() }}
        ${user.name ?: "guest"}"""
    return message.trimIndent()
}
