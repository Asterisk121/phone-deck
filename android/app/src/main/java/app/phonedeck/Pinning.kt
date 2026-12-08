package app.phonedeck

import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.net.http.SslCertificate
import java.io.ByteArrayInputStream
import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate

/**
 * Wi-Fi trust, pinned to one PC. The app trusts only the system's CAs (not user-installed ones), so the PC's
 * certificate always comes here as "untrusted". It is accepted only when it was signed by the one Phone Deck CA
 * whose SHA-256 came in the pairing QR code, that CA is installed on the phone, both are in date, and the
 * certificate names the address being opened. Any other user CA on the phone is never trusted.
 */
object Pinning {
    fun accepts(error: SslError, pinHex: String?, url: String, saved: X509Certificate? = null): Boolean = runCatching {
        if (pinHex == null || error.primaryError != SslError.SSL_UNTRUSTED) return false
        val leaf = leafOf(error.certificate) ?: return false
        // the CA the app saved with its own Wi-Fi certificate, else one installed in Android's settings
        val ca = saved?.takeIf { sha256(it.encoded) == pinHex } ?: installedCa(pinHex) ?: return false
        ca.checkValidity()
        leaf.checkValidity()
        leaf.verify(ca.publicKey)
        val host = Uri.parse(url).host ?: return false
        // subjectAlternativeNames: [type, value]; 2 = DNS name, 7 = IP address
        leaf.subjectAlternativeNames?.any { (it[0] == 2 || it[0] == 7) && it[1] == host } == true
    }.getOrDefault(false)

    /** The pinned CA itself: the one saved with the app's own certificate, else the one installed in Android. */
    fun pinned(pinHex: String, saved: X509Certificate?): X509Certificate? = saved?.takeIf { sha256(it.encoded) == pinHex } ?: runCatching { installedCa(pinHex) }.getOrNull()

    /** Is the CA from the QR code installed on this phone? (Settings › Security › Encryption & credentials) */
    fun caInstalled(pinHex: String): Boolean = runCatching { installedCa(pinHex) != null }.getOrDefault(false)

    private fun installedCa(pinHex: String): X509Certificate? {
        val store = KeyStore.getInstance("AndroidCAStore").apply { load(null) }
        for (alias in store.aliases()) {
            if (!alias.startsWith("user:")) continue
            val c = store.getCertificate(alias) as? X509Certificate ?: continue
            if (sha256(c.encoded) == pinHex) return c
        }
        return null
    }

    private fun leafOf(cert: SslCertificate): X509Certificate? {
        if (Build.VERSION.SDK_INT >= 29) return cert.x509Certificate
        val der = SslCertificate.saveState(cert).getByteArray("x509-certificate") ?: return null
        return CertificateFactory.getInstance("X.509").generateCertificate(ByteArrayInputStream(der)) as X509Certificate
    }

    fun sha256(b: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { "%02x".format(it) }

}
