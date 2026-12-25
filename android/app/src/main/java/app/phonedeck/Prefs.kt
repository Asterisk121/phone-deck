package app.phonedeck

import android.content.Context
import android.net.Uri

/** The few things the app remembers: which PC address to open, and the Wi-Fi certificate it was given. */
class Prefs(context: Context) {
    private val p = context.getSharedPreferences("phonedeck", Context.MODE_PRIVATE)

    var url: String
        get() = p.getString("url", USB_URL) ?: USB_URL
        set(v) {
            val old = url
            // leaving a Wi-Fi address (for the cable, or anything else) keeps it, so the phone can go back without a new code
            val edit = p.edit().putString("url", v)
            wifiToRemember(old, caPin, v)?.let {
                edit.putString("wifiUrl", it.url).putString("wifiCa", it.ca)
            }
            edit.apply()
        }

    /** the Wi-Fi address the phone last used before it left it, and that PC's CA pin */
    val wifiUrl: String? get() = p.getString("wifiUrl", null)
    val wifiCa: String? get() = p.getString("wifiCa", null)

    /** Wi-Fi is in use because the cable was out, so the app may go back to the cable by itself */
    var autoWifi: Boolean
        get() = p.getBoolean("autoWifi", false)
        set(v) = p.edit().putBoolean("autoWifi", v).apply()

    /**
     * The page's own settings, style, notes and list (JSON). The cable and Wi-Fi are two addresses, and a page keeps its
     * storage per address, so these are carried across when the app changes over. Never the pairing key.
     */
    var carry: String?
        get() = p.getString("carry", null)
        set(v) = p.edit().putString("carry", v).apply()

    /** the KeyChain alias of the phone's Wi-Fi certificate, once the owner has picked it */
    var certAlias: String?
        get() = p.getString("certAlias", null)
        set(v) = p.edit().putString("certAlias", v).apply()

    /** SHA-256 (hex) of the PC's Phone Deck CA, from the Wi-Fi pairing QR code */
    var caPin: String?
        get() = p.getString("caPin", null)
        set(v) = p.edit().putString("caPin", v).apply()

    /** the PC's Phone Deck CA (DER, base64), saved when the app got its own Wi-Fi certificate (WifiCert.kt) */
    var caDer: String?
        get() = p.getString("caDer", null)
        set(v) = p.edit().putString("caDer", v).apply()

    /** this PC's wake addresses (JSON from the panel), kept so the PC can be woken while it's off */
    var wakeTargets: String?
        get() = p.getString("wake", null)
        set(v) = p.edit().putString("wake", v).apply()

    /** keep the screen on whenever the app is open; off means only while the phone is charging */
    /** which camera the PC webcam uses: the front one (facing you) or the back one */
    var cameraFront: Boolean
        get() = p.getBoolean("cameraFront", false)
        set(v) = p.edit().putBoolean("cameraFront", v).apply()
    var keepAwake: Boolean
        get() = p.getBoolean("keepAwake", true)
        set(v) = p.edit().putBoolean("keepAwake", v).apply()

    /** the panel's "Dim in a dark room" switch, kept so it still works while the PC is away */
    var darkDim: Boolean
        get() = p.getBoolean("darkDim", false)
        set(v) = p.edit().putBoolean("darkDim", v).apply()

    /** how the panel looks (style, 24-hour clock, night hours), kept for the away screen while the PC is gone */
    var panelLook: String?
        get() = p.getString("look", null)
        set(v) = p.edit().putString("look", v).apply()

    /** when the panel last had the PC (ms since 1970), for "Last connected" on the away screen */
    var lastOk: Long
        get() = p.getLong("lastOk", 0L)
        set(v) = p.edit().putLong("lastOk", v).apply()

    var startOnBoot: Boolean
        get() = p.getBoolean("boot", true)
        set(v) = p.edit().putBoolean("boot", v).apply()

