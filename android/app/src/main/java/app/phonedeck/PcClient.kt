package app.phonedeck

import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONObject

/** The part of the PC's /api/state the native screens use so far (panel/src/api.ts has the whole shape). */
data class Gpu(val load: Int, val tempC: Int?)
data class Drive(val name: String, val used: Int, val freeGB: Int)
data class PcState(
    val cpu: Int, val memory: Int, val uptimeSec: Long, val gpu: Gpu?, val rxBps: Double?, val txBps: Double?,
    val drives: List<Drive>, val clock24: Boolean?,
    val home: List<Placed>?, val power: List<String>, val audio: Boolean, val alerts: List<Alert>, val shortcutLook: String?,
    val game: Game?, val steam: Boolean, val gameKeys: Boolean,
    val art: Boolean, val perf: Boolean, val highlights: Boolean, val playing: List<String>, val idle: List<String>,
    val status: Status = Status(), val raw: JSONObject? = null,
)

data class Fps(val status: String, val fps: Int?, val low: Int?)
data class Game(val id: Int, val name: String, val since: Long, val playtime: Int, val input: Boolean, val buttons: List<Pair<String, String>>, val fps: Fps?)

/** A widget on a page: how many cells of the 8 by 4 grid it takes (null: the widget's usual size). */
data class Placed(val widget: String, val size: String?, val cols: Int?, val rows: Int?, val metric: String? = null, val limit: Int? = null, val more: JSONObject? = null, val x: Int? = null, val y: Int? = null)

/** A page's widgets as the layout writes them. older: saved on the coarser grid, whose cells were twice as big. */
internal fun placedFrom(a: org.json.JSONArray, older: Boolean): List<Placed> =
    (0 until a.length()).mapNotNull { a.optJSONObject(it) }.filterNot { it.optBoolean("hidden") }.map {
        fun cells(k: String, max: Int) = if (it.has(k)) minOf(max, it.optInt(k) * if (older) 2 else 1) else null
        val opts = it.optJSONObject("opts")
        Placed(it.optString("w"), it.optString("size").ifEmpty { null }, cells("cols", 8), cells("rows", 6), opts?.optString("metric")?.ifEmpty { null }, opts?.takeIf { o -> o.has("rows") }?.optInt("rows"), opts, x = if (it.has("x") && it.has("y")) it.optInt("x") else null, y = if (it.has("x") && it.has("y")) it.optInt("y") else null)
    }
data class Alert(val critical: Boolean, val text: String)
data class Shortcut(val id: String, val label: String, val confirm: Boolean, val icon: String?)
data class Audio(val volume: Float, val muted: Boolean, val micMuted: Boolean, val sessions: List<AudioApp> = emptyList())
data class AudioApp(val pid: Int, val name: String, val volume: Float)
data class SteamGame(val id: Int, val name: String, val lastPlayed: Long, val installed: Boolean, val download: Int?)
/** What an action got back. A 403 or 429 here means "not that, not now", not that the key is bad. */
data class Answer(val status: Int, val body: JSONObject)

sealed interface PcReply {
    data class Ok(val state: PcState) : PcReply
    /** the PC refused the key: stop asking, or the agent's lockout would shut every phone out */
    data object Refused : PcReply
    data object Unreachable : PcReply
}

/**
 * Reads the PC over the USB tunnel with the key the panel was paired with. The key goes only in the header, only to
 * this phone's own loopback address, and is not stored by the app. Call from a background thread.
 */
class PcClient(private val base: String, private val key: String?, private val tls: javax.net.ssl.SSLSocketFactory? = null) {
    // over the USB tunnel the phone shows its key; over Wi-Fi its certificate, and only to the pinned PC
    init { require(if (tls == null) base.startsWith("http://127.0.0.1") && key != null else base.startsWith("https://")) { "not a way to this PC" } }

    private fun open(path: String): HttpURLConnection = (URL(base + path).openConnection() as HttpURLConnection).also {
        if (it is javax.net.ssl.HttpsURLConnection) it.sslSocketFactory = tls
        if (key != null && tls == null) it.setRequestProperty("Authorization", "Bearer $key")
    }

    /** A request whose body is written as it happens: the phone's microphone. */
    fun upload(path: String): HttpURLConnection = open(path).also {
        it.connectTimeout = 3_000
        it.readTimeout = 8_000
        it.instanceFollowRedirects = false
        it.useCaches = false
        it.requestMethod = "POST"
        it.doOutput = true
        it.setChunkedStreamingMode(1920)
        it.setRequestProperty("Content-Type", "application/octet-stream")
    }

