package app.dailies

import android.content.Context
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.time.LocalDate
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * Progress = map of day number (days since 1970-01-01, local date) to a bitmask of games played.
 * Stored as the same string the website keeps in its cookie: "2.<startDay base36>.<width>.<base32 per day>".
 * The app's WebView and the widgets both read and write it here.
 */
object Store {
    private const val PREFS = "dailies"
    private const val KEY = "data"
    private const val KEY_SCORES = "scores"
    private const val KEY_SYNC = "sync"
    private const val KEEP_DAYS = 400L

    fun today(): Long = LocalDate.now().toEpochDay()

    fun gameToday(game: Game): Long {
        val spec = game.resolvedReset()
        val parts = spec.split("@", limit = 2)
        val tzPart = parts[0].ifBlank { "local" }
        var resetH = 0
        var resetM = 0
        if (parts.size == 2) {
            val hm = parts[1].split(":")
            resetH = hm.getOrNull(0)?.toIntOrNull()?.coerceIn(0, 23) ?: 0
            resetM = hm.getOrNull(1)?.toIntOrNull()?.coerceIn(0, 59) ?: 0
        }
        val zone = if (tzPart == "local") {
            ZoneId.systemDefault()
        } else {
            try { ZoneId.of(tzPart) } catch (_: Exception) { ZoneId.systemDefault() }
        }
        val zdt = ZonedDateTime.now(zone)
        var dn = zdt.toLocalDate().toEpochDay()
        if (zdt.hour * 60 + zdt.minute < resetH * 60 + resetM) dn -= 1L
        return dn
    }

    fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun raw(ctx: Context): String = prefs(ctx).getString(KEY, "") ?: ""

    @Synchronized
    fun setRaw(ctx: Context, value: String) {
        prefs(ctx).edit().putString(KEY, value).commit()
    }

    fun rawScores(ctx: Context): String = prefs(ctx).getString(KEY_SCORES, "") ?: ""

    @Synchronized
    fun setRawScores(ctx: Context, value: String) {
        prefs(ctx).edit().putString(KEY_SCORES, value).commit()
    }

    fun rawSyncConfig(ctx: Context): String = prefs(ctx).getString(KEY_SYNC, "") ?: ""

    @Synchronized
    fun setRawSyncConfig(ctx: Context, value: String) {
        prefs(ctx).edit().putString(KEY_SYNC, value).commit()
    }

