package app.dailies

import android.content.Context
import org.json.JSONObject
import java.net.URI

data class Game(
    val bit: Int,
    val name: String,
    val url: String,
    val addedDay: Long? = null,
    val reset: String? = null,
)

// Keep in sync with DEFAULT_GAMES in /app.js. `bit` is the game's permanent slot in saved progress.
val DEFAULT_GAMES = listOf(
    Game(0, "Wordle", "https://www.nytimes.com/games/wordle/index.html", reset = "local"),
    Game(1, "Krillion", "https://krillion.io", reset = "America/New_York"),
    Game(2, "Farflung", "https://farflung.game", reset = "local"),
    Game(3, "Plain", "https://playplain.app", reset = "America/New_York"),
    Game(4, "Chartered", "https://playchartered.com", reset = "local"),
)

private val KNOWN_HOST_RESETS = mapOf(
    "krillion.io" to "America/New_York",
    "playplain.app" to "America/New_York",
    "jetish.com" to "America/New_York",
    "hardle.org" to "UTC",
    "wafflegame.net" to "UTC",
    "semantle.com" to "UTC",
    "timeguessr.com" to "UTC",
    "chronophoto.app" to "UTC",
    "catfishing.net" to "UTC",
    "nerdlegame.com" to "UTC",
    "boxofficega.me" to "UTC",
    "playchainle.com" to "America/New_York",
    "cosmillion.com" to "America/New_York",
    "stranded.run" to "America/New_York",
    "clueffygame.app" to "America/New_York",
    "kabloom.io" to "America/New_York",
    "peakle.net" to "America/New_York",
    "factle.app" to "America/New_York",
    "murdle.com" to "America/Los_Angeles",
)

private val KNOWN_NAME_RESETS = mapOf(
    "krillion" to "America/New_York",
    "plain" to "America/New_York",
    "hardle" to "UTC",
    "octordle" to "UTC",
    "waffle" to "UTC",
    "semantle" to "UTC",
    "spelling bee" to "America/New_York@03:00",
    "letter boxed" to "America/New_York@03:00",
    "chainle" to "America/New_York",
    "timeguessr" to "UTC",
    "uncommet" to "America/New_York",
    "cosmillion" to "America/New_York",
    "stranded" to "America/New_York",
    "clueffy" to "America/New_York",
    "kabloom" to "America/New_York",
    "peakle" to "America/New_York",
    "chronophoto" to "UTC",
    "catfishing" to "UTC",
    "factle" to "America/New_York",
    "nerdle" to "UTC",
    "nyt mini" to "America/New_York",
    "murdle" to "America/Los_Angeles",
    "box office" to "UTC",
    "cinematrix" to "America/New_York",
)

fun Game.resolvedReset(): String {
    val explicit = reset?.trim().orEmpty()
    if (explicit.isNotEmpty()) return explicit
    KNOWN_NAME_RESETS[name.trim().lowercase()]?.let { return it }
    val host = try { URI(url).host?.lowercase()?.removePrefix("www.") ?: "" } catch (_: Exception) { "" }
    if (host.isNotEmpty()) KNOWN_HOST_RESETS[host]?.let { return it }
    return "local"
}

/** The user's game list, edited in the web page. Same JSON as the website: {"next":n,"games":[{bit,name,url,blurb,reset}]}. */
object Games {
    private const val KEY = "games"

    fun raw(ctx: Context): String = Store.prefs(ctx).getString(KEY, "") ?: ""

    fun setRaw(ctx: Context, value: String) {
        Store.prefs(ctx).edit().putString(KEY, value).commit()
    }

    fun load(ctx: Context): List<Game> {
        val s = raw(ctx)
        if (s.isBlank()) return DEFAULT_GAMES
        return try {
            val arr = JSONObject(s).getJSONArray("games")
            (0 until arr.length()).map {
                val g = arr.getJSONObject(it)
                val added = g.optLong("addedDay", -1L).takeIf { d -> d > 0L }
                val reset = g.optString("reset", "").takeIf { r -> r.isNotBlank() }
                Game(g.getInt("bit"), g.getString("name"), g.getString("url"), added, reset)
            }
        } catch (_: Exception) {
            DEFAULT_GAMES
        }
    }
}
