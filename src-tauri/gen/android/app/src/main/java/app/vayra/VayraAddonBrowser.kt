package app.vayra

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject

/**
 * In-app dark marine browser dialog for configuring Stremio-protocol addons.
 * Attached to the main Tauri WebView as `window.VayraAddonBrowser`; captured
 * addon URLs are delivered back via `window.__VAYRA_ADDON_CAPTURE__(quotedUrl)`.
 */
class VayraAddonBrowser(private val activity: Activity, private val mainWebView: WebView) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val canvasColor = Color.parseColor("#0C141B")
    private val barColor = Color.parseColor("#111C26")
    private val borderColor = Color.parseColor("#1F3040")
    private val textPrimary = Color.parseColor("#EAF0F6")
    private val textMuted = Color.parseColor("#9EB0C2")

    private var dialog: Dialog? = null
    private var browserWebView: WebView? = null
    private var titleView: TextView? = null
    private var progressBar: ProgressBar? = null
    private var currentUrl: String? = null
    private var fallbackTitle: String = "Addon"
    private var capturedForSession = false

    @Volatile
    private var openState = false

    // Minimal bridge exposed ONLY to the addon configure WebView.
    inner class CaptureBridge {
        @JavascriptInterface
        fun capture(url: String) {
            mainHandler.post { maybeCaptureUrl(url) }
        }
    }

    // ---- JS contract on main Tauri WebView --------------------------------

    @JavascriptInterface
    fun open(url: String, title: String) {
        val trimmed = url.trim()
        if (trimmed.isEmpty()) return
        mainHandler.post { openInternal(trimmed, title.trim()) }
    }

    @JavascriptInterface
    fun close() {
        mainHandler.post { closeInternal() }
    }

    @JavascriptInterface
    fun isOpen(): Boolean = openState

    // ---- Activity integration (main thread) -------------------------------

    fun handleBack(): Boolean {
        if (!openState) return false
        val wv = browserWebView
        if (wv != null && wv.canGoBack()) {
            wv.goBack()
        } else {
            closeInternal()
        }
        return true
    }

    fun release() {
        mainHandler.post { destroyInternal() }
    }

    // ---- Internals (main thread) ------------------------------------------

    private fun openInternal(url: String, title: String) {
        if (activity.isFinishing || activity.isDestroyed) return

        if (isAddonCaptureUrl(url)) {
            deliverCapturedUrl(normalizeCapturedUrl(url))
            return
        }

        val parsed = Uri.parse(url)
        val scheme = parsed.scheme?.lowercase() ?: ""
        if (scheme != "http" && scheme != "https") return

        capturedForSession = false
        fallbackTitle = title.ifEmpty { parsed.host ?: "Addon" }
        currentUrl = url

        val dlg = ensureDialog()
        titleView?.text = fallbackTitle
        progressBar?.progress = 0
        progressBar?.visibility = View.VISIBLE

        if (!dlg.isShowing) {
            dlg.show()
        }
        openState = true
        browserWebView?.loadUrl(url)
    }

    private fun closeInternal() {
        openState = false
        val dlg = dialog
        if (dlg != null && dlg.isShowing) {
            try {
                dlg.dismiss()
            } catch (_: Exception) {
            }
        }
        browserWebView?.stopLoading()
    }

    private fun destroyInternal() {
        closeInternal()
        val wv = browserWebView
        if (wv != null) {
            try {
                wv.stopLoading()
                (wv.parent as? ViewGroup)?.removeView(wv)
                wv.destroy()
            } catch (_: Exception) {
            }
        }
        browserWebView = null
        titleView = null
        progressBar = null
        dialog = null
        currentUrl = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureDialog(): Dialog {
        val existing = dialog
        if (existing != null && browserWebView != null) return existing

        val dlg = object : Dialog(activity, android.R.style.Theme_NoTitleBar_Fullscreen) {
            @Deprecated("Deprecated in Java")
            override fun onBackPressed() {
                if (!this@VayraAddonBrowser.handleBack()) {
                    super.onBackPressed()
                }
            }
        }
        dlg.setCanceledOnTouchOutside(false)
        dlg.setOnDismissListener {
            openState = false
        }

        dlg.window?.apply {
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setBackgroundDrawableResource(android.R.color.transparent)
            addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS)
            statusBarColor = barColor
            navigationBarColor = canvasColor
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                attributes = attributes.apply {
                    layoutInDisplayCutoutMode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                    } else {
                        WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                    }
                }
            }
            @Suppress("DEPRECATION")
            setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE)
            WindowCompat.setDecorFitsSystemWindows(this, false)
            WindowInsetsControllerCompat(this, decorView).apply {
                isAppearanceLightStatusBars = false
                isAppearanceLightNavigationBars = false
            }
        }

        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(canvasColor)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        val topBar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(barColor)
            minimumHeight = dp(52)
            setPadding(dp(4), 0, dp(4), 0)
        }

        val closeBtn = makeBarButton("\u2715", "Close") { closeInternal() }
        val tvTitle = TextView(activity).apply {
            text = fallbackTitle
            setTextColor(textPrimary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(8), 0, dp(8), 0)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val reloadBtn = makeBarButton("\u21BB", "Reload") { browserWebView?.reload() }
        val extBtn = makeBarButton("\u2197", "Open in browser") { openExternalBrowser() }

        topBar.addView(closeBtn)
        topBar.addView(tvTitle)
        topBar.addView(reloadBtn)
        topBar.addView(extBtn)

        val divider = View(activity).apply {
            setBackgroundColor(borderColor)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1))
        }

        val progress = ProgressBar(activity, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progress = 0
            setBackgroundColor(barColor)
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(2))
        }

        val wv = WebView(activity).apply {
            val browserView = this
            setBackgroundColor(canvasColor)
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.loadWithOverviewMode = true
            settings.useWideViewPort = true
            settings.setSupportMultipleWindows(false)
            CookieManager.getInstance().apply {
                setAcceptCookie(true)
                setAcceptThirdPartyCookies(browserView, true)
            }
            addJavascriptInterface(CaptureBridge(), "VayraAddonCapture")
            webChromeClient = object : WebChromeClient() {
                override fun onProgressChanged(view: WebView?, newProgress: Int) {
                    progress.progress = newProgress
                    progress.visibility = if (newProgress in 1..99) View.VISIBLE else View.INVISIBLE
                }

                override fun onReceivedTitle(view: WebView?, title: String?) {
                    val t = title?.trim()
                    if (!t.isNullOrEmpty() && t != "about:blank") {
                        tvTitle.text = t
                    }
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val target = request?.url?.toString() ?: return false
                    if (maybeCaptureUrl(target)) return true
                    val scheme = request.url?.scheme?.lowercase() ?: ""
                    if (scheme != "http" && scheme != "https") {
                        return true
                    }
                    currentUrl = target
                    return false
                }

                override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                    if (!url.isNullOrBlank()) {
                        if (maybeCaptureUrl(url)) {
                            view?.stopLoading()
                            return
                        }
                        currentUrl = url
                    }
                    super.onPageStarted(view, url, favicon)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (!url.isNullOrBlank()) currentUrl = url
                    view?.evaluateJavascript(CAPTURE_SCRIPT, null)
                }
            }
        }

        root.addView(topBar)
        root.addView(divider)
        root.addView(progress)
        root.addView(wv)

        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            topBar.setPadding(dp(4) + bars.left, bars.top, dp(4) + bars.right, 0)
            v.setPadding(0, 0, 0, bars.bottom)
            insets
        }

        dlg.setContentView(root)
        dialog = dlg
        browserWebView = wv
        titleView = tvTitle
        progressBar = progress
        return dlg
    }

    private fun makeBarButton(symbol: String, description: String, onClick: () -> Unit): TextView {
        val ripple = TypedValue()
        activity.theme.resolveAttribute(android.R.attr.selectableItemBackgroundBorderless, ripple, true)
        return TextView(activity).apply {
            text = symbol
            contentDescription = description
            setTextColor(textMuted)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f)
            gravity = Gravity.CENTER
            minWidth = dp(48)
            minHeight = dp(48)
            isClickable = true
            isFocusable = true
            if (ripple.resourceId != 0) setBackgroundResource(ripple.resourceId)
            layoutParams = LinearLayout.LayoutParams(dp(48), dp(48))
            setOnClickListener { onClick() }
        }
    }

    private fun openExternalBrowser() {
        val url = currentUrl?.takeIf { it.isNotBlank() } ?: return
        try {
            activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: Exception) {
        }
    }

    private fun maybeCaptureUrl(rawUrl: String): Boolean {
        if (!isAddonCaptureUrl(rawUrl)) return false
        val normalized = normalizeCapturedUrl(rawUrl)
        if (!capturedForSession) {
            capturedForSession = true
            deliverCapturedUrl(normalized)
            closeInternal()
        }
        return true
    }

    private fun deliverCapturedUrl(url: String) {
        val quoted = JSONObject.quote(url)
        mainWebView.post {
            mainWebView.evaluateJavascript(
                "window.__VAYRA_ADDON_CAPTURE__&&window.__VAYRA_ADDON_CAPTURE__($quoted)",
                null,
            )
        }
    }

    private fun isAddonCaptureUrl(rawUrl: String): Boolean {
        val trimmed = rawUrl.trim()
        if (trimmed.isEmpty()) return false
        val lower = trimmed.lowercase()
        if (lower.startsWith("stremio://")) return true
        if (lower.startsWith("intent://")) {
            return lower.contains("stremio") || lower.contains("manifest.json")
        }
        if (lower.startsWith("http://") || lower.startsWith("https://")) {
            val path = trimmed.substringBefore('?').substringBefore('#').lowercase()
            return path.endsWith("/manifest.json") || path == "manifest.json"
        }
        return false
    }

    private fun normalizeCapturedUrl(rawUrl: String): String {
        val trimmed = rawUrl.trim()
        if (!trimmed.lowercase().startsWith("intent://")) return trimmed
        return try {
            val intent = Intent.parseUri(trimmed, Intent.URI_INTENT_SCHEME)
            val data = intent.dataString
            if (!data.isNullOrBlank() && isAddonCaptureUrl(data) && !data.lowercase().startsWith("intent://")) {
                return data
            }
            val fallback = intent.getStringExtra("browser_fallback_url")
            if (!fallback.isNullOrBlank() && isAddonCaptureUrl(fallback)) {
                return fallback
            }
            trimmed
        } catch (_: Exception) {
            trimmed
        }
    }

    private fun dp(value: Int): Int =
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            activity.resources.displayMetrics,
        ).toInt()

    companion object {
        private const val CAPTURE_SCRIPT = """
(function() {
  if (window.__vayraAddonHooked) return;
  window.__vayraAddonHooked = true;
  function shouldCapture(url) {
    if (!url || typeof url !== 'string') return false;
    var u = url.trim().toLowerCase();
    if (u.indexOf('stremio://') === 0) return true;
    if (u.indexOf('intent://') === 0 && (u.indexOf('stremio') !== -1 || u.indexOf('manifest.json') !== -1)) return true;
    if (u.indexOf('http://') === 0 || u.indexOf('https://') === 0) {
      var path = u.split('?')[0].split('#')[0];
      if (path.endsWith('/manifest.json')) return true;
    }
    return false;
  }
  function send(url) {
    if (window.VayraAddonCapture && typeof window.VayraAddonCapture.capture === 'function') {
      window.VayraAddonCapture.capture(url);
      return true;
    }
    return false;
  }
  document.addEventListener('click', function(ev) {
    var el = ev.target;
    while (el && el.tagName !== 'A') el = el.parentElement;
    if (!el) return;
    var href = el.getAttribute('href') || el.href || '';
    if (shouldCapture(href) && send(href)) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  }, true);
  var origOpen = window.open;
  window.open = function(url) {
    if (typeof url === 'string' && shouldCapture(url) && send(url)) {
      return null;
    }
    return origOpen ? origOpen.apply(window, arguments) : null;
  };
})();
"""
    }
}
