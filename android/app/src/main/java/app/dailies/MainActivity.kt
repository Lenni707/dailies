package app.dailies

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.io.File

class MainActivity : Activity() {
    private lateinit var web: WebView
    private val scope = MainScope()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val root = FrameLayout(this)
        web = WebView(this)
        root.addView(web)
        setContentView(root)

        // Draw edge to edge, but keep the page clear of the status and navigation bars.
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val night = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
            Configuration.UI_MODE_NIGHT_YES
        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        val loader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        web.setBackgroundColor(getColor(R.color.app_bg))
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                loader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == WebViewAssetLoader.DEFAULT_DOMAIN) return false
                openExternal(request.url)
                return true
            }

        }
        web.addJavascriptInterface(Bridge(), "DailiesAndroid")
        web.loadUrl("https://${WebViewAssetLoader.DEFAULT_DOMAIN}/assets/index.html")
    }

    override fun onResume() {
        super.onResume()
        // pick up anything ticked in a widget while we were away
        web.evaluateJavascript("window.dailiesRefresh && window.dailiesRefresh()", null)
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (this::web.isInitialized && web.canGoBack()) {
            web.goBack()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        scope.cancel()
        web.destroy()
        super.onDestroy()
    }

    private fun openExternal(uri: Uri) {
        if (uri.scheme != "https" && uri.scheme != "http") return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: Exception) {
        }
    }

    inner class Bridge {
        @JavascriptInterface
        fun load(): String = Store.raw(applicationContext)

        @JavascriptInterface
        fun save(value: String) {
            Store.setRaw(applicationContext, value)
            scope.launch { refreshWidgets(applicationContext) }
        }

        @JavascriptInterface
        fun loadGames(): String = Games.raw(applicationContext)

        @JavascriptInterface
        fun saveGames(value: String) {
            Games.setRaw(applicationContext, value)
            scope.launch { refreshWidgets(applicationContext) }
        }

        @JavascriptInterface
        fun loadScores(): String = Store.rawScores(applicationContext)

        @JavascriptInterface
        fun saveScores(value: String) {
            Store.setRawScores(applicationContext, value)
            scope.launch { refreshWidgets(applicationContext) }
        }

        @JavascriptInterface
        fun loadSyncConfig(): String = Store.rawSyncConfig(applicationContext)

        @JavascriptInterface
        fun saveSyncConfig(value: String) {
            Store.setRawSyncConfig(applicationContext, value)
        }

        @JavascriptInterface
        fun readClipboard(): String {
            val clipboard = getSystemService(ClipboardManager::class.java)
            val clip = clipboard.primaryClip ?: return ""
            if (clip.itemCount == 0) return ""
            return clip.getItemAt(0).text?.toString().orEmpty()
        }

        @JavascriptInterface
        fun copyClipboard(text: String) {
            val clipboard = getSystemService(ClipboardManager::class.java)
            clipboard.setPrimaryClip(ClipData.newPlainText("Dailies", text))
        }

        @JavascriptInterface
        fun shareImage(dataUrl: String, caption: String) {
            scope.launch(Dispatchers.IO) {
                try {
                    val base64Part = dataUrl.substringAfter("base64,", "")
                    if (base64Part.isBlank()) return@launch
                    val bytes = Base64.decode(base64Part, Base64.DEFAULT)
                    val dir = File(cacheDir, "share").apply { mkdirs() }
                    val file = File(dir, "dailies-share.png")
                    file.writeBytes(bytes)
                    val uri = FileProvider.getUriForFile(
                        applicationContext,
                        "${packageName}.fileprovider",
                        file,
                    )
                    val intent = Intent(Intent.ACTION_SEND).apply {
                        type = "image/png"
                        putExtra(Intent.EXTRA_STREAM, uri)
                        if (caption.isNotBlank()) putExtra(Intent.EXTRA_TEXT, caption)
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    }
                    runOnUiThread {
                        try {
                            startActivity(Intent.createChooser(intent, "Share Dailies card"))
                        } catch (_: Exception) {
                        }
                    }
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun open(url: String) {
            runOnUiThread { openExternal(Uri.parse(url)) }
        }

        @JavascriptInterface
        fun appVersion(): String = AppUpdater.versionInfoJson(applicationContext)

        @JavascriptInterface
        fun checkForUpdate() {
            scope.launch(Dispatchers.IO) {
                val resultJson = AppUpdater.checkForUpdate(applicationContext)
                runOnUiThread {
                    if (!isDestroyed) {
                        web.evaluateJavascript(
                            "window.dailiesUpdateResult && window.dailiesUpdateResult($resultJson)",
                            null,
                        )
                    }
                }
            }
        }

        @JavascriptInterface
        fun downloadAndInstallUpdate(url: String) {
            scope.launch(Dispatchers.IO) {
                AppUpdater.downloadAndInstall(
                    activity = this@MainActivity,
                    downloadUrl = url,
                    onProgress = { pct ->
                        runOnUiThread {
                            if (!isDestroyed) {
                                web.evaluateJavascript(
                                    "window.dailiesUpdateProgress && window.dailiesUpdateProgress($pct)",
                                    null,
                                )
                            }
                        }
                    },
                    onStatus = { state, msg ->
                        val jsState = JSONObject.quote(state)
                        val jsMsg = JSONObject.quote(msg)
                        runOnUiThread {
                            if (!isDestroyed) {
                                web.evaluateJavascript(
                                    "window.dailiesUpdateStatus && window.dailiesUpdateStatus($jsState, $jsMsg)",
                                    null,
                                )
                            }
                        }
                    },
                )
            }
        }
    }
}
