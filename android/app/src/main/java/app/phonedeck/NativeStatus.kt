package app.phonedeck

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject

/** The PC-status figures the status widgets show (panel/src/api.ts: metrics.cores, history, wifi, top, ping, containers). */
data class Status(
    val cores: List<Int> = emptyList(), val cpuPast: List<Float> = emptyList(), val memPast: List<Float> = emptyList(),
    val rxPast: List<Float> = emptyList(), val txPast: List<Float> = emptyList(), val stepSec: Int = 0,
    val wifi: Pair<Int, String?>? = null, val battery: Pair<Int, Boolean>? = null,
    val topCpu: List<Pair<String, String>> = emptyList(), val topMemory: List<Pair<String, String>> = emptyList(),
    val ping: List<Pair<String, Int?>> = emptyList(), val containers: List<Pair<String, String>>? = null, val dockerDown: String = "",
)

internal fun statusOf(j: JSONObject): Status {
    fun <T> list(a: JSONArray?, f: (JSONObject) -> T) = (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }.map(f)
    fun numbers(a: JSONArray?) = (0 until (a?.length() ?: 0)).map { a!!.optDouble(it, 0.0).toFloat() }
    val h = j.optJSONObject("history")
    return Status(
        cores = numbers(j.optJSONObject("metrics")?.optJSONArray("cores")).map { it.toInt() },
        cpuPast = numbers(h?.optJSONArray("cpu")), memPast = numbers(h?.optJSONArray("mem")),
        rxPast = numbers(h?.optJSONArray("rx")), txPast = numbers(h?.optJSONArray("tx")), stepSec = h?.optInt("stepSec") ?: 0,
        wifi = j.optJSONObject("wifi")?.let { it.optInt("percent") to if (it.isNull("ssid")) null else it.optString("ssid") },
        battery = j.optJSONObject("battery")?.let { it.optInt("percent") to it.optBoolean("charging") },
        topCpu = list(j.optJSONArray("topCpu")) { it.optString("name") to "${it.optInt("cpuPercent")}%" },
        topMemory = list(j.optJSONArray("top")) { it.optString("name") to memory(it.optDouble("memMB", 0.0)) },
        ping = list(j.optJSONArray("ping")) { it.optString("name") to if (it.isNull("ms")) null else it.optInt("ms") },
        dockerDown = j.optString("dockerDown"), containers = j.optJSONArray("containers")?.let { a -> list(a) { it.optString("name") to it.optString("status") } },
    )
}

private fun memory(mb: Double) = if (mb >= 1024) "%.1f GB".format(mb / 1024) else "${mb.toInt()} MB"

private fun uptime(sec: Long): String {
    val d = sec / 86400
    val h = sec % 86400 / 3600
    val m = sec % 3600 / 60
    return if (d > 0) "${d}d ${h}h" else if (h > 0) "${h}h ${m}m" else "${m}m"
}

/** Bluetooth headphones, mouse and keyboard, as the PC reports them. */
internal fun batteries(s: PcState): List<Pair<String, Int>> = s.raw?.optJSONArray("deviceBatteries")
    ?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { it.optString("name") to it.optInt("percent") } }.orEmpty()

