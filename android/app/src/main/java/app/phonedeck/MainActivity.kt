package app.phonedeck

import android.annotation.SuppressLint
import android.graphics.Color
import android.net.Uri
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.security.KeyChain
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.net.http.SslError
import android.webkit.ClientCertRequest
import android.webkit.SslErrorHandler
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextClock
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.lifecycle.Lifecycle
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlin.concurrent.thread
import kotlin.math.min

/**
 * One full-screen WebView showing the Phone Deck panel from the PC, and nothing else.
 * - It opens only the PC address it was set up with: other links are refused, downloads and file access are off,
 *   and there is no JavaScript bridge.
 * - When the PC is away it shows a quiet reconnecting screen and tries again with a growing wait.
 * - Over Wi-Fi it answers the PC's certificate request with the phone certificate the owner installed.
 */
class MainActivity : ComponentActivity() {
    private lateinit var prefs: Prefs
    private lateinit var web: WebView
    private lateinit var away: LinearLayout
    private lateinit var awayText: TextView
    private lateinit var battery: TextView
    private lateinit var wakeButton: Button
    private lateinit var dimmer: DarkRoomDimmer
    // its own handler, so the reconnect logic (which clears `main`) never stops the panel-settings check
    private val ticker = Handler(Looper.getMainLooper())
    private val readPrefs = object : Runnable { override fun run() { readPanelPrefs(); ticker.postDelayed(this, 30_000L) } }
    // the panel stays open while the PC sleeps; when it marks the PC as gone, show the clock screen (with Wake the PC) instead
    private var awayFromPanel = false
    private val watchPc = object : Runnable { override fun run() { checkPcAway(); ticker.postDelayed(this, 5_000L) } }
    private val main = Handler(Looper.getMainLooper())
    private var retryMs = 2_000L
    private var failed = false

    private val scan = registerForActivityResult(ScanContract()) { result ->
        val text = result.contents
        if (text == null) { Log.i(TAG, "scan: closed without a code"); return@registerForActivityResult }
        Prefs.parseWifi(text)?.let { setup -> setUpWifi(setup); return@registerForActivityResult }
        val pairing = Prefs.parsePairing(text)
        Log.i(TAG, if (pairing == null) "scan: not a Phone Deck code" else "scan: pairing with ${pairing.url} (code ${if (pairing.code != null) "present" else "absent"})")
        if (pairing == null) {
            showAway("That code is not a Phone Deck pairing code. Open Settings on the PC, then Phone connection.")
            return@registerForActivityResult
        }
        prefs.url = pairing.url
        prefs.caPin = pairing.ca
        prefs.certAlias = null
        if (pairing.ca != null && !Pinning.caInstalled(pairing.ca)) {
            showAway("Install the Phone Deck certificate first: Settings › Security › Encryption & credentials › Install a certificate › CA certificate, then pick phonebox-ca.crt.")
            return@registerForActivityResult
        }
        retryMs = 2_000L
        // the panel swaps a one-time code for its own key (only over the USB tunnel; Wi-Fi phones use their certificate)
        // a query makes this a real page load even when the panel is already open (a #-only change would not reload it)
        open(if (pairing.code != null) "${pairing.url}?paired=${System.currentTimeMillis()}#pair=${pairing.code}" else pairing.url)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        StartWithPhone.handle(this, intent)
        WindowCompat.setDecorFitsSystemWindows(window, false)

        val root = FrameLayout(this).apply { setBackgroundColor(GRAPHITE) }
        web = buildWebView()
        away = buildAwayScreen()
        dimmer = DarkRoomDimmer(this, window)
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        root.addView(away, FrameLayout.LayoutParams(-1, -1))
        setContentView(root)
        hideBars()
        open(pairFrom(intent) ?: prefs.url)
    }

