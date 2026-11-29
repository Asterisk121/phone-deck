package app.phonedeck

import android.security.keystore.KeyProperties
import android.security.keystore.KeyProtection
import android.util.Base64
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate

/**
 * The app's own Wi-Fi certificate, so a new phone needs nothing installed in Android's settings.
 * Over the USB cable the app swaps a one-time code from the PC's Settings page for a certificate. The private key
 * goes straight into the Android Keystore, where it can't be read back out, and the PC's CA is kept in the app's
 * private settings, checked against the fingerprint in the QR code.
 */
object WifiCert {
    private const val ALIAS = "phonedeck-wifi"

    private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    fun hasKey(): Boolean = runCatching { store().containsAlias(ALIAS) }.getOrDefault(false)

    fun key(): Pair<PrivateKey, Array<X509Certificate>>? = runCatching {
        val ks = store()
        val k = ks.getKey(ALIAS, null) as? PrivateKey ?: return null
        val chain = ks.getCertificateChain(ALIAS)?.map { it as X509Certificate }?.toTypedArray() ?: return null
        k to chain
    }.getOrNull()

    fun forget() { runCatching { store().deleteEntry(ALIAS) } }

    /** Runs off the main thread. Returns null when it worked, otherwise a message for the owner. */
    fun claim(prefs: Prefs, setup: WifiSetup): String? {
        val body = try {
            val c = URL(Prefs.USB_URL + "api/wifi/claim").openConnection() as HttpURLConnection
            c.connectTimeout = 5000; c.readTimeout = 15000
            c.requestMethod = "POST"; c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(JSONObject().put("code", setup.code).toString().toByteArray()) }
            if (c.responseCode != 200) return if (c.responseCode == 401) "That Wi-Fi code has expired or was used already. Make a new one in Settings on the PC." else "The PC refused the Wi-Fi code (${c.responseCode})."
            c.inputStream.bufferedReader().use { it.readText() }
        } catch (_: Exception) {
            return "Plug the phone into the PC with USB to set up Wi-Fi, then scan the code again."
        }
        return try {
            val j = JSONObject(body)
            val caDer = pemToDer(j.getString("ca"))
            if (Pinning.sha256(caDer) != setup.ca) return "The certificate from the PC doesn't match the QR code."
            val password = j.getString("password").toCharArray()
            val p12 = KeyStore.getInstance("PKCS12").apply { load(ByteArrayInputStream(Base64.decode(j.getString("p12"), Base64.DEFAULT)), password) }
            val alias = p12.aliases().toList().first { p12.isKeyEntry(it) }
            val key = p12.getKey(alias, password) as PrivateKey
            val chain = p12.getCertificateChain(alias)
            val protection = KeyProtection.Builder(KeyProperties.PURPOSE_SIGN)
                .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
                .build()
            store().setEntry(ALIAS, KeyStore.PrivateKeyEntry(key, chain), protection)
            prefs.caDer = Base64.encodeToString(caDer, Base64.NO_WRAP)
            null
        } catch (e: Exception) {
            "Couldn't save the Wi-Fi certificate on this phone (${e.javaClass.simpleName})."
        }
    }

    /** The CA saved with the app's own certificate, if any. */
    fun savedCa(prefs: Prefs): X509Certificate? = runCatching {
        val der = Base64.decode(prefs.caDer ?: return null, Base64.DEFAULT)
        CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(der)) as X509Certificate
    }.getOrNull()

    private fun pemToDer(pem: String): ByteArray =
        Base64.decode(pem.replace(Regex("-----[A-Z ]+-----"), "").replace(Regex("\\s"), ""), Base64.DEFAULT)
}

data class WifiSetup(val url: String, val ca: String, val code: String)
