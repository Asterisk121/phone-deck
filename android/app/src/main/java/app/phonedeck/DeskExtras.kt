package app.phonedeck

import android.view.MotionEvent
import android.os.Looper
import android.os.Handler
import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.view.Window
import android.view.WindowManager
import org.json.JSONArray
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

/**
 * Wake-on-LAN, sent by the phone itself: the PC is asleep or off, so it can't help. The "magic packet" is
 * 6 bytes of 0xFF and then the PC's network card address 16 times, sent as a UDP broadcast on port 9 to the
 * PC's own network and to everyone on this one. The addresses come from the PC while it was on, and only when
 * the owner turned on "Let phones wake this PC" in Settings.
 */
object Wol {
    data class Target(val mac: ByteArray, val broadcast: InetAddress)

    /** The saved targets (JSON from the panel: [{mac, ip, netmask}]), or none. */
    fun targets(json: String?): List<Target> = runCatching {
        val a = JSONArray(json ?: return emptyList())
        (0 until a.length()).mapNotNull { i ->
            val o = a.getJSONObject(i)
            val mac = o.getString("mac").split(':').takeIf { it.size == 6 }?.map { it.toInt(16).toByte() }?.toByteArray() ?: return@mapNotNull null
            val ip = o.getString("ip").split('.').map { it.toInt() }
            val mask = o.getString("netmask").split('.').map { it.toInt() }
            if (ip.size != 4 || mask.size != 4) return@mapNotNull null
            val b = ByteArray(4) { (ip[it] or (mask[it].inv() and 0xFF)).toByte() }
            Target(mac, InetAddress.getByAddress(b))
        }
    }.getOrDefault(emptyList())

    fun packet(mac: ByteArray): ByteArray = ByteArray(6) { 0xFF.toByte() } + (1..16).flatMap { mac.toList() }

    /** Runs off the main thread. Sends each packet three times, since UDP may drop one. */
    fun send(targets: List<Target>): Boolean = runCatching {
        DatagramSocket().use { s ->
            s.broadcast = true
            repeat(3) {
                for (t in targets) {
                    val p = packet(t.mac)
                    for (to in listOf(t.broadcast, InetAddress.getByName("255.255.255.255"))) s.send(DatagramPacket(p, p.size, to, 9))
                }
                Thread.sleep(150)
            }
        }
        true
    }.getOrDefault(false)
}

/**
 * Dims the screen in a dark room (the panel's "Dim in a dark room" switch). It waits for a few seconds of the
 * same reading before changing anything, so a hand passing over the sensor doesn't flicker the screen.
 */
class DarkRoomDimmer(context: Context, private val window: Window) : SensorEventListener {
    private val sensors = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val light = sensors.getDefaultSensor(Sensor.TYPE_LIGHT)
    private var listening = false
    private var dim = false
    private var darkSince = 0L
    private var brightSince = 0L

    val available get() = light != null

    private val later = Handler(Looper.getMainLooper())
    private var dimQueued = false // Handler.hasCallbacks needs Android 10; the app supports 8
    private val dimAgain = Runnable { dimQueued = false; if (listening && darkSince != 0L) setDim(true) }
    private var swallowing = false

    /**
     * A touch on a dimmed screen only brightens it: the whole gesture is swallowed, so it can't press anything.
     * Returns true when the event is used up.
     */
    fun onTouch(action: Int): Boolean {
        if (action == MotionEvent.ACTION_DOWN) {
            swallowing = dim
            if (dim) setDim(false)
            later.removeCallbacks(dimAgain); dimQueued = false
            if (darkSince != 0L) { later.postDelayed(dimAgain, AWAKE_MS); dimQueued = true }
        }
        return swallowing
    }

    fun enable(on: Boolean) {
        if (on == listening || light == null) return
        listening = on
        if (on) sensors.registerListener(this, light, SensorManager.SENSOR_DELAY_NORMAL)
        else { sensors.unregisterListener(this); later.removeCallbacks(dimAgain); dimQueued = false; setDim(false) }
    }

    override fun onSensorChanged(e: SensorEvent) {
        val lux = e.values.firstOrNull() ?: return
        val now = System.currentTimeMillis()
        if (lux < DARK_LUX) { brightSince = 0; if (darkSince == 0L) darkSince = now; if (!dim && !dimQueued && now - darkSince > SETTLE_MS) setDim(true) }
        else if (lux > BRIGHT_LUX) { darkSince = 0; if (brightSince == 0L) brightSince = now; if (dim && now - brightSince > SETTLE_MS / 3) setDim(false) }
    }

    override fun onAccuracyChanged(s: Sensor?, a: Int) {}

    private fun setDim(on: Boolean) {
        dim = on
        window.attributes = window.attributes.apply {
            screenBrightness = if (on) DIM_LEVEL else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        }
    }

    companion object {
        private const val DARK_LUX = 4f
        private const val BRIGHT_LUX = 12f
        private const val SETTLE_MS = 6_000L
        private const val DIM_LEVEL = 0.04f
        private const val AWAKE_MS = 30_000L
    }
}
