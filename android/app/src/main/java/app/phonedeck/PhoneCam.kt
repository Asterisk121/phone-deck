package app.phonedeck

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.Rect
import android.graphics.YuvImage
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import android.widget.Toast
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * This phone as the PC's webcam: JPEG pictures of about 720p, upright and (for the front camera) mirrored the way a
 * mirror shows you, sent to the paired PC as they are taken. It runs only while the owner has it switched on and the
 * app is in front, and nothing is kept on either side. The front or back camera can be changed while it runs.
 */
class PhoneCam(private val activity: Activity) {
    /** what the switch in the app's settings shows */
    var on by mutableStateOf(false)
        private set
    /** which camera: the front one (facing you) or the back one */
    var front by mutableStateOf(false)
    @Volatile private var turn = 0
    @Volatile private var problem: String? = null

    // lazy: the activity has no system services until its onCreate, and this object is made before that
    private val manager by lazy { activity.getSystemService(Context.CAMERA_SERVICE) as CameraManager }
    private val frames = ArrayBlockingQueue<ByteArray>(2)
    private var worker: HandlerThread? = null
    private var handler: Handler? = null
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var reader: ImageReader? = null
    private var lastAt = 0L

    fun stop() {
        turn++
        on = false
        val h = handler
        if (h != null) h.post { close() } else close()
    }

    /** Picks the other camera while filming. */
    fun choose(wantFront: Boolean) {
        if (front == wantFront) return
        front = wantFront
        val h = handler ?: return
        if (on) { val mine = turn; h.post { if (turn == mine) open(mine) } }
    }

    fun start(pc: PcClient) {
        if (on) return
        on = true
        problem = null
        frames.clear()
        val mine = ++turn
        val t = HandlerThread("phonecam").also { it.start() }
        worker = t
        val h = Handler(t.looper).also { handler = it }
        h.post { open(mine) }
        thread {
            var why: String? = null
            try {
                while (turn == mine && why == null) {
                    why = problem ?: send(pc, mine)
                }
            } catch (_: Exception) {
                why = "Lost the PC, so the camera is off"
            }
            h.post { close(); t.quitSafely() }
            activity.runOnUiThread {
                if (turn != mine) return@runOnUiThread
                on = false
                why?.let { Toast.makeText(activity, it, Toast.LENGTH_LONG).show() }
            }
        }
    }