/** Draws the status widget `widget`; false when it is not one of them. */
@Composable
internal fun StatusWidget(deck: Deck, order: Int, place: Modifier, item: Placed, s: PcState, cache: HomeCache): Boolean {
    val st = s.status
    // ending programs and starting containers are off unless turned on in Settings on the PC
    fun may(what: String) = s.raw?.optJSONObject("controls")?.optBoolean(what) == true
    val end: ((Line) -> Unit)? = if (may("kill")) { l -> cache.sheet = "end:${l.name}" } else null
    val box: ((Line) -> Unit)? = if (may("docker")) { l -> cache.sheet = "box:${l.name}" } else null
    when (item.widget) {
        "battery" -> st.battery.let { b -> if (b == null) Nothing(deck, order, place, "Battery", "This PC has no battery", "None", art = "battery") else Stat(deck, order, place, "Battery", "${b.first}%", charging = b.second) }
        "drive" -> s.drives.maxByOrNull { it.used }.let { d -> if (d == null) Nothing(deck, order, place, "Drive", "No drive data") else Stat(deck, order, place, "Drive ${d.name}", "${d.used}%", "${d.freeGB} GB free") }
        "wifi" -> st.wifi.let { w -> if (w == null) Nothing(deck, order, place, "Wi-Fi", "No Wi-Fi data", art = "wifi") else Stat(deck, order, place, "Wi-Fi", "${w.first}%", w.second) }
        "uptime" -> Stat(deck, order, place, "Uptime", uptime(s.uptimeSec))
        "cores" -> Cores(deck, order, place, st.cores)
        "trends" -> Trends(deck, order, place, s)
        "device-batteries" -> Rows(deck, order, place, "Device batteries", item.limit, "No Bluetooth devices", batteries(s).map { Line(it.first, "${it.second}%", it.second, bad = it.second <= 15) }, short = "Devices", art = "battery")
        "disks" -> Rows(deck, order, place, "Disks", item.limit, "No drive data", s.drives.map { Line(it.name, "${it.used}%", it.used) }, art = "drives")
        "top-cpu" -> Rows(deck, order, place, "Top by CPU", item.limit, "Nothing is busy right now", st.topCpu.map { Line(it.first, it.second) }, short = "Top CPU", shortEmpty = "Idle", art = "race", press = end)
        "top-memory" -> Rows(deck, order, place, "Top by memory", item.limit, "No program data", st.topMemory.map { Line(it.first, it.second) }, short = "Top RAM", art = "pile", press = end)
        "ping" -> Rows(deck, order, place, "Latency", item.limit, "Add hosts in Settings", st.ping.map { Line(it.first, it.second?.let { ms -> "$ms ms" } ?: "no reply", bad = it.second == null) }, art = "pingpong")
        "containers" -> Rows(deck, order, place, "Containers", item.limit, if (st.containers == null) "Containers are off" else if (st.dockerDown == "missing") "Docker isn't installed" else if (st.dockerDown.isNotEmpty()) "Docker isn't running" else "No containers", st.containers.orEmpty().map { Line(it.first, it.second) }, short = "Docker", shortEmpty = if (st.containers == null || st.dockerDown.isNotEmpty()) "Off" else "None", art = "crates", press = box)
        "gauge" -> Gauge(deck, order, place, item.metric ?: "cpu", s)
        "stat" -> Chart(deck, order, place, item.metric ?: "cpu", s)
        else -> return false
    }
    return true
}

@Composable
internal fun Nothing(deck: Deck, order: Int, place: Modifier, title: String, why: String, short: String = "No data", art: String? = null, tiny: String = title.substringBefore(' ')) = Tile(deck, order, place) {
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val narrow = maxWidth < 120.dp
        Column(Modifier.fillMaxSize()) {
            Title(deck, if (narrow) tiny else title)
            Label(if (narrow) short else why, deck.look.font, 400, 12.sp, deck.look.muted, Modifier.padding(top = 4.dp))
            Spacer(Modifier.weight(1f).fillMaxWidth().padding(top = 8.dp).ambient(art, deck, 100))
        }
    }
}

internal class Line(val name: String, val value: String, val meter: Int? = null, val bad: Boolean = false, val id: String = "")

