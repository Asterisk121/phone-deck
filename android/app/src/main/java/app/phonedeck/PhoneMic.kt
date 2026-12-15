package app.phonedeck

import android.annotation.SuppressLint
import android.app.Activity
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.widget.Toast
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import kotlin.concurrent.thread

/**
 * This phone as the PC's microphone: 48 kHz mono sound sent to the paired PC as it is picked up. It runs only while
 * the owner has it switched on and the app is in front, and nothing is kept on either side.
 */
class PhoneMic(private val activity: Activity) {
    /** what the switch in the app's settings shows */
    var on by mutableStateOf(false)
        private set
    @Volatile private var turn = 0

    fun stop() {
        turn++
        on = false
    }

    @SuppressLint("MissingPermission") // MainActivity asks before it calls
    fun start(pc: PcClient) {
        if (on) return
        on = true
        val mine = ++turn
        thread {
            var why: String? = null
            val rate = 48_000
            val least = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            val recorder = runCatching { AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(least, 9600)) }.getOrNull()
            try {
                if (recorder == null || recorder.state != AudioRecord.STATE_INITIALIZED) why = "The microphone is not available"
                else {
                    recorder.startRecording()
                    val piece = ByteArray(1920) // 20 ms
                    // the PC ends a request after a few minutes, so a new one is started before that
                    while (turn == mine && why == null) why = send(pc, recorder, piece, mine)
                }
            } catch (_: Exception) {
                why = "Lost the PC, so the microphone is off"
            } finally {
                runCatching { recorder?.stop() }
                recorder?.release()
            }
            activity.runOnUiThread {
                if (turn != mine) return@runOnUiThread
                on = false
                why?.let { Toast.makeText(activity, it, Toast.LENGTH_LONG).show() }
            }
        }
    }

    /** One request. Null to carry on with another, or why the microphone has to stop. */
    private fun send(pc: PcClient, recorder: AudioRecord, piece: ByteArray, mine: Int): String? {
        val c = pc.upload("api/mic/stream")
        var broken = false // the microphone itself failed: another request would fail the same way, over and over
        try {
            val until = System.currentTimeMillis() + 240_000
            runCatching {
                c.outputStream.use { out ->
                    while (turn == mine && System.currentTimeMillis() < until) {
                        val n = recorder.read(piece, 0, piece.size)
                        if (n <= 0) { broken = true; break }
                        out.write(piece, 0, n)
                    }
                }
            } // a PC that refuses closes early, and its answer says why
            val status = c.responseCode
            if (broken) return "The microphone stopped"
            if (status == 200) return null
            val said = runCatching { JSONObject(c.errorStream.bufferedReader().use { it.readText() }).optString("error") }.getOrDefault("")
            return said.ifEmpty { "The PC did not take the microphone" }.replaceFirstChar { it.uppercase() }
        } finally {
            c.disconnect()
        }
    }
}