    private fun idFor(wantFront: Boolean): String? = manager.cameraIdList.firstOrNull {
        manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) ==
            if (wantFront) CameraCharacteristics.LENS_FACING_FRONT else CameraCharacteristics.LENS_FACING_BACK
    }

    @SuppressLint("MissingPermission") // MainActivity asks before it calls
    @Suppress("DEPRECATION")
    private fun open(mine: Int) {
        close()
        try {
            val id = idFor(front) ?: idFor(!front) ?: run { problem = "This phone has no camera"; return }
            val chars = manager.getCameraCharacteristics(id)
            val isFront = chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT
            val sizes = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)?.getOutputSizes(ImageFormat.YUV_420_888).orEmpty()
            val size = sizes.filter { it.width <= 1280 && it.height <= 960 }.maxByOrNull { it.width * it.height } ?: sizes.minByOrNull { it.width * it.height }
            if (size == null) { problem = "This camera cannot be used"; return }
            val sensor = chars.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
            val r = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 2)
            reader = r
            r.setOnImageAvailableListener({ rd ->
                val img = rd.acquireLatestImage() ?: return@setOnImageAvailableListener
                try {
                    val now = System.currentTimeMillis()
                    if (turn != mine || now - lastAt < 55) return@setOnImageAvailableListener // about 18 pictures a second at most
                    lastAt = now
                    val turned = displayDegrees()
                    // how far the sensor's picture must turn to be upright for the way the phone is held
                    val rotate = if (isFront) (sensor + turned) % 360 else (sensor - turned + 360) % 360
                    val jpeg = encode(img, rotate, isFront)
                    if (!frames.offer(jpeg)) { frames.poll(); frames.offer(jpeg) } // the newest picture matters, not the backlog
                } catch (_: Exception) {
                    // one bad picture is skipped
                } finally {
                    img.close()
                }
            }, handler)
            manager.openCamera(id, object : CameraDevice.StateCallback() {
                override fun onOpened(d: CameraDevice) {
                    if (turn != mine || reader !== r) { d.close(); return }
                    device = d
                    runCatching {
                        val request = d.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply { addTarget(r.surface); set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO) }
                        d.createCaptureSession(listOf(r.surface), object : CameraCaptureSession.StateCallback() {
                            override fun onConfigured(s: CameraCaptureSession) {
                                if (turn != mine || device !== d) { s.close(); return }
                                session = s
                                runCatching { s.setRepeatingRequest(request.build(), null, handler) }.onFailure { problem = "The camera could not start" }
                            }
                            override fun onConfigureFailed(s: CameraCaptureSession) { problem = "The camera could not start" }
                        }, handler)
                    }.onFailure { problem = "The camera could not start" }
                }
                override fun onDisconnected(d: CameraDevice) { d.close(); if (device === d) { device = null; problem = "The camera was taken by another app" } }
                override fun onError(d: CameraDevice, error: Int) { d.close(); if (device === d || device == null) { device = null; problem = "The camera is not available" } }
            }, handler)
        } catch (_: Exception) {
            problem = "The camera is not available"
        }
    }

    private fun close() {
        runCatching { session?.close() }
        session = null
        runCatching { device?.close() }
        device = null
        runCatching { reader?.close() }
        reader = null
    }

    @Suppress("DEPRECATION")
    private fun displayDegrees(): Int = when (activity.windowManager.defaultDisplay.rotation) {
        Surface.ROTATION_90 -> 90
        Surface.ROTATION_180 -> 180
        Surface.ROTATION_270 -> 270
        else -> 0
    }

    private fun encode(img: Image, rotate: Int, mirror: Boolean): ByteArray {
        val w = img.width
        val h = img.height
        val nv21 = ByteArray(w * h * 3 / 2)
        val y = img.planes[0]
        for (row in 0 until h) { y.buffer.position(row * y.rowStride); y.buffer.get(nv21, row * w, w) }
        val u = img.planes[1]
        val v = img.planes[2]
        var at = w * h
        for (row in 0 until h / 2) for (col in 0 until w / 2) {
            nv21[at++] = v.buffer.get(row * v.rowStride + col * v.pixelStride)
            nv21[at++] = u.buffer.get(row * u.rowStride + col * u.pixelStride)
        }
        val flat = ByteArrayOutputStream(w * h / 4)
        YuvImage(nv21, ImageFormat.NV21, w, h, null).compressToJpeg(Rect(0, 0, w, h), 80, flat)
        if (rotate == 0 && !mirror) return flat.toByteArray()
        val bytes = flat.toByteArray()
        val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return bytes
        val m = Matrix().apply { postRotate(rotate.toFloat()); if (mirror) postScale(-1f, 1f) }
        val turned = android.graphics.Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, m, true)
        val out = ByteArrayOutputStream(bytes.size)
        turned.compress(android.graphics.Bitmap.CompressFormat.JPEG, 78, out)
        if (turned !== bitmap) turned.recycle()
        bitmap.recycle()
        return out.toByteArray()
    }

    /** One request: pictures, each with its length in front. Null to carry on with another, or why the camera has to stop. */
    private fun send(pc: PcClient, mine: Int): String? {
        val c = pc.upload("api/camera/stream")
        try {
            val until = System.currentTimeMillis() + 240_000
            runCatching {
                c.outputStream.use { out ->
                    val head = ByteArray(4)
                    while (turn == mine && problem == null && System.currentTimeMillis() < until) {
                        val jpeg = frames.poll(500, TimeUnit.MILLISECONDS) ?: continue
                        head[0] = (jpeg.size ushr 24).toByte(); head[1] = (jpeg.size ushr 16).toByte(); head[2] = (jpeg.size ushr 8).toByte(); head[3] = jpeg.size.toByte()
                        out.write(head)
                        out.write(jpeg)
                        out.flush()
                    }
                }
            } // a PC that refuses closes early, and its answer says why
            problem?.let { return it }
            if (turn != mine) return null
            val status = c.responseCode
            if (status == 200) return null
            val said = runCatching { JSONObject(c.errorStream.bufferedReader().use { it.readText() }).optString("error") }.getOrDefault("")
            return said.ifEmpty { "The PC did not take the camera" }.replaceFirstChar { it.uppercase() }
        } finally {
            c.disconnect()
        }
    }
}