    // Answers are read to the end and the connection is not dropped, so the next request reuses it: over Wi-Fi that
    // saves a certificate handshake every time. Only a picture stream, which has no end, is cut off.
    fun state(): PcReply = runCatching {
        val c = open("api/state")
        c.connectTimeout = 3_000
        c.readTimeout = 5_000
        c.instanceFollowRedirects = false
        c.useCaches = false
        val status = c.responseCode
        val text = (if (status < 400) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() }
        when (status) {
            200 -> PcReply.Ok(parse(JSONObject(text.orEmpty())))
            401, 403, 429 -> PcReply.Refused
            else -> PcReply.Unreachable
        }
    }.getOrDefault(PcReply.Unreachable)

    fun shortcuts(): List<Shortcut>? = send("api/shortcuts", null).takeIf { it.status == 200 }?.body?.optJSONArray("shortcuts")?.let { a ->
        (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { Shortcut(it.optString("id"), it.optString("label"), it.optString("danger") != "safe", it.optString("icon").ifEmpty { null }) }
    }

    fun audio(): Audio? = send("api/audio", null).takeIf { it.status == 200 }?.body?.let {
        val apps = it.optJSONArray("sessions")
        Audio(
            it.optDouble("volume", 0.0).toFloat(), it.optBoolean("muted"), it.optBoolean("micMuted"),
            (0 until (apps?.length() ?: 0)).mapNotNull { i -> apps?.optJSONObject(i) }.map { a -> AudioApp(a.optInt("pid"), a.optString("name"), a.optDouble("volume", 0.0).toFloat()) },
        )
    }

    /** every installed game, as the panel's "All games" lists them */
    fun games(): List<SteamGame>? = get("api/steam?all=1")?.optJSONArray("games")?.let { a ->
        (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map {
            SteamGame(it.optInt("id"), it.optString("name"), it.optLong("lastPlayed"), it.optBoolean("installed"), if (it.has("download")) Math.round(it.optDouble("download") * 100).toInt() else null)
        }
    }

    fun post(path: String, body: JSONObject): Answer = send(path, body)

    /** Reads a camera's picture stream, handing over each JPEG, until `wanted` is false or it ends. Returns the HTTP status. */
    fun frames(path: String, wanted: () -> Boolean, frame: (ByteArray) -> Unit): Int {
        var status = 0
        runCatching {
            val c = open(path)
            try {
                c.connectTimeout = 3_000
                c.readTimeout = 10_000
                c.instanceFollowRedirects = false
                c.useCaches = false
                status = c.responseCode
                if (status != 200) return@runCatching
                val input = c.inputStream.buffered(65536)
                val jpeg = java.io.ByteArrayOutputStream()
                var last = -1
                var inside = false
                while (wanted()) {
                    val b = input.read()
                    if (b < 0) break
                    if (inside) {
                        jpeg.write(b)
                        if (last == 0xFF && b == 0xD9) { frame(jpeg.toByteArray()); jpeg.reset(); inside = false }
                        else if (jpeg.size() > 4_000_000) { jpeg.reset(); inside = false }
                    } else if (last == 0xFF && b == 0xD8) { inside = true; jpeg.write(0xFF); jpeg.write(0xD8) }
                    last = b
                }
            } finally { c.disconnect() }
        }
        return status
    }

    /** Copies a file from the PC into `into`. False unless every byte the PC announced arrived. */
    fun download(path: String, into: java.io.OutputStream): Boolean = runCatching {
        val c = open(path)
        c.connectTimeout = 3_000
        c.readTimeout = 20_000
        c.instanceFollowRedirects = false
        c.useCaches = false
        if (c.responseCode != 200) return@runCatching false
        val size = c.contentLengthLong
        size in 1..200_000_000L && c.inputStream.use { it.copyTo(into) } == size
    }.getOrDefault(false)

    fun get(path: String): JSONObject? = send(path, null).takeIf { it.status == 200 }?.body

    private fun send(path: String, body: JSONObject?): Answer = runCatching {
        val c = open(path)
        c.connectTimeout = 3_000
        c.readTimeout = 8_000
        c.instanceFollowRedirects = false
        c.useCaches = false
        if (body != null) {
            c.requestMethod = "POST"
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toString().toByteArray()) }
        }
        val status = c.responseCode
        val text = (if (status < 400) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() }
        Answer(status, runCatching { JSONObject(text ?: "{}") }.getOrDefault(JSONObject()))
    }.getOrDefault(Answer(0, JSONObject()))

