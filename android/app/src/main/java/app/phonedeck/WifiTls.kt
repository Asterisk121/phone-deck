package app.phonedeck

import android.content.Context
import android.security.KeyChain
import java.net.Socket
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.X509ExtendedKeyManager
import javax.net.ssl.X509TrustManager

/**
 * The native pages' side of Wi-Fi: the same trust as the web view (MainActivity). Only a certificate signed by the one
 * pinned Phone Deck CA is accepted, the connection's own hostname check makes sure it names this address, and the
 * phone shows its certificate only on these connections to the PC.
 */
object WifiTls {
    /** `caPin`: the PC to trust, normally the one in use; the saved one when looking whether it can be reached over Wi-Fi. */
    fun factory(context: Context, prefs: Prefs, caPin: String? = prefs.caPin): SSLSocketFactory? {
        val pin = caPin ?: return null
        val keys = object : X509ExtendedKeyManager() {
            // asked for on the network thread, where reading Android's key stores is allowed
            private val own by lazy {
                WifiCert.key() ?: prefs.certAlias?.let { alias ->
                    runCatching {
                        val key = KeyChain.getPrivateKey(context, alias)
                        val chain = KeyChain.getCertificateChain(context, alias)
                        if (key != null && chain != null) key to chain else null
                    }.getOrNull()
                }
            }
            override fun chooseClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?) = own?.let { "phone" }
            override fun chooseEngineClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, engine: SSLEngine?) = own?.let { "phone" }
            override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?) = arrayOf("phone")
            override fun getPrivateKey(alias: String?): PrivateKey? = own?.first
            override fun getCertificateChain(alias: String?): Array<X509Certificate>? = own?.second
            override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?): String? = null
            override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? = null
        }
        val trust = object : X509TrustManager {
            override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
                val leaf = chain?.firstOrNull() ?: throw CertificateException("no certificate")
                val ca = Pinning.pinned(pin, WifiCert.savedCa(prefs)) ?: throw CertificateException("the Phone Deck CA is not on this phone")
                ca.checkValidity()
                leaf.checkValidity()
                try { leaf.verify(ca.publicKey) } catch (e: Exception) { throw CertificateException("not this PC's certificate", e) }
            }
            override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) = throw CertificateException("not a server")
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        }
        return SSLContext.getInstance("TLS").apply { init(arrayOf(keys), arrayOf(trust), null) }.socketFactory
    }
}