    companion object {
        internal data class SavedWifi(val url: String, val ca: String)

        /** A null result leaves the existing saved pairing untouched. */
        internal fun wifiToRemember(current: String, pin: String?, next: String): SavedWifi? {
            if (current == next || !current.startsWith("https://") || pin.isNullOrBlank()) return null
            return SavedWifi(current, pin)
        }

        /**
         * Where else to look for the PC: from the cable to the saved Wi-Fi setup, and to the cable only if Wi-Fi was not
         * chosen by hand since the cable last went in. Null: nowhere else.
         */
        internal fun otherWay(url: String, saved: SavedWifi?, hasCert: Boolean, autoWifi: Boolean): SavedWifi? = when {
            url == USB_URL -> saved?.takeIf { hasCert && it.url.startsWith("https://") && it.ca.isNotBlank() }
            autoWifi -> SavedWifi(USB_URL, "")
            else -> null
        }

        /** Only a Wi-Fi setup the app can come back to (its PC is pinned) may be left for the cable. */
        internal fun mayLeaveWifi(url: String, pin: String?): Boolean = url.startsWith("https://") && !pin.isNullOrBlank()

        /** the agent, reached through `adb reverse` over the USB cable */
        const val USB_URL = "http://127.0.0.1:8765/"

        /**
         * Reads a pairing code from the Settings page: phonedeck://pair?url=<panel address>&code=<one-time code>.
         * Only a plain http address on this phone's loopback, or an https address on a private network, is accepted.
         */
        fun parsePairing(text: String): Pairing? {
            val u = runCatching { Uri.parse(text.trim()) }.getOrNull() ?: return null
            if (u.scheme != "phonedeck" || u.host != "pair") return null
            val target = runCatching { Uri.parse(u.getQueryParameter("url") ?: return null) }.getOrNull() ?: return null
            val host = target.host ?: return null
            val ok = when (target.scheme) {
                "http" -> host == "127.0.0.1" || host == "localhost"
                "https" -> isPrivateAddress(host)
                else -> false
            }
            if (!ok || target.userInfo != null) return null
            val code = u.getQueryParameter("code")?.takeIf { Regex("^[A-Za-z0-9_-]{8,64}$").matches(it) }
            val ca = u.getQueryParameter("ca")?.lowercase()?.takeIf { Regex("^[0-9a-f]{64}$").matches(it) }
            if (target.scheme == "https" && ca == null) return null // a Wi-Fi code must say which CA to trust
            val origin = "${target.scheme}://${target.authority}/"
            return Pairing(origin, code, ca)
        }

        /** A Wi-Fi code for the app: phonedeck://wifi?url=<https address>&ca=<CA SHA-256>&code=<one-time code>. */
        fun parseWifi(text: String): WifiSetup? {
            val u = runCatching { Uri.parse(text.trim()) }.getOrNull() ?: return null
            if (u.scheme != "phonedeck" || u.host != "wifi") return null
            val target = runCatching { Uri.parse(u.getQueryParameter("url") ?: return null) }.getOrNull() ?: return null
            val host = target.host ?: return null
            if (target.scheme != "https" || !isPrivateAddress(host) || target.userInfo != null) return null
            val ca = u.getQueryParameter("ca")?.lowercase()?.takeIf { Regex("^[0-9a-f]{64}$").matches(it) } ?: return null
            val code = u.getQueryParameter("code")?.takeIf { Regex("^[A-Za-z0-9_-]{8,64}$").matches(it) } ?: return null
            return WifiSetup("https://${target.authority}/", ca, code)
        }

        /** 10.x, 172.16–31.x, 192.168.x, or a .local name: never an address on the internet */
        fun isPrivateAddress(host: String): Boolean {
            if (host.endsWith(".local")) return true
            val parts = host.split('.').map { it.toIntOrNull() ?: return false }
            if (parts.size != 4 || parts.any { it !in 0..255 }) return false
            return parts[0] == 10 || (parts[0] == 172 && parts[1] in 16..31) || (parts[0] == 192 && parts[1] == 168)
        }
    }
}

data class Pairing(val url: String, val code: String?, val ca: String? = null)
