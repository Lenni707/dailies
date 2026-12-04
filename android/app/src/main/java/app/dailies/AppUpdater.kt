package app.dailies

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

object AppUpdater {
    private const val VERSION_JSON_URL =
        "https://github.com/Lenni707/dailies/releases/download/android/version.json"
    private const val GITHUB_RELEASE_API =
        "https://api.github.com/repos/Lenni707/dailies/releases/tags/android"
    private const val DEFAULT_APK_URL =
        "https://github.com/Lenni707/dailies/releases/download/android/dailies.apk"

    fun currentVersionCode(ctx: Context): Long {
        val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ctx.packageManager.getPackageInfo(ctx.packageName, PackageManager.PackageInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        }
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            info.versionCode.toLong()
        }
    }

    fun currentVersionName(ctx: Context): String {
        val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ctx.packageManager.getPackageInfo(ctx.packageName, PackageManager.PackageInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            ctx.packageManager.getPackageInfo(ctx.packageName, 0)
        }
        return info.versionName ?: "1.0.0"
    }

    fun versionInfoJson(ctx: Context): String = JSONObject().apply {
        put("versionName", currentVersionName(ctx))
        put("versionCode", currentVersionCode(ctx))
    }.toString()

    /** Checks GitHub Releases for a newer Android APK build. Runs synchronously (call on IO thread). */
    fun checkForUpdate(ctx: Context): String {
        val curCode = currentVersionCode(ctx)
        val curName = currentVersionName(ctx)

        return try {
            val remote = fetchFromVersionJson() ?: fetchFromGitHubApi()
            if (remote == null) {
                JSONObject().apply {
                    put("error", "Could not reach GitHub Releases.")
                    put("currentVersion", curName)
                    put("currentCode", curCode)
                }.toString()
            } else {
                val latestCode = remote.optLong("versionCode", 0L)
                val latestName = remote.optString("versionName", "1.0.$latestCode")
                val apkUrl = remote.optString("url", DEFAULT_APK_URL).ifBlank { DEFAULT_APK_URL }
                val notes = remote.optString("notes", "")
                JSONObject().apply {
                    put("currentVersion", curName)
                    put("currentCode", curCode)
                    put("latestVersion", latestName)
                    put("latestCode", latestCode)
                    put("updateAvailable", latestCode > curCode)
                    put("downloadUrl", apkUrl)
                    put("notes", notes)
                }.toString()
            }
        } catch (e: Exception) {
            JSONObject().apply {
                put("error", e.message ?: "Update check failed.")
                put("currentVersion", curName)
                put("currentCode", curCode)
            }.toString()
        }
    }

    private fun fetchFromVersionJson(): JSONObject? {
        return try {
            val text = httpGetText(VERSION_JSON_URL) ?: return null
            val obj = JSONObject(text)
            if (obj.optLong("versionCode", 0L) > 0L) obj else null
        } catch (_: Exception) {
            null
        }
    }

    private fun fetchFromGitHubApi(): JSONObject? {
        return try {
            val text = httpGetText(GITHUB_RELEASE_API) ?: return null
            val rel = JSONObject(text)
            val title = rel.optString("name", "")
            val body = rel.optString("body", "")
            val buildRegex = Regex("""build\s+(\d+)""", RegexOption.IGNORE_CASE)
            val match = buildRegex.find(title) ?: buildRegex.find(body)
            val code = match?.groupValues?.getOrNull(1)?.toLongOrNull() ?: return null

            var apkUrl = DEFAULT_APK_URL
            val assets = rel.optJSONArray("assets")
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val a = assets.getJSONObject(i)
                    val name = a.optString("name", "")
                    if (name.endsWith(".apk", ignoreCase = true)) {
                        apkUrl = a.optString("browser_download_url", DEFAULT_APK_URL)
                        break
                    }
                }
            }
            JSONObject().apply {
                put("versionCode", code)
                put("versionName", "1.0.$code")
                put("url", apkUrl)
                put("notes", body.lineSequence().firstOrNull().orEmpty())
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun httpGetText(urlStr: String): String? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            instanceFollowRedirects = true
            connectTimeout = 8000
            readTimeout = 8000
            setRequestProperty("Accept", "application/json")
            setRequestProperty("User-Agent", "Dailies-Android")
        }
        return try {
            if (conn.responseCode in 200..299) {
                conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else {
                null
            }
        } finally {
            conn.disconnect()
        }
    }

    /** Downloads the APK into app cache and launches the system package installer. */
    fun downloadAndInstall(
        activity: Activity,
        downloadUrl: String,
        onProgress: (Int) -> Unit,
        onStatus: (String, String) -> Unit,
    ) {
        val url = downloadUrl.ifBlank { DEFAULT_APK_URL }
        if (!url.startsWith("https://github.com/Lenni707/dailies/") &&
            !url.startsWith("https://objects.githubusercontent.com/")
        ) {
            onStatus("error", "Untrusted download URL.")
            return
        }

        if (!activity.packageManager.canRequestPackageInstalls()) {
            onStatus("permission", "Allow installing updates for Dailies in Settings, then tap Update again.")
            activity.runOnUiThread {
                try {
                    val intent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${activity.packageName}"),
                    )
                    activity.startActivity(intent)
                } catch (_: Exception) {
                }
            }
            return
        }

        try {
            onStatus("downloading", "Downloading update…")
            val updatesDir = File(activity.cacheDir, "updates").apply { mkdirs() }
            val outFile = File(updatesDir, "dailies-update.apk")
            if (outFile.exists()) outFile.delete()

            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = true
                connectTimeout = 15000
                readTimeout = 30000
                setRequestProperty("User-Agent", "Dailies-Android")
            }
            try {
                if (conn.responseCode !in 200..299) {
                    onStatus("error", "Download failed (HTTP ${conn.responseCode}).")
                    return
                }
                val total = conn.contentLengthLong
                var downloaded = 0L
                var lastPct = -1
                conn.inputStream.use { input ->
                    FileOutputStream(outFile).use { output ->
                        val buf = ByteArray(16 * 1024)
                        while (true) {
                            val read = input.read(buf)
                            if (read <= 0) break
                            output.write(buf, 0, read)
                            downloaded += read
                            if (total > 0) {
                                val pct = ((downloaded * 100) / total).toInt().coerceIn(0, 100)
                                if (pct != lastPct) {
                                    lastPct = pct
                                    onProgress(pct)
                                }
                            }
                        }
                    }
                }
            } finally {
                conn.disconnect()
            }

            onProgress(100)
            onStatus("installing", "Opening installer…")

            val apkUri = FileProvider.getUriForFile(
                activity,
                "${activity.packageName}.fileprovider",
                outFile,
            )
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.runOnUiThread {
                try {
                    activity.startActivity(installIntent)
                } catch (e: Exception) {
                    onStatus("error", "Could not launch installer: ${e.message}")
                }
            }
        } catch (e: Exception) {
            onStatus("error", e.message ?: "Download failed.")
        }
    }
}
