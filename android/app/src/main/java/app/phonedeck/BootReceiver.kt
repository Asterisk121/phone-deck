package app.phonedeck

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/**
 * Opens the panel again after the phone restarts, so a desk phone needs no tap. On Android 10 and later this works
 * only once the owner has turned on "Start with the phone" (StartWithPhone.kt); without it Android would drop it.
 */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        if (!Prefs(context).startOnBoot) return
        if (!StartWithPhone.allowed(context)) { Log.i("PhoneDeck", "boot: not opening, Start with the phone is off"); return }
        Log.i("PhoneDeck", "boot: opening the panel")
        context.startActivity(
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
    }
}