    // the PC opens the app over USB again on each plug-in; a fresh one-time code comes along when it has one
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (StartWithPhone.handle(this, intent)) return
        pairFrom(intent)?.let { open(it) }
    }

    /**
     * A one-time code from the PC (adb: am start --es pair <code>). It is only ever used against this phone's own
     * USB tunnel, so another app sending one can at most make the panel try a code the PC will refuse.
     */
    private fun pairFrom(i: Intent?): String? {
        val code = i?.getStringExtra("pair")?.takeIf { Regex("^[A-Za-z0-9_-]{16,80}$").matches(it) } ?: return null
        i.removeExtra("pair")
        if (prefs.url != Prefs.USB_URL) return null
        return "${Prefs.USB_URL}?paired=${System.currentTimeMillis()}#pair=$code"
    }

    // Also a daily phone, not only a desk panel: in the background nothing runs (no retries, no page timers),
    // and the screen is kept on only while the phone is charging.
    override fun onResume() {
        super.onResume()
        hideBars()
        web.onResume()
        web.resumeTimers()
        registerReceiver(power, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.let { keepOnWhileCharging(it) }
        if (failed) { retryMs = 2_000L; open(prefs.url) }
        dimmer.enable(prefs.darkDim)
        ticker.postDelayed(readPrefs, 5_000L)
        ticker.postDelayed(watchPc, 5_000L)
    }

    override fun onPause() {
        main.removeCallbacksAndMessages(null)
        ticker.removeCallbacksAndMessages(null)
        dimmer.enable(false)
        runCatching { unregisterReceiver(power) }
        web.onPause()
        web.pauseTimers()
        super.onPause()
    }

    private val power = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = keepOnWhileCharging(intent)
    }

    private fun keepOnWhileCharging(battery: Intent) {
        val level = battery.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
        val scale = battery.getIntExtra(BatteryManager.EXTRA_SCALE, 100)
        if (level >= 0 && scale > 0) this.battery.text = "Phone ${level * 100 / scale}%" + if (battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0) ", charging" else ""
        if (battery.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
    override fun onWindowFocusChanged(hasFocus: Boolean) { super.onWindowFocusChanged(hasFocus); if (hasFocus) hideBars() }
    override fun onDestroy() { main.removeCallbacksAndMessages(null); ticker.removeCallbacksAndMessages(null); web.destroy(); super.onDestroy() }

    private fun hideBars() {
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    private fun open(url: String) {
        failed = false
        web.loadUrl(url)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun buildWebView(): WebView = WebView(this).apply {
        setBackgroundColor(GRAPHITE)
        settings.apply {
            javaScriptEnabled = true // the panel is a web app
            domStorageEnabled = true // it keeps its pairing key and style in localStorage
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_NO_CACHE
            setGeolocationEnabled(false)
            safeBrowsingEnabled = false // the only page is on the PC; nothing to send to Google
        }
        settings.userAgentString = settings.userAgentString + " PhoneDeckApp/" + BuildConfig.VERSION_NAME
        isHapticFeedbackEnabled = true
        overScrollMode = View.OVER_SCROLL_NEVER
        webViewClient = PanelClient()
    }

    private inner class PanelClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            // the panel's pairing page asks for the scanner with this one address; anything else off the PC is refused
            if (request.url.scheme == "phonedeck" && request.url.host == "scan" && request.isForMainFrame && request.hasGesture()) { startScan(); return true }
            return !sameOrigin(request.url)
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (!failed) { away.visibility = View.GONE; retryMs = 2_000L; ticker.postDelayed({ readPanelPrefs() }, 3_000L) }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            failed = true
            val usb = prefs.url.startsWith("http://127.0.0.1")
            showAway(
                if (usb) "Waiting for the PC. Plug the phone in with USB debugging on, and make sure Phone Deck is running on the PC."
                else "Waiting for the PC on Wi-Fi. Check that both are on the same network and that Phone Deck is running.",
            )
            main.removeCallbacksAndMessages(null)
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return // tried again on resume
            main.postDelayed({ open(prefs.url) }, retryMs)
            retryMs = min(retryMs * 2, 30_000L)
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            // only this PC's own certificate, signed by the pinned Phone Deck CA, gets through; anything else is refused
            if (sameOrigin(Uri.parse(error.url)) && Pinning.accepts(error, prefs.caPin, error.url, WifiCert.savedCa(prefs))) handler.proceed()
            else { Log.w(TAG, "refused a certificate for ${error.url} (error ${error.primaryError})"); handler.cancel() }
        }

        override fun onReceivedClientCertRequest(view: WebView, request: ClientCertRequest) {
            // the PC asks for this phone's certificate over Wi-Fi; the owner picks it once, Android remembers the grant
            // the app's own certificate (from a Wi-Fi code) comes first; none is ever shown to another site
            if (sameOrigin(Uri.parse("https://${request.host}:${request.port}/")) && WifiCert.hasKey()) {
                thread { WifiCert.key()?.let { (k, chain) -> request.proceed(k, chain) } ?: request.cancel() }
                return
            }
            val saved = prefs.certAlias
            if (saved != null) { answer(request, saved); return }
            KeyChain.choosePrivateKeyAlias(this@MainActivity, { alias ->
                if (alias == null) request.cancel() else { prefs.certAlias = alias; answer(request, alias) }
            }, arrayOf("RSA", "EC"), null, request.host, request.port, null)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            recreate() // a crashed page must not take the app down
            return true
        }
    }

    private fun answer(request: ClientCertRequest, alias: String) = thread {
        try {
            val key = KeyChain.getPrivateKey(this, alias)
            val chain = KeyChain.getCertificateChain(this, alias)
            if (key == null || chain == null) { prefs.certAlias = null; request.cancel() } else request.proceed(key, chain)
        } catch (_: Exception) {
            prefs.certAlias = null
            request.cancel()
        }
    }

    /** A Wi-Fi code from Settings: over the USB cable, swap it for the app's own certificate, then switch to Wi-Fi. */
    private fun setUpWifi(setup: WifiSetup) {
        showAway("Setting up Wi-Fi over the USB cable…")
        thread {
            val problem = WifiCert.claim(prefs, setup)
            Log.i(TAG, if (problem == null) "wifi: got this phone's own certificate for ${setup.url}" else "wifi: setup failed: $problem")
            main.post {
                if (problem != null) { showAway(problem); return@post }
                prefs.url = setup.url
                prefs.caPin = setup.ca
                prefs.certAlias = null
                retryMs = 2_000L
                open(setup.url)
            }
        }
    }

    private fun startScan() {
        scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("Scan the code on the PC's Settings page").setBeepEnabled(false).setOrientationLocked(false))
    }

    private fun sameOrigin(u: Uri): Boolean {
        val home = Uri.parse(prefs.url)
        return u.scheme == home.scheme && u.host == home.host && u.port == home.port
    }

    private fun showAway(text: String) {
        awayText.text = text
        wakeButton.visibility = if (Wol.targets(prefs.wakeTargets).isEmpty()) View.GONE else View.VISIBLE
        away.visibility = View.VISIBLE
    }

    /** Wake-on-LAN from the phone itself (DeskExtras.kt), then keep trying to reach the PC while it starts. */
    private fun wakePc() {
        val targets = Wol.targets(prefs.wakeTargets)
        if (targets.isEmpty()) return
        wakeButton.isEnabled = false
        thread {
            val sent = Wol.send(targets)
            Log.i(TAG, "wake: ${if (sent) "sent the wake packet" else "could not send the wake packet"}")
            main.post {
                wakeButton.isEnabled = true
                awayText.text = if (sent) "Wake packet sent. The PC usually takes 10 to 30 seconds to start; the panel comes back by itself." else "Couldn't send the wake packet. Is the phone on your home Wi-Fi?"
                retryMs = 2_000L
                main.postDelayed({ open(prefs.url) }, 8_000L)
            }
        }
    }

    /**
     * Reads two things from the panel's own storage on this phone: the "Dim in a dark room" switch and the PC's wake
     * addresses. The app reads; the page can never call into the app.
     */
    private fun checkPcAway() {
        if (failed || !sameOrigin(Uri.parse(web.url ?: return))) return
        web.evaluateJavascript("document.documentElement.dataset.pcAway || ''") { raw ->
            val gone = raw == "\"1\""
            if (gone && !awayFromPanel) { awayFromPanel = true; showAway("The PC is asleep, off or out of reach. The panel comes back by itself when it's on.") }
            else if (!gone && awayFromPanel) { awayFromPanel = false; away.visibility = View.GONE }
        }
    }

    private fun readPanelPrefs() {
        if (failed || !sameOrigin(Uri.parse(web.url ?: return))) return
        web.evaluateJavascript("JSON.stringify([localStorage.getItem('phonebox.settings'), localStorage.getItem('phonebox.wake')])") { raw ->
            runCatching {
                val arr = org.json.JSONArray(org.json.JSONTokener(raw).nextValue() as String)
                val settings = arr.optString(0).takeIf { it != "null" && it.isNotEmpty() }?.let { org.json.JSONObject(it) }
                prefs.darkDim = settings?.optBoolean("darkDim", false) ?: false
                prefs.wakeTargets = arr.optString(1).takeIf { it != "null" && it.isNotEmpty() }
                dimmer.enable(prefs.darkDim)
            }
        }
    }

    private fun buildAwayScreen(): LinearLayout {
        val pad = dp(32)
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(pad * 2, pad, pad * 2, pad)
            setBackgroundColor(GRAPHITE)
            visibility = View.GONE
            isClickable = true
            // while the PC is away the desk phone is still a clock: time, date and the phone's own battery
            addView(TextClock(context).apply {
                format12Hour = "h:mm"; format24Hour = "HH:mm"
                setTextColor(INK); setTextSize(TypedValue.COMPLEX_UNIT_SP, 96f)
                typeface = android.graphics.Typeface.create("sans-serif-light", android.graphics.Typeface.NORMAL)
                includeFontPadding = false
            })
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.HORIZONTAL
                addView(TextClock(context).apply {
                    format12Hour = "EEEE, d MMMM"; format24Hour = "EEEE, d MMMM"
                    setTextColor(INK); setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
                })
                battery = TextView(context).apply { setTextColor(MUTED); setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f); setPadding(dp(16), 0, 0, 0) }
                addView(battery)
            })
            awayText = TextView(context).apply {
                setTextColor(MUTED); setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                setPadding(0, dp(20), 0, dp(16)); maxWidth = dp(640)
            }
            addView(awayText)
            val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
            wakeButton = button("Wake the PC") { wakePc() }
            row.addView(wakeButton)
            row.addView(button("Try again") { retryMs = 2_000L; open(prefs.url) })
            row.addView(button("Scan pairing code") { startScan() })
            row.addView(button("Use USB") { prefs.url = Prefs.USB_URL; prefs.certAlias = null; prefs.caPin = null; retryMs = 2_000L; open(prefs.url) })
            addView(row)
        }
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setTextColor(INK)
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(-2, dp(48)).apply { marginEnd = dp(12) }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val TAG = "PhoneDeck"
        private val GRAPHITE = Color.parseColor("#161412")
        private val INK = Color.parseColor("#F3EEE6")
        private val MUTED = Color.parseColor("#A39A8E")
    }
}

