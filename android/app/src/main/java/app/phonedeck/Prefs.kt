package app.phonedeck

import android.content.Context
import android.net.Uri

/** The few things the app remembers: which PC address to open, and the Wi-Fi certificate it was given. */
class Prefs(context: Context) {
    private val p = context.getSharedPreferences("phonedeck", Context.MODE_PRIVATE)

    var url: String
        get() = p.getString("url", USB_URL) ?: USB_URL
        set(v) = p.edit().putString("url", v).apply()

    /** the KeyChain alias of the phone's Wi-Fi certificate, once the owner has picked it */
    var certAlias: String?
        get() = p.getString("certAlias", null)
        set(v) = p.edit().putString("certAlias", v).apply()

    /** SHA-256 (hex) of the PC's Phone Deck CA, from the Wi-Fi pairing QR code */
    var caPin: String?
        get() = p.getString("caPin", null)
        set(v) = p.edit().putString("caPin", v).apply()

    var startOnBoot: Boolean
        get() = p.getBoolean("boot", true)
        set(v) = p.edit().putBoolean("boot", v).apply()

    companion object {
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
