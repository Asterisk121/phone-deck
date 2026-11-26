package app.phonedeck

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings

/**
 * Starting with the phone. From Android 10 an app may open itself after a restart only when the owner has let it
 * "display over other apps". Phone Deck never draws over anything; that switch is only what lets BootReceiver open
 * the panel. The "Start with the phone" shortcut (long-press the app icon) opens Android's own page for it, where
 * the owner turns it on or off. Phone Deck itself never changes it.
 */
object StartWithPhone {
    const val ACTION = "app.phonedeck.START_WITH_PHONE"

    /** Can BootReceiver open the panel after a restart on this phone? */
    fun allowed(context: Context): Boolean = Build.VERSION.SDK_INT < 29 || Settings.canDrawOverlays(context)

    /** Handles the shortcut; returns true when the intent was it. */
    fun handle(context: Context, intent: Intent?): Boolean {
        if (intent?.action != ACTION) return false
        intent.action = Intent.ACTION_MAIN // so a later recreate does not open the page again
        if (Build.VERSION.SDK_INT < 29) return true // older phones need no switch
        val page = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:${context.packageName}"))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { context.startActivity(page) } catch (_: ActivityNotFoundException) {
            context.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:${context.packageName}"))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        return true
    }
}