/** Name and figure, one to a line, as many as the tile is tall enough for. */
@Composable
internal fun Rows(deck: Deck, order: Int, place: Modifier, title: String, limit: Int?, empty: String, lines: List<Line>, short: String = title, shortEmpty: String = "None", art: String, press: ((Line) -> Unit)? = null) = Tile(deck, order, place) {
    val look = deck.look
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val narrow = maxWidth < 120.dp
        val metered = lines.any { it.meter != null }
        val each = if (narrow) 36f else if (metered || press != null) 32f else 24f
        val tiny = narrow && maxHeight < 56.dp // one cell: every line of it counts
        val fit = ((maxHeight.value - 20f) / each).toInt().coerceAtLeast(1)
        // a very wide tile takes two columns
        val across = if (maxWidth > 500.dp && lines.size > fit) 2 else 1
        Column(Modifier.fillMaxSize()) {
            Title(deck, if (narrow) short else title, live = art == "race" || art == "pile")
            if (lines.isEmpty()) Label(if (narrow) shortEmpty else empty, look.font, 400, 12.sp, look.muted, Modifier.padding(top = 4.dp))
            lines.take(minOf(fit * across, limit ?: Int.MAX_VALUE)).chunked(across).forEach { row ->
                Row(Modifier.fillMaxWidth().padding(top = if (tiny) 1.dp else 4.dp), horizontalArrangement = Arrangement.spacedBy(24.dp)) {
                    row.forEach { l ->
                        // a line that can be pressed is a little taller, for a finger
                        val touch = if (press == null) Modifier else Modifier.background(Color(look.raised), RoundedCornerShape(look.button))
                            .clickable { press(l) }.padding(horizontal = if (tiny) 4.dp else 6.dp, vertical = if (tiny) 0.dp else 4.dp)
                        Column(Modifier.weight(1f).then(touch)) {
                            val ink = if (l.bad) 0xFFFF9C8F else look.text
                            if (narrow) {
                                Label(l.name, look.font, 400, if (tiny) 10.sp else 11.sp, look.data, oneLine = true)
                                Snug(l.value, look.numbers, 400, if (tiny) 11f else 12f, ink)
                            } else Row(verticalAlignment = Alignment.CenterVertically) {
                                Label(l.name, look.font, look.labelWeight, 13.sp, look.text, Modifier.weight(1f), oneLine = true)
                                Label(l.value, look.numbers, 400, 13.sp, ink, Modifier.padding(start = 8.dp), oneLine = true)
                            }
                            if (l.meter != null && !narrow) Blocks(deck, l.meter, Modifier.padding(top = 4.dp).fillMaxWidth().height(6.dp))
                        }
                    }
                    repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
            Spacer(Modifier.weight(1f).fillMaxWidth().padding(top = 8.dp).ambient(art, deck))
        }
    }
}

/** Signal's block meter: one square per step of the value. */
@Composable
private fun Blocks(deck: Deck, percent: Int, modifier: Modifier) {
    val tick by rememberTick(deck)
    Canvas(modifier) {
    val cells = (size.width / (9.dp.toPx())).toInt().coerceAtLeast(1)
    val pitch = size.width / cells
    val lit = (percent.coerceIn(0, 100) * cells + 99) / 100
    val head = tick % (lit + 8)
    for (i in 0 until cells) drawRect(Color(deck.look.accent).copy(alpha = if (i >= lit) .16f else if (head - i in 0..2) 1f else .65f), Offset(i * pitch, 0f), Size(pitch - 2.dp.toPx(), size.height))
    }
}

/** History as columns of blocks, newest at the right. */
@Composable
private fun Past(deck: Deck, values: List<Float>, max: Float?, modifier: Modifier, ring: Boolean = false) {
    val tick by rememberTick(deck)
    Canvas(modifier) {
    val pitch = 6.dp.toPx()
    val cell = 4.dp.toPx()
    val across = (size.width / pitch).toInt()
    val rows = (size.height / pitch).toInt().coerceAtLeast(1)
    val shown = values.takeLast(across)
    val top = max ?: maxOf(shown.maxOrNull() ?: 1f, 1f)
    shown.forEachIndexed { i, v ->
        val high = Math.round(v / top * rows).coerceIn(1, rows)
        val x = size.width - (shown.size - i) * pitch
        // a light crosses the history from old to new; the newest column blinks
        val lit = !ring && tick % (shown.size + 20) - i in 0..2
        val dim = if (i == shown.lastIndex && tick / 5 % 2 == 1) .3f else 1f
        for (r in 0 until high) drawRect(Color(deck.look.accent).copy(alpha = (if (r == high - 1) .95f else if (lit) .75f else .4f) * dim), Offset(x, size.height - (r + 1) * pitch), Size(cell, cell))
    }
    if (ring && shown.isNotEmpty()) {
        val y = size.height - Math.round(shown.last() / top * rows).coerceIn(1, rows) * pitch + cell / 2
        val s = (4 + tick % 12 * 2).dp.toPx()
        drawRect(Color(deck.look.accent).copy(alpha = 1f - tick % 12 / 12f), Offset(size.width - pitch + cell / 2 - s / 2, y - s / 2), Size(s, s), style = Stroke(1.dp.toPx()))
    }
    }
}

@Composable
private fun Cores(deck: Deck, order: Int, place: Modifier, cores: List<Int>) = Tile(deck, order, place) {
    val look = deck.look
    val tick by rememberTick(deck)
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val w = maxWidth
        val figures = maxHeight >= 100.dp && w >= 140.dp
        Column(Modifier.fillMaxSize()) {
            Title(deck, if (w < 140.dp) "Cores" else "CPU cores (${cores.size})", live = true)
            if (cores.isEmpty()) Label("No per-core data", look.font, 400, 12.sp, look.muted)
            else {
                if (figures) Label(if (w < 200.dp) "Avg ${cores.average().toInt()}%  ·  max ${cores.max()}%" else "Average ${cores.average().toInt()}%  ·  busiest ${cores.max()}%", look.font, 400, 13.sp, look.data, Modifier.padding(top = 4.dp), oneLine = true)
                Canvas(Modifier.fillMaxWidth().weight(1f).padding(top = 8.dp)) {
                    val n = minOf(cores.size, if (size.width < 100.dp.toPx()) 8 else 32)
                    val per = (cores.size + n - 1) / n
                    val bars = cores.chunked(per).map { it.max() }
                    val pitch = size.width / bars.size
                    bars.forEachIndexed { i, v ->
                        val h = size.height * maxOf(6, v) / 100f
                        drawRect(Color(look.accent).copy(alpha = if (tick % (bars.size + 6) - i in 0..1) .34f else .18f), Offset(i * pitch, 0f), Size(pitch - 2.dp.toPx(), size.height))
                        drawRect(Color(look.accent), Offset(i * pitch, size.height - h), Size(pitch - 2.dp.toPx(), h))
                    }
                }
            }
        }
    }
}