    /** Sync local state with the configured server and store the response. */
    fun syncWithServer(ctx: Context, pushLocal: Boolean = true, merge: Boolean = true) {
        val rawCfg = rawSyncConfig(ctx)
        if (rawCfg.isBlank()) return
        try {
            val cfg = JSONObject(rawCfg)
            val serverUrl = cfg.optString("serverUrl", "").trimEnd('/')
            val token = cfg.optString("token", "")
            if (serverUrl.isBlank() || token.isBlank()) return

            val conn = (URL("$serverUrl/api/sync").openConnection() as HttpURLConnection).apply {
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Authorization", "Bearer $token")
                if (pushLocal) {
                    requestMethod = "PUT"
                    doOutput = true
                    setRequestProperty("Content-Type", "application/json")
                } else {
                    requestMethod = "GET"
                }
            }
            if (pushLocal) {
                val body = JSONObject().apply {
                    put("progress", raw(ctx))
                    put("games", Games.raw(ctx))
                    put("scores", rawScores(ctx))
                    put("merge", merge)
                }.toString()
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(body) }
            }
            if (conn.responseCode in 200..299) {
                val respText = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
                val resp = JSONObject(respText)
                val p = resp.optString("progress", "")
                if (p.isNotBlank()) setRaw(ctx, p)
                val g = resp.optString("games", "")
                if (g.isNotBlank()) Games.setRaw(ctx, g)
                val s = resp.optString("scores", "")
                if (s.isNotBlank()) setRawScores(ctx, s)
            }
            conn.disconnect()
        } catch (_: Exception) {
            // Offline or unreachable — will sync next time
        }
    }

    fun todayScores(ctx: Context, games: List<Game> = Games.load(ctx)): Map<Int, String> {
        val out = HashMap<Int, String>()
        val cache = HashMap<Long, Map<Int, String>>()
        for (g in games) {
            val d = gameToday(g)
            val dayMap = cache.getOrPut(d) { scoresForDay(ctx, d) }
            dayMap[g.bit]?.let { out[g.bit] = it }
        }
        return out
    }

    fun scoresForDay(ctx: Context, day: Long): Map<Int, String> {
        val raw = rawScores(ctx)
        if (raw.isBlank()) return emptyMap()
        return try {
            val root = JSONObject(raw)
            val dayObj = root.optJSONObject(day.toString()) ?: return emptyMap()
            val map = HashMap<Int, String>()
            val keys = dayObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val bit = k.toIntOrNull() ?: continue
                val s = dayObj.optString(k, "")
                if (s.isNotBlank()) map[bit] = s
            }
            map
        } catch (_: Exception) {
            emptyMap()
        }
    }

    fun load(ctx: Context): Map<Long, Int> = decode(raw(ctx))

    fun has(days: Map<Long, Int>, bit: Int, day: Long = today()) =
        ((days[day] ?: 0) and (1 shl bit)) != 0

    fun hasActive(days: Map<Long, Int>, game: Game) = has(days, game.bit, gameToday(game))

    fun gamesOnDay(days: Map<Long, Int>, games: List<Game>, day: Long = today()): List<Game> =
        games.filter { g -> (g.addedDay == null || day >= g.addedDay || has(days, g.bit, day)) && (day <= gameToday(g) || has(days, g.bit, day)) }

    fun countActive(days: Map<Long, Int>, games: List<Game>) =
        games.count { hasActive(days, it) }

    fun count(days: Map<Long, Int>, games: List<Game>, day: Long = today()) =
        gamesOnDay(days, games, day).count { has(days, it.bit, day) }

    /** 0 = nothing, 5 = everything; same steps as the website's history grid. */
    fun level(count: Int, total: Int): Int =
        if (count == 0 || total == 0) 0 else maxOf(1, Math.round(count * 5f / total))

    fun streak(days: Map<Long, Int>, bit: Int): Int {
        var d = today()
        if (!has(days, bit, d)) d-- // not played yet today doesn't break it
        var n = 0
        while (has(days, bit, d)) { n++; d-- }
        return n
    }

    private fun full(days: Map<Long, Int>, games: List<Game>, day: Long): Boolean {
        val dayGames = gamesOnDay(days, games, day)
        return dayGames.isNotEmpty() && dayGames.all { has(days, it.bit, day) }
    }

    /** Days in a row where every game was played (today counts once it's complete). */
    fun fullStreak(days: Map<Long, Int>, games: List<Game>): Int {
        var d = today()
        if (!full(days, games, d)) d--
        var n = 0
        while (full(days, games, d)) { n++; d-- }
        return n
    }

    fun bestFullStreak(days: Map<Long, Int>, games: List<Game>): Int {
        var best = 0; var run = 0; var prev = Long.MIN_VALUE
        for (d in days.keys.sorted()) {
            if (!full(days, games, d)) { run = 0; continue }
            run = if (d == prev + 1) run + 1 else 1
            prev = d
            best = maxOf(best, run)
        }
        return best
    }

    @Synchronized
    fun set(ctx: Context, bit: Int, day: Long, on: Boolean) {
        val days = load(ctx).toMutableMap()
        val m = days[day] ?: 0
        val next = if (on) m or (1 shl bit) else m and (1 shl bit).inv()
        if (next == 0) days.remove(day) else days[day] = next
        setRaw(ctx, encode(days))
    }

    @Synchronized
    fun toggle(ctx: Context, bit: Int, day: Long = today()) = set(ctx, bit, day, !has(load(ctx), bit, day))

    fun encode(days: Map<Long, Int>): String {
        val keys = days.filterValues { it != 0 }.keys
        if (keys.isEmpty()) return ""
        val end = keys.max()
        val start = maxOf(keys.min(), end - KEEP_DAYS)
        val bits = 32 - Integer.numberOfLeadingZeros(keys.maxOf { days[it] ?: 0 })
        val w = maxOf(1, (bits + 4) / 5)
        val sb = StringBuilder()
        for (d in start..end) sb.append(Integer.toString(days[d] ?: 0, 32).padStart(w, '0'))
        return "2.${java.lang.Long.toString(start, 36)}.$w.$sb"
    }

    fun decode(s: String): Map<Long, Int> {
        val p = s.split(".")
        if (p.size < 4 || p[0] != "2" || p[3].isEmpty()) return emptyMap()
        val start = p[1].toLongOrNull(36) ?: return emptyMap()
        val w = p[2].toIntOrNull()?.takeIf { it > 0 } ?: return emptyMap()
        val body = p[3]
        val out = HashMap<Long, Int>()
        var i = 0
        while (i * w < body.length) {
            val m = body.substring(i * w, minOf(body.length, i * w + w)).toIntOrNull(32) ?: 0
            if (m != 0) out[start + i] = m
            i++
        }
        return out
    }
}
