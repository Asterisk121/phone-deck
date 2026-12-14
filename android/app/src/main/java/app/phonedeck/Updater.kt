package app.phonedeck

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import kotlin.concurrent.thread

/**
 * Offers the newer app that came with the PC's Phone Deck. It only ever comes from the paired PC, and Android itself
 * refuses an app signed with a different key, then asks the owner before installing it.
 */
class Updater(private val activity: Activity) {
    private var asked = false
    private var busy = false
    private var receiver: BroadcastReceiver? = null

    /** `offer` shows the question, in the app's own style, with the PC's version name and what "Update" does */
    fun check(pc: PcClient, offer: (String, () -> Unit) -> Unit) {
        if (asked || busy) return
        busy = true
        thread {
            val app = pc.get("api/app")
            activity.runOnUiThread {
                busy = false
                if (activity.isFinishing || app == null || app.optInt("code") <= BuildConfig.VERSION_CODE) return@runOnUiThread
                asked = true
                offer(app.optString("name")) { install(pc) }
            }
        }
    }

    private fun say(text: String) = Toast.makeText(activity, text, Toast.LENGTH_LONG).show()

    private fun install(pc: PcClient) {
        // Android asks once for leave to install; the offer comes back when the owner returns
        if (!activity.packageManager.canRequestPackageInstalls()) {
            asked = false
            say("Allow Phone Deck to install its update, then come back")
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            return
        }
        say("Downloading the update")
        thread {
            val ok = runCatching {
                val installer = activity.packageManager.packageInstaller
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply { setAppPackageName(activity.packageName) }
                val id = installer.createSession(params)
                installer.openSession(id).use { session ->
                    val got = session.openWrite("app.apk", 0, -1).use { out -> pc.download("api/app.apk", out).also { if (it) session.fsync(out) } }
                    if (!got) { session.abandon(); error("download failed") }
                    session.commit(status(id).intentSender)
                }
            }.isSuccess
            if (!ok) activity.runOnUiThread { asked = false; say("The update did not download. It will be offered again") }
        }
    }

    private fun status(id: Int): PendingIntent {
        val action = "${activity.packageName}.UPDATE"
        if (receiver == null) {
            val r = object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) {
                    val code = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
                    if (code == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)?.let { activity.startActivity(it) }
                    } else if (code != PackageInstaller.STATUS_SUCCESS) say("The update was not installed")
                }
            }
            if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(r, IntentFilter(action), Context.RECEIVER_NOT_EXPORTED)
            else @Suppress("UnspecifiedRegisterReceiverFlag") activity.registerReceiver(r, IntentFilter(action))
            receiver = r
        }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
        return PendingIntent.getBroadcast(activity, id, Intent(action).setPackage(activity.packageName), flags)
    }

    fun close() { receiver?.let { activity.unregisterReceiver(it) }; receiver = null }
}