@Composable
private fun Trends(deck: Deck, order: Int, place: Modifier, s: PcState) = Tile(deck, order, place) {
    val look = deck.look
    val st = s.status
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val all = listOf(
            Triple("CPU", "${s.cpu}%", st.cpuPast to 100f as Float?),
            Triple("Memory", "${s.memory}%", st.memPast to 100f as Float?),
            Triple("Down", speed(s.rxBps), st.rxPast to null as Float?),
        )
        val rows = all.take(((maxHeight.value - 20f) / 34f).toInt().coerceIn(1, 3))
        val w = maxWidth
        val side: Dp = if (w < 140.dp) 0.dp else 88.dp
        Column(Modifier.fillMaxSize()) {
            Title(deck, if (w < 220.dp) "Trends" else "Trends · last ${maxOf(1, Math.round(st.cpuPast.size * st.stepSec / 60f))} min", live = true)
            if (st.cpuPast.size < 2) Label("Collecting data", look.font, 400, 12.sp, look.muted)
            else rows.forEach { (name, now, past) ->
                Row(Modifier.fillMaxWidth().weight(1f).padding(top = 4.dp), verticalAlignment = Alignment.Bottom) {
                    if (side > 0.dp) Column(Modifier.width(side)) {
                        Label(name, look.font, 400, 11.sp, look.data, oneLine = true)
                        Label(now, look.numbers, 400, 13.sp, look.text, oneLine = true)
                    }
                    Past(deck, past.first, past.second, Modifier.weight(1f).fillMaxHeight())
                }
            }
        }
    }
}

private class Metric(val title: String, val text: String, val percent: Int, val past: List<Float> = emptyList(), val max: Float? = 100f)

private fun metric(which: String, s: PcState): Metric? = when (which) {
    "cpu" -> Metric("CPU", "${s.cpu}%", s.cpu, s.status.cpuPast)
    "memory" -> Metric("Memory", "${s.memory}%", s.memory, s.status.memPast)
    "gpu" -> s.gpu?.let { Metric("GPU", "${it.load}%", it.load) }
    "gpuTemp" -> s.gpu?.tempC?.let { Metric("GPU temp", "$it°C", it) }
    "disk" -> s.drives.maxByOrNull { it.used }?.let { Metric("Drive ${it.name}", "${it.used}%", it.used) }
    "battery" -> s.status.battery?.let { Metric("Battery", "${it.first}%", it.first) }
    "down" -> Metric("Download", speed(s.rxBps), 0, s.status.rxPast, null)
    "up" -> Metric("Upload", speed(s.txBps), 0, s.status.txPast, null)
    else -> null
}

@Composable
private fun Gauge(deck: Deck, order: Int, place: Modifier, which: String, s: PcState) {
    val m = metric(which, s) ?: return Nothing(deck, order, place, "Gauge", "No data")
    Tile(deck, order, place) {
        val look = deck.look
        val tick by rememberTick(deck)
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val title = maxHeight >= 80.dp
            val room = minOf(maxWidth.value, maxHeight.value - if (title) 18f else 0f)
            Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
                if (title) Box(Modifier.fillMaxWidth()) { Title(deck, m.title, live = true) }
                Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                    Canvas(Modifier.size(room.dp)) {
                        val w = size.width * .11f
                        val pen = Stroke(w, cap = StrokeCap.Butt)
                        val box = Size(size.width - w, size.height - w)
                        drawArc(Color(look.accent).copy(alpha = .18f), 135f, 270f, false, Offset(w / 2, w / 2), box, style = pen)
                        drawArc(Color(look.accent), 135f, 270f * m.percent.coerceIn(0, 100) / 100f, false, Offset(w / 2, w / 2), box, style = pen)
                        drawArc(Color(look.text).copy(alpha = .7f), 135f + minOf((tick % 30) * 18f, 270f * m.percent.coerceIn(0, 100) / 100f), 6f, false, Offset(w / 2, w / 2), box, style = pen)
                    }
                    Label(m.text, look.numbers, look.clockWeight, (room / 5f).coerceIn(11f, 56f).sp, look.text, oneLine = true)
                }
            }
        }
    }
}

@Composable
private fun Chart(deck: Deck, order: Int, place: Modifier, which: String, s: PcState) {
    val m = metric(which, s) ?: return Nothing(deck, order, place, "Stat with chart", "No data")
    Tile(deck, order, place) {
        val look = deck.look
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val size = minOf(maxWidth.value / maxOf(3.9f, m.text.length * .85f), maxHeight.value * .3f).coerceIn(14f, 72f)
            Column(Modifier.fillMaxSize()) {
                Title(deck, m.title, live = true)
                Label(m.text, look.numbers, look.clockWeight, size.sp, look.text, oneLine = true)
                if (m.past.size >= 2) Past(deck, m.past, m.max, Modifier.fillMaxWidth().weight(1f).padding(top = 4.dp), ring = true)
            }
        }
    }
}
