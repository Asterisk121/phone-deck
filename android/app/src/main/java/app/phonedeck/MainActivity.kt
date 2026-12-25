package app.phonedeck

import android.view.MotionEvent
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
import android.view.View
import android.view.WindowManager
import android.net.http.SslError
import android.webkit.JavascriptInterface
import android.webkit.ClientCertRequest
import android.webkit.SslErrorHandler
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebResourceResponse
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.ComposeView
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.viewinterop.AndroidView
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
 * - The disconnected screen is native Compose (AwayScreen.kt).
 * - When the PC is away it shows a quiet clock screen and tries again with a growing wait.
 * - Over Wi-Fi it answers the PC's certificate request with the phone certificate the owner installed.
 */
class MainActivity : ComponentActivity() {
    private lateinit var prefs: Prefs
    private lateinit var web: WebView
    private lateinit var away: ComposeView
    private var awayState by mutableStateOf(AwayState())
    private var awayVisible by mutableStateOf(false)
    private lateinit var dimmer: DarkRoomDimmer
    private lateinit var home: ComposeView
    private var homeView by mutableStateOf(HomeView())
    private var homeCache: HomeCache? = null
    private lateinit var options: ComposeView
    /** what the panel last said the settings are (NativeSettings.kt), or nothing while they are closed */
    private var optionsData by mutableStateOf<org.json.JSONObject?>(null)
    private var homeZones = emptyList<String>()
    private var homeKept = emptyMap<String, String>()
    private var homeKey: String? = null
    private var homeWanted = false
    private var resumed = false
    // its own handler, so the reconnect logic (which clears `main`) never stops the panel-settings check
    private val ticker = Handler(Looper.getMainLooper())
    // the screen stays on while the app is open (over Wi-Fi the phone is rarely charging); switched off, only while charging
    private var keepAwake by mutableStateOf(true)
    private var battery: Intent? = null
    private val readPrefs = object : Runnable { override fun run() { readPanelPrefs(); ticker.postDelayed(this, 30_000L) } }
    // the panel stays open while the PC sleeps; when it marks the PC as gone, show the clock screen (with Wake the PC) instead
    private var awayFromPanel = false
    private val watchPc = object : Runnable { override fun run() { checkPcAway(); followCable(); ticker.postDelayed(this, 5_000L) } }
    private val main = Handler(Looper.getMainLooper())
    private var retryMs = 2_000L
    private var failed = false
    private var refused = false // the PC no longer accepts this phone over Wi-Fi
    private var looking = false // asking whether the PC answers the other way (cable or Wi-Fi)
    private var lookedAt = 0L
    private var otherRefused = false // it answered, but no longer accepts this phone: not asked again
    private var bring: String? = null // what the page at the new address still has to be given (Prefs.carry)

    private val scan = registerForActivityResult(ScanContract()) { result ->
        val text = result.contents
        if (text == null) { Log.i(TAG, "scan: closed without a code"); return@registerForActivityResult }
        Prefs.parseWifi(text)?.let { setup -> setUpWifi(setup); return@registerForActivityResult }
        val pairing = Prefs.parsePairing(text)
        Log.i(TAG, if (pairing == null) "scan: not a Phone Deck code" else "scan: pairing with ${pairing.url} (code ${if (pairing.code != null) "present" else "absent"})")
        if (pairing == null) {
            showAway("That code isn't a Phone Deck pairing code. Open Settings on the PC, then Phone.", "problem")
            return@registerForActivityResult
        }
        prefs.autoWifi = false
        prefs.url = pairing.url
        prefs.caPin = pairing.ca
        prefs.certAlias = null
        if (pairing.ca != null && !Pinning.caInstalled(pairing.ca)) {
            showAway("Install the Phone Deck certificate first: Settings › Security › Encryption & credentials › Install a certificate › CA certificate, then pick phonebox-ca.crt.", "problem")
            return@registerForActivityResult
        }
        retryMs = 2_000L
        // the panel swaps a one-time code for its own key (only over the USB tunnel; Wi-Fi phones use their certificate)
        // a query makes this a real page load even when the panel is already open (a #-only change would not reload it)
        open(if (pairing.code != null) "${pairing.url}?paired=${System.currentTimeMillis()}#pair=${pairing.code}" else pairing.url)
    }

