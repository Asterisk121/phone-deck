package app.phonedeck

import android.content.Context
import android.os.Build
import org.json.JSONObject
import java.io.File
import kotlin.concurrent.thread

/**
 * A crash is written to a file as the app goes down, and handed to the paired PC the next time they talk. The phone
 * never sends anything to the internet; the PC cleans the report and sends it on only if its owner allows that.
 */
object CrashNote {
    private fun file(context: Context) = File(context.filesDir, "crash.json")
    private var watching = false

    fun watch(context: Context) {
        if (watching) return
        watching = true
        val app = context.applicationContext
        val before = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { t, e ->
            runCatching {
                // class and frames only: an exception's message can hold addresses or typed text
                val stack = e.stackTrace.take(12).joinToString("\n") { "at ${it.className}.${it.methodName} (${it.fileName}:${it.lineNumber})" }
                file(app).writeText(JSONObject().put("where", "phone").put("crash", true).put("message", "${e.javaClass.name} on Android ${Build.VERSION.RELEASE}").put("stack", stack).toString())
            }
            before?.uncaughtException(t, e)
        }
    }

    fun deliver(context: Context, pc: PcClient) {
        val note = file(context.applicationContext)
        if (!note.exists()) return
        thread { runCatching { if (pc.post("api/errors", JSONObject(note.readText())).status == 200) note.delete() } }
    }
}