    /** The same short list the panel raises (widgets.tsx alertsFor). */
    private fun alerts(j: JSONObject): List<Alert> {
        val out = mutableListOf<Alert>()
        fun each(name: String, f: (JSONObject) -> Unit) { j.optJSONArray(name)?.let { a -> for (i in 0 until a.length()) a.optJSONObject(i)?.let(f) } }
        each("disks") { val used = it.optInt("usedPercent"); if (used >= 80) out += Alert(used >= 90, "Drive ${it.optString("name")} is $used% full") }
        j.optJSONObject("battery")?.let { val p = it.optInt("percent"); if (!it.optBoolean("charging") && p <= 30) out += Alert(p <= 15, "Battery $p%") }
        val mem = j.getJSONObject("metrics").optInt("memUsedPercent")
        if (mem >= 85) out += Alert(mem >= 92, "Memory $mem% used")
        each("ping") { if (it.isNull("ms")) out += Alert(true, "${it.optString("name")}: no reply") }
        each("gpu") { if (!it.isNull("tempC") && it.optInt("tempC") >= 85) out += Alert(true, "GPU ${it.optInt("tempC")}°C") }
        j.optJSONObject("wifi")?.let { if (it.optInt("percent", 100) < 30) out += Alert(false, "Wi-Fi signal ${it.optInt("percent")}%") }
        return out.sortedByDescending { it.critical }
    }

    private fun parse(j: JSONObject): PcState {
        val m = j.getJSONObject("metrics")
        val g = j.optJSONArray("gpu")?.optJSONObject(0)
        val net = j.optJSONObject("net")
        val disks = j.optJSONArray("disks")
        val display = j.optJSONObject("display")
        val controls = j.optJSONObject("controls")
        val layout = j.optJSONObject("layout")
        val older = layout?.optInt("v") != 2 // an older layout counted cells twice as big
        val home = layout?.optJSONObject("pages")?.optJSONArray("home")?.let { placedFrom(it, older) }
        val power = controls?.optJSONArray("power")
        val gp = display?.optJSONObject("game")
        fun part(k: String) = gp?.opt(k) != false
        fun side(k: String, usual: List<String>) = gp?.optJSONArray(k)?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: usual.filter { part(it) }
        val game = j.optJSONObject("game")?.let { g ->
            val buttons = g.optJSONArray("buttons")
            Game(
                g.optInt("id"), g.optString("name"), g.optLong("since"), g.optInt("playtime"), g.optBoolean("input"),
                (0 until (buttons?.length() ?: 0)).mapNotNull { buttons?.optJSONObject(it) }.map { it.optString("id") to it.optString("label") },
                g.optJSONObject("fps")?.let { Fps(it.optString("status"), if (it.has("fps")) it.optInt("fps") else null, if (it.optInt("low1") > 0) it.optInt("low1") else null) },
            )
        }
        return PcState(
            home = home, status = statusOf(j), raw = j,
            game = game, steam = controls?.optBoolean("steam") == true, gameKeys = controls?.optBoolean("gameKeys") == true,
            art = part("art"), perf = part("perf"), highlights = part("highlights"),
            playing = side("playing", listOf("keys", "sound", "friends")), idle = side("idle", listOf("sound", "friends", "library")),
            power = (0 until (power?.length() ?: 0)).map { power!!.optString(it) },
            audio = controls?.optBoolean("audio") == true,
            alerts = alerts(j),
            shortcutLook = display?.optString("shortcutLook")?.ifEmpty { null },
            cpu = m.optDouble("cpuPercent", 0.0).toInt(),
            memory = m.optDouble("memUsedPercent", 0.0).toInt(),
            uptimeSec = m.optLong("uptimeSec"),
            gpu = g?.let { Gpu(it.optDouble("loadPercent", 0.0).toInt(), if (it.isNull("tempC")) null else it.optInt("tempC")) },
            rxBps = net?.optDouble("rxBps"),
            txBps = net?.optDouble("txBps"),
            drives = (0 until (disks?.length() ?: 0)).mapNotNull { disks?.optJSONObject(it) }.map { Drive(it.optString("name"), it.optDouble("usedPercent", 0.0).toInt(), it.optDouble("freeGB", 0.0).toInt()) },
            clock24 = display?.takeIf { it.has("clock24") }?.optBoolean("clock24"),
        )
    }
}