    private val updater = Updater(this)
    private val mic = PhoneMic(this)
    private val askMic = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed) startMic() else Toast.makeText(this, "Phone Deck may not use the microphone. Allow it in the phone’s app settings", Toast.LENGTH_LONG).show()
    }

    private val cam = PhoneCam(this)
    private val askCam = registerForActivityResult(androidx.activity.result.contract.ActivityResultContracts.RequestPermission()) { allowed ->
        if (allowed) startCam() else Toast.makeText(this, "Phone Deck may not use the camera. Allow it in the phone’s app settings", Toast.LENGTH_LONG).show()
    }

    private fun toggleCam() {
        if (cam.on) cam.stop()
        else if (checkSelfPermission(android.Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED) startCam()
        else askCam.launch(android.Manifest.permission.CAMERA)
    }

    private fun startCam() = web.evaluateJavascript("localStorage.getItem('phonebox.deviceKey')") { raw ->
        val key = runCatching { org.json.JSONTokener(raw).nextValue() as? String }.getOrNull()
        val usb = prefs.url.startsWith("http://127.0.0.1")
        val tls = if (usb) null else WifiTls.factory(this, prefs) ?: return@evaluateJavascript
        if (usb && key == null) return@evaluateJavascript
        cam.front = prefs.cameraFront
        cam.start(PcClient(prefs.url, if (usb) key else null, tls))
    }

    private fun flipCam() { prefs.cameraFront = !cam.front; cam.choose(prefs.cameraFront) }

    private fun toggleMic() {
        if (mic.on) mic.stop()
        else if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) startMic()
        else askMic.launch(android.Manifest.permission.RECORD_AUDIO)
    }

    /** over the cable the page's key opens the PC; over Wi-Fi this phone's certificate does */
    private fun startMic() = web.evaluateJavascript("localStorage.getItem('phonebox.deviceKey')") { raw ->
        val key = runCatching { org.json.JSONTokener(raw).nextValue() as? String }.getOrNull()
        val usb = prefs.url.startsWith("http://127.0.0.1")
        val tls = if (usb) null else WifiTls.factory(this, prefs) ?: return@evaluateJavascript
        if (usb && key == null) return@evaluateJavascript
        mic.start(PcClient(prefs.url, if (usb) key else null, tls))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        CrashNote.watch(this)
        prefs = Prefs(this)
        keepAwake = prefs.keepAwake
        cam.front = prefs.cameraFront
        PhoneIo.mic = { mic.on }
        PhoneIo.cam = { cam.on }
        PhoneIo.camFront = { cam.front }
        PhoneIo.act = { if (it == "mic") toggleMic() else if (it == "cam") toggleCam() else if (it == "cam:flip") flipCam() else askPanel(it) }
        StartWithPhone.handle(this, intent)
        WindowCompat.setDecorFitsSystemWindows(window, false)

        val root = FrameLayout(this).apply { setBackgroundColor(GRAPHITE) }
        web = buildWebView()
        away = buildAwayScreen()
        dimmer = DarkRoomDimmer(this, window)
        root.addView(web, FrameLayout.LayoutParams(-1, -1))
        home = ComposeView(this).apply { visibility = View.GONE }
        root.addView(home, FrameLayout.LayoutParams(-1, -1)) // under the away screen
        options = ComposeView(this).apply {
            visibility = View.GONE
            setContent {
                optionsData?.let { data ->
                    if (data.optString("sheet") == "pages") NativePages(data) { askPanel(it) }
                    else if (data.optString("sheet") == "pair") NativePair(data, { startScan() }) { askPanel(it) }
                    else if (data.optString("sheet") == "notice") NativeNotice(data, { startScan() }) { askPanel(it) }
                    else NativeSettings(data, mic.on, cam.on, cam.front, keepAwake) { if (it == "mic") toggleMic() else if (it == "cam") toggleCam() else if (it == "cam:front" || it == "cam:back") { prefs.cameraFront = it == "cam:front"; cam.choose(it == "cam:front") } else if (it == "awake") { keepAwake = !keepAwake; prefs.keepAwake = keepAwake; applyKeepOn() } else askPanel(it); if (it.startsWith("set:")) ticker.postDelayed({ readPanelPrefs() }, 500L) }
                }
            }
        }
        root.addView(options, FrameLayout.LayoutParams(-1, -1))
        root.addView(away, FrameLayout.LayoutParams(-1, -1))
        // Compose is the outer frame; screens move into it one at a time and the web pages sit inside it until then
        setContent { AndroidView(factory = { root }, modifier = Modifier.fillMaxSize()) }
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

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean = dimmer.onTouch(ev.actionMasked) || super.dispatchTouchEvent(ev)

    // Also a daily phone, not only a desk panel: in the background nothing runs (no retries, no page timers),
    // and the screen is kept on only while the phone is charging.
    override fun onResume() {
        super.onResume()
        hideBars()
        otherRefused = false
        web.onResume()
        web.resumeTimers()
        registerReceiver(power, IntentFilter(Intent.ACTION_BATTERY_CHANGED))?.let { keepOnWhileCharging(it) }
        if (failed) { retryMs = 2_000L; open(prefs.url) }
        dimmer.enable(prefs.darkDim)
        ticker.postDelayed(readPrefs, 5_000L)
        ticker.postDelayed(watchPc, 5_000L)
        resumed = true
        showHome()
    }

    override fun onPause() {
        resumed = false
        mic.stop() // the microphone is only ever on while the app is in front
        cam.stop() // and so is the camera
        showHome()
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

    private fun keepOnWhileCharging(intent: Intent) {
        battery = intent
        applyKeepOn()
        followCable()
    }
    private fun applyKeepOn() {
        val charging = (battery?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0) != 0
        if (keepAwake || charging) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }
    override fun onWindowFocusChanged(hasFocus: Boolean) { super.onWindowFocusChanged(hasFocus); if (hasFocus) hideBars() }
    override fun onDestroy() { updater.close(); main.removeCallbacksAndMessages(null); ticker.removeCallbacksAndMessages(null); web.destroy(); super.onDestroy() }

    private fun hideBars() {
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
    }

    private fun open(url: String) {
        failed = false
        refused = false
        homeWanted = false // the page that loads says so again
        showSettings(null)
        showHome()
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
        // the switch for the PC's sound is in the app's own settings, so the page gets no tap of its own
        settings.mediaPlaybackRequiresUserGesture = false
        isHapticFeedbackEnabled = true
        overScrollMode = View.OVER_SCROLL_NEVER
        webViewClient = PanelClient()
        addJavascriptInterface(HomeBridge(), "PhoneDeckHome")
    }

    private inner class PanelClient : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            // the panel's pairing page asks for the scanner with this one address; anything else off the PC is refused
            if (request.url.scheme == "phonedeck" && request.url.host == "scan" && request.isForMainFrame && request.hasGesture()) { startScan(); return true }
            return !sameOrigin(request.url)
        }

        // a page that reloads itself (after pairing or unpairing) says again what should cover it
        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) { showSettings(if (refused) refusedNotice() else null) }

        override fun onPageFinished(view: WebView, url: String) {
            if (!failed) { unpack(); hideAway(); retryMs = 2_000L; prefs.lastOk = System.currentTimeMillis(); ticker.postDelayed({ readPanelPrefs() }, 3_000L) }
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            failed = true
            val usb = prefs.url.startsWith("http://127.0.0.1")
            showAway(
                if (usb) "Can't reach the PC over USB."
                else "Can't reach the PC over Wi-Fi.",
            )
            main.removeCallbacksAndMessages(null)
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return // tried again on resume
            main.postDelayed({ open(prefs.url) }, retryMs)
            lookElsewhere()
            retryMs = min(retryMs * 2, 30_000L)
        }

        // a removed phone is refused the page itself over Wi-Fi, so the panel can't ask for this screen: the app shows it.
        // Android may report this before or after the page starts, so both show it.
        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (!request.isForMainFrame || response.statusCode != 403 || !prefs.url.startsWith("https://")) return
            Log.i(TAG, "wifi: the PC no longer accepts this phone")
            refused = true
            failed = true // tried again on resume
            hideAway()
            showHome()
            showSettings(refusedNotice())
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
                if (problem != null) { showAway(problem, "problem"); return@post }
                prefs.autoWifi = false
                otherRefused = false
                prefs.url = setup.url
                prefs.caPin = setup.ca
                homeKey = null // a new certificate: the native pages must connect afresh with it
                prefs.certAlias = null
                retryMs = 2_000L
                // the web view remembers the certificate it sent before; without this it offers the removed one again
                WebView.clearClientCertPreferences { open(setup.url) }
            }
        }
    }

    /** Whether a cable is in; null before Android has said so. */
    private fun plugged(): Boolean? = battery?.let { it.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0 }

    /** The cable is used while it is in, and Wi-Fi while it is out. Looked at when the cable moves and every few seconds. */
    private fun followCable() {
        val cable = plugged() ?: return
        // Wi-Fi chosen by hand with the cable in lasts until the cable is pulled
        if (!cable && !prefs.autoWifi && Prefs.mayLeaveWifi(prefs.url, prefs.caPin) && WifiCert.hasKey()) prefs.autoWifi = true
        if (mic.on || cam.on) return // changing over would cut them off
        if (if (prefs.url == Prefs.USB_URL) !cable else cable && prefs.autoWifi) lookElsewhere()
    }

    /**
     * Asks whether the PC answers the other way (cable or Wi-Fi) and accepts this phone there, and if so goes over by
     * itself. Asked at most every 10 seconds, and never in the background. The Wi-Fi PC is the pinned one or it is no
     * answer at all.
     */
    private fun lookElsewhere() {
        val now = android.os.SystemClock.elapsedRealtime()
        if (looking || otherRefused || now - lookedAt < 10_000L && lookedAt != 0L) return
        val from = prefs.url
        val saved = prefs.wifiUrl?.let { u -> prefs.wifiCa?.let { Prefs.Companion.SavedWifi(u, it) } }
        val to = Prefs.otherWay(from, saved, WifiCert.hasKey(), prefs.autoWifi) ?: return
        looking = true
        lookedAt = now
        thread {
            if (to.url == Prefs.USB_URL) {
                if (!usbAnswers()) runOnUiThread { looking = false }
                else runOnUiThread {
                    usbKey { key ->
                        // not paired over the cable: stay on Wi-Fi, and do not ask again until the app is opened anew
                        if (key == null) { looking = false; otherRefused = true; return@usbKey }
                        thread { val reply = PcClient(to.url, key, null).state(); runOnUiThread { arrive(from, to, reply) } }
                    }
                }
            } else {
                // the page still seems fine: only a cable that is out and no longer answers is a reason to leave it
                val lost = failed || awayFromPanel || plugged() == false && !usbAnswers()
                val reply = if (!lost) PcReply.Unreachable
                    else runCatching { PcClient(to.url, null, WifiTls.factory(this, prefs, to.ca)).state() }.getOrDefault(PcReply.Unreachable)
                runOnUiThread { arrive(from, to, reply) }
            }
        }
    }

    private fun arrive(from: String, to: Prefs.Companion.SavedWifi, reply: PcReply) {
        looking = false
        if (reply is PcReply.Refused) otherRefused = true
        if (reply !is PcReply.Ok || !resumed || prefs.url != from || mic.on || cam.on) return
        // the cable may have come back while it asked
        if (from == Prefs.USB_URL && !failed && !awayFromPanel && plugged() != false) return
        Log.i(TAG, "going over to ${if (to.url == Prefs.USB_URL) "the cable" else "Wi-Fi"}")
        Toast.makeText(this, if (to.url == Prefs.USB_URL) "Back on the USB cable" else "Can't reach the PC over USB. Now over Wi-Fi", Toast.LENGTH_SHORT).show()
        changeTo(to.url, to.ca.ifEmpty { null }, byItself = true)
    }

    /**
     * This phone's own key for the cable, or null when it was never paired over it. The page keeps it in its storage for
     * the cable's address, so an empty page at that address, which loads nothing, reads it.
     */
    @SuppressLint("SetJavaScriptEnabled")
    private fun usbKey(then: (String?) -> Unit) {
        val reader = WebView(this)
        var done = false
        fun finish(key: String?) { if (done) return; done = true; then(key); reader.post { reader.destroy() } }
        reader.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; blockNetworkLoads = true; allowFileAccess = false; allowContentAccess = false }
        reader.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) = view.evaluateJavascript("localStorage.getItem('phonebox.deviceKey')") { raw ->
                finish(runCatching { org.json.JSONTokener(raw).nextValue() as? String }.getOrNull()?.takeIf { it.isNotEmpty() })
            }
        }
        reader.loadDataWithBaseURL(Prefs.USB_URL, "<!doctype html><title>.</title>", "text/html", "utf-8", null)
        Handler(Looper.getMainLooper()).postDelayed({ finish(null) }, 5_000L)
    }

    /** Whether Phone Deck answers over the cable. It is asked for a public file: no key is sent. */
    private fun usbAnswers(): Boolean = runCatching {
        val c = java.net.URL(Prefs.USB_URL + "manifest.webmanifest").openConnection() as java.net.HttpURLConnection
        c.connectTimeout = 2_000; c.readTimeout = 2_000; c.instanceFollowRedirects = false
        try { c.responseCode == 200 } finally { c.disconnect() }
    }.getOrDefault(false)

    /** From the cable to Wi-Fi or back, taking the page's settings, style, notes and list along. */
    private fun changeTo(url: String, ca: String?, byItself: Boolean) {
        fun go(kept: String?) {
            if (kept != null) prefs.carry = kept
            bring = prefs.carry
            main.removeCallbacksAndMessages(null)
            prefs.url = url // remembers the Wi-Fi setup it leaves, so before the pin
            prefs.caPin = ca
            prefs.certAlias = null
            prefs.autoWifi = byItself && url != Prefs.USB_URL
            homeKey = null // the native pages must connect afresh, with the key or certificate of the new way
            awayFromPanel = false
            retryMs = 2_000L
            WebView.clearClientCertPreferences { open(url) }
        }
        if (failed || !sameOrigin(Uri.parse(web.url ?: return go(null)))) go(null)
        else web.evaluateJavascript(PACK) { raw -> go(packed(raw)) }
    }

    private fun packed(raw: String?): String? =
        runCatching { org.json.JSONTokener(raw).nextValue() as? String }.getOrNull()?.takeIf { it.startsWith("{") && it.length > 2 && it.length < 200_000 }

    /** Gives the page that just opened at the other address what was carried over; it reloads only if that changed anything. */
    private fun unpack() {
        val kept = bring ?: return
        if (!sameOrigin(Uri.parse(web.url ?: return))) return
        bring = null
        web.evaluateJavascript("($UNPACK)($kept)", null)
    }

    private fun startScan() {
        scan.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setPrompt("Scan the code on the PC's Settings page").setBeepEnabled(false).setOrientationLocked(false))
    }

    private fun sameOrigin(u: Uri): Boolean {
        val home = Uri.parse(prefs.url)
        return u.scheme == home.scheme && u.host == home.host && u.port == home.port
    }

    /** The panel says what the native Home page should do. It carries no keys and can start nothing on the PC. */
    private inner class HomeBridge {
        /** The phone's microphone switch, for the one-button widget in the page. */
        @JavascriptInterface
        fun micOn() = mic.on

        @JavascriptInterface
        fun toggleMic() { main.post { this@MainActivity.toggleMic() } }

        /** The phone's camera switch and its front/back choice, for the one-button widgets in the page. */
        @JavascriptInterface
        fun camOn() = cam.on

        @JavascriptInterface
        fun toggleCam() { main.post { this@MainActivity.toggleCam() } }

        @JavascriptInterface
        fun camFront() = cam.front

        @JavascriptInterface
        fun flipCam() { main.post { this@MainActivity.flipCam() } }

        /** Says this app can draw any of the owner's pages, not only Home. */
        @JavascriptInterface
        fun layoutPages() = true

        /** Says this app draws the page overview too; it arrives through settings() like the settings screen. */
        @JavascriptInterface
        fun overview() = true

        /** Says this app draws the pairing screen too. */
        @JavascriptInterface
        fun pairing() = true

        /** Says this app draws the pills, pushed messages and every clock face. */
        @JavascriptInterface
        fun extras() = true

        /** Says this app draws every side part of the game page. */
        @JavascriptInterface
        fun gameSides() = true

        /** Says this app puts widgets in the cells chosen on the PC, gaps and all. */
        @JavascriptInterface
        fun freePlace() = true

        /** Says this app draws the night screen itself. */
        @JavascriptInterface
        fun night() = true

        /** Says this app draws the connecting and "no longer paired" screens. */
        @JavascriptInterface
        fun banners() = true

        /** Says this app draws the second-monitor page itself. */
        @JavascriptInterface
        fun screen() = true

        /** Says this app draws its pages over Wi-Fi too. */
        @JavascriptInterface
        fun wifi() = true

        /** Says this app draws empty pages and device batteries. */
        @JavascriptInterface
        fun rest() = true

        /** The panel lost the PC, or has it back. */
        @JavascriptInterface
        fun away(gone: Boolean) {
            main.post { if (!failed && sameOrigin(Uri.parse(web.url ?: return@post))) pcGone(gone) }
        }

        /** The panel opens the app's settings screen with the current values, and closes it. */
        @JavascriptInterface
        fun settings(json: String) {
            main.post {
                if (!sameOrigin(Uri.parse(web.url ?: return@post))) return@post
                val j = runCatching { org.json.JSONObject(json) }.getOrNull() ?: return@post
                showSettings(j.takeIf { it.optBoolean("open") })
            }
        }

        @JavascriptInterface
        fun view(json: String) {
            main.post {
                if (!sameOrigin(Uri.parse(web.url ?: return@post))) return@post
                val j = runCatching { org.json.JSONObject(json) }.getOrNull() ?: return@post
                val wanted = j.optBoolean("show")
                PhoneIo.speaker = j.optBoolean("speaker")
                PhoneIo.volume = j.optDouble("soundVolume", 1.0).toFloat()
                homeView = HomeView(
                    j.optInt("pages", 1), j.optBoolean("haptics", true), j.optBoolean("burn"),
                    j.optString("toast"), j.optBoolean("bad"), j.optInt("slide"),
                    j.optString("theme", "signal"), j.optString("page", "home"), j.optInt("breakEvery"), samples(j.optJSONObject("samples")), j.optBoolean("gameDot"),
                    j.optJSONArray("favs")?.let { a -> (0 until a.length()).map { a.optInt(it) }.toSet() }.orEmpty(),
                    j.optInt("at"),
                    j.optJSONArray("items")?.let { placedFrom(it, false) } ?: homeView.items,
                    j.optDouble("night", 0.0).toFloat(),
                    j.optBoolean("screenDot"),
                )
                j.optJSONArray("zones")?.let { a -> homeZones = (0 until a.length()).map { a.optString(it) } }
                homeCache?.zones = homeZones
                j.optJSONObject("kept")?.let { k -> homeKept = listOf("notes", "checklist", "counter").associateWith { k.optString(it) } }
                homeCache?.kept = homeKept
                if (!wanted) { homeWanted = false; showHome(); return@post }
                if (homeWanted) return@post
                homeWanted = true
                web.evaluateJavascript("localStorage.getItem('phonebox.deviceKey')") { raw ->
                    val key = runCatching { org.json.JSONTokener(raw).nextValue() as? String }.getOrNull()
                    // over the cable the page's key opens the PC; over Wi-Fi this phone's certificate does
                    val usb = prefs.url.startsWith("http://127.0.0.1")
                    val tls = if (usb) null else WifiTls.factory(this@MainActivity, prefs) ?: return@evaluateJavascript
                    val way = if (usb) key ?: return@evaluateJavascript else prefs.url
                    if (way != homeKey) { homeKey = way; val pc = PcClient(prefs.url, if (usb) way else null, tls); homeCache = HomeCache(pc).also { c -> c.zones = homeZones; c.kept = homeKept; c.store = ::store; CrashNote.deliver(this@MainActivity, pc); if (!usb) updater.check(pc) { name, install -> c.update = name to install } } }
                    showHome()
                }
            }
        }
    }

    /** writes one of the phone's own widgets back into the panel's storage, and tells the panel's tiles */
    private fun store(name: String, value: String) {
        if (!sameOrigin(Uri.parse(web.url ?: return))) return
        homeKept = homeKept + (name to value)
        val key = org.json.JSONObject.quote("phonebox.$name")
        web.evaluateJavascript("localStorage.setItem($key,${org.json.JSONObject.quote(value)});dispatchEvent(new StorageEvent('storage',{key:$key}))", null)
    }

    private fun samples(j: org.json.JSONObject?): Samples {
        fun list(k: String) = j?.optJSONArray(k)?.let { a -> (0 until a.length()).map { a.optDouble(it).toFloat() } }.orEmpty()
        return Samples(list("cpu"), list("gpu"), list("temp"), list("fps"))
    }

    /** The native page (NativeHome.kt) is composed only while it is on screen, so it asks the PC nothing otherwise. */
    private fun showHome() {
        val cache = homeCache
        if (!homeWanted || !resumed || failed || cache == null) {
            if (home.visibility != View.GONE) { home.visibility = View.GONE; home.disposeComposition() }
            return
        }
        if (home.visibility == View.VISIBLE) return
        val now = lookNow("", "away")
        home.setContent {
            NativeHome(homeView.theme, now.clock24, cache, homeView) { askPanel(it) }
            NightCover(homeView, cache.state?.clock24 ?: now.clock24) { askPanel(it) }
        }
        home.visibility = View.VISIBLE
    }

    private fun askPanel(what: String) = web.evaluateJavascript("window.dispatchEvent(new CustomEvent('phonedeck',{detail:${org.json.JSONObject.quote(what)}}))", null)

    private fun showSettings(data: org.json.JSONObject?) {
        optionsData = data
        options.visibility = if (data == null) View.GONE else View.VISIBLE
    }

    private fun refusedNotice() = org.json.JSONObject().put("sheet", "notice").put("scan", true)
        .put("text", "This phone is no longer paired with the PC.").put("theme", lookNow("", "away").theme)

    private fun showAway(text: String, kind: String = "away") {
        awayState = lookNow(text, kind)
        awayVisible = true
        away.visibility = View.VISIBLE
    }

    /** Wake-on-LAN from the phone itself (DeskExtras.kt), then keep trying to reach the PC while it starts. */
    private fun wakePc() {
        val targets = Wol.targets(prefs.wakeTargets)
        if (targets.isEmpty()) return
        showAway("Waking the PC…", "waking")
        thread {
            val sent = Wol.send(targets)
            Log.i(TAG, "wake: ${if (sent) "sent the wake packet" else "could not send the wake packet"}")
            main.post {
                if (sent) showAway("Waking the PC. It usually takes 10 to 30 seconds; the panel comes back by itself.", "waking")
                else showAway("Couldn't send the wake signal. Is the phone on your home Wi-Fi?", "problem")
                retryMs = 2_000L
                main.postDelayed({ open(prefs.url) }, 8_000L)
            }
        }
    }

    /**
     * Reads two things from the panel's own storage on this phone: the "Dim in a dark room" switch and the PC's wake
     * addresses. The page's only way into the app is HomeBridge.
     */
    private fun pcGone(gone: Boolean) {
        if (gone && !awayFromPanel) { awayFromPanel = true; showAway("The PC is asleep, off or out of reach.") }
        else if (!gone && awayFromPanel) { awayFromPanel = false; hideAway() }
    }

    private fun checkPcAway() {
        if (failed || !sameOrigin(Uri.parse(web.url ?: return))) return
        web.evaluateJavascript("document.documentElement.dataset.pcAway || ''") { raw ->
            val gone = raw == "\"1\""
            pcGone(gone)
            if (gone) lookElsewhere()
            if (!gone) prefs.lastOk = System.currentTimeMillis()
        }
    }

    private fun readPanelPrefs() {
        if (failed || !sameOrigin(Uri.parse(web.url ?: return))) return
        if (bring == null) web.evaluateJavascript(PACK) { raw -> packed(raw)?.let { prefs.carry = it } }
        web.evaluateJavascript("JSON.stringify([localStorage.getItem('phonebox.settings'), localStorage.getItem('phonebox.wake'), localStorage.getItem('phonebox.theme'), document.documentElement.dataset.clock24 || ''])") { raw ->
            runCatching {
                val arr = org.json.JSONArray(org.json.JSONTokener(raw).nextValue() as String)
                val settings = arr.optString(0).takeIf { it != "null" && it.isNotEmpty() }?.let { org.json.JSONObject(it) }
                prefs.darkDim = settings?.optBoolean("darkDim", false) ?: false
                prefs.wakeTargets = arr.optString(1).takeIf { it != "null" && it.isNotEmpty() }
                // the clock, night hours and style, so the away screen looks and behaves like the panel while the PC is gone
                prefs.panelLook = org.json.JSONObject().apply {
                    put("theme", arr.optString(2).takeIf { it != "null" } ?: "graphite")
                    put("clock24", when (arr.optString(3)) { "1" -> true; "0" -> false; else -> settings?.optBoolean("clock24", false) ?: false })
                    put("night", org.json.JSONObject().apply {
                        put("on", settings?.optBoolean("nightOn", false) ?: false)
                        put("start", settings?.optString("nightStart", "") ?: "")
                        put("end", settings?.optString("nightEnd", "") ?: "")
                        put("level", settings?.optDouble("nightLevel", 0.4) ?: 0.4)
                    })
                }.toString()
                dimmer.enable(prefs.darkDim)
            }
        }
    }

    /**
     * The screen while the PC can't be reached (AwayScreen.kt): native, a desk clock in the style the panel last used,
     * with one plain line about the PC and the way to wake it.
     */
    private fun buildAwayScreen(): ComposeView = ComposeView(this).apply {
        visibility = View.GONE
        val actions = AwayActions(
            wake = { wakePc() },
            retry = { retryMs = 2_000L; open(prefs.url) },
            scan = { startScan() },
            useUsb = { changeTo(Prefs.USB_URL, null, byItself = false) },
            useWifi = { prefs.wifiUrl?.let { changeTo(it, prefs.wifiCa, byItself = false) } },
        )
        setContent { AwayScreen(awayState, awayVisible, actions) }
    }

    private fun hideAway() {
        awayVisible = false
        away.visibility = View.GONE
    }

    /** What the away screen shows: the message, and the clock, night hours and style the panel last used. */
    private fun lookNow(text: String, kind: String): AwayState {
        val look = runCatching { org.json.JSONObject(prefs.panelLook ?: "{}") }.getOrDefault(org.json.JSONObject())
        val night = look.optJSONObject("night") ?: org.json.JSONObject()
        return AwayState(
            kind = kind, text = text, canWake = Wol.targets(prefs.wakeTargets).isNotEmpty(),
            theme = look.optString("theme", "graphite"), clock24 = look.optBoolean("clock24", false),
            nightOn = night.optBoolean("on", false), nightStart = night.optString("start"), nightEnd = night.optString("end"),
            nightLevel = night.optDouble("level", 0.4).toFloat(), lastOk = prefs.lastOk,
            canUseWifi = prefs.url == Prefs.USB_URL && prefs.wifiUrl != null,
        )
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val TAG = "PhoneDeck"
        /** what the page keeps on this phone that is worth carrying; the pairing key is not in it */
        private const val PACK = "JSON.stringify(Object.fromEntries(['phonebox.settings','phonebox.theme','phonebox.notes','phonebox.checklist','phonebox.counter','phonebox.gameFavs','pd.pcSoundVolume'].map(k=>[k,localStorage.getItem(k)]).filter(e=>e[1]!==null)))"
        /** the first time, notes and a list already written at the other address are kept as well; after that both are the same */
        private const val UNPACK = "function(kept){let first=!localStorage.getItem('phonebox.carried'),changed=false;for(let [k,v] of Object.entries(kept)){const old=localStorage.getItem(k);if(old===v)continue;" +
            "if(first&&old&&k==='phonebox.notes'&&old.trim()&&!v.includes(old))v=v.trim()?v+'\\n\\n'+old:old;" +
            "if(first&&old&&k==='phonebox.checklist'){try{const a=JSON.parse(v),b=JSON.parse(old);v=JSON.stringify(a.concat(b.filter(x=>!a.some(y=>y.text===x.text))))}catch(e){}}" +
            "if(old!==v){localStorage.setItem(k,v);changed=true}}localStorage.setItem('phonebox.carried','1');if(changed)location.reload()}"
        private val GRAPHITE = Color.parseColor("#100F0E")
    }
}

