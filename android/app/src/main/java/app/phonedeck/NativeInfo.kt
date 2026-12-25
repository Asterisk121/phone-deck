package app.phonedeck

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** The information widgets (panel/src/pack.tsx, extras.tsx, widgets.tsx), drawn from the PC's state. Read-only. */

private fun JSONArray?.objects() = (0 until (this?.length() ?: 0)).mapNotNull { this?.optJSONObject(it) }

private fun pattern(p: String, at: LocalDateTime) = at.format(DateTimeFormatter.ofPattern(p, Locale.getDefault()))

/** "HH:mm" as the PC sends it, in the owner's clock */
private fun clock(hm: String, clock24: Boolean): String {
    val h = hm.take(2).toIntOrNull() ?: return hm
    return if (clock24) hm else "${(h + 11) % 12 + 1}:${hm.drop(3).take(2)} ${if (h < 12) "AM" else "PM"}"
}

private fun minutes(hm: String) = (hm.take(2).toIntOrNull() ?: 0) * 60 + (hm.drop(3).take(2).toIntOrNull() ?: 0)

private fun local(iso: String): LocalDateTime? = runCatching { LocalDateTime.ofInstant(Instant.parse(iso), ZoneId.systemDefault()) }.getOrNull()
    ?: runCatching { LocalDateTime.ofInstant(OffsetDateTime.parse(iso).toInstant(), ZoneId.systemDefault()) }.getOrNull()
    ?: runCatching { LocalDateTime.parse(iso) }.getOrNull()
    ?: runCatching { LocalDate.parse(iso.take(10)).atStartOfDay() }.getOrNull()

private fun money(v: Double) = if (v >= 1000) "%,.0f".format(v) else if (v >= 1) "%.2f".format(v) else "%.4f".format(v)

@Composable
private fun rememberNow(): LocalDateTime {
    var now by remember { mutableStateOf(LocalDateTime.now()) }
    LaunchedEffect(Unit) { while (true) { now = LocalDateTime.now(); delay(10_000) } }
    return now
}

/** Draws the information widget `item`; false when it is not one of them. */
@Composable
internal fun InfoWidget(deck: Deck, order: Int, place: Modifier, item: Placed, s: PcState, clock24: Boolean, zones: List<String>, dismiss: ((String) -> Unit)? = null): Boolean {
    val j = s.raw ?: JSONObject()
    when (item.widget) {
        "weather" -> Weather(deck, order, place, j.optJSONObject("weather"))
        "forecast" -> Forecast(deck, order, place, j.optJSONObject("weather")?.optJSONArray("days").objects())
        "air" -> j.optJSONObject("air").let { a ->
            if (a == null) Nothing(deck, order, place, "Air quality", "Turn it on under Online widgets", art = "air")
            else Stat(deck, order, place, "Air quality", "${a.optInt("aqi")}", a.optString("level") + if (a.isNull("pm25")) "" else " · PM2.5 ${a.optDouble("pm25").toInt()}", art = "air")
        }
        "sun" -> Sun(deck, order, place, j, clock24)
        "moon" -> Moon(deck, order, place)
        "prayer" -> Prayer(deck, order, place, j.optJSONObject("prayer"), clock24)
        "events" -> Rows(deck, order, place, "Next up", item.limit, "Nothing coming up", j.optJSONObject("calendar")?.optJSONArray("events").objects().map { e ->
            val at = local(e.optString("start"))
            Line(e.optString("title"), at?.let { pattern(if (e.optBoolean("allDay")) "EEE d" else if (clock24) "EEE HH:mm" else "EEE h:mm a", it) } ?: "")
        }, short = "Next", art = "bell")
        "world" -> {
            val here = rememberNow().toLocalDate()
            Rows(deck, order, place, "World clock", item.limit, "Add cities in the phone's settings", zones.mapNotNull { z ->
                val there = runCatching { LocalDateTime.now(ZoneId.of(z.substringBefore('@'))) }.getOrNull() ?: return@mapNotNull null
                val time = pattern(if (clock24) "HH:mm" else "h:mm a", there)
                Line(if ('@' in z) z.substringAfter('@') else z.substringAfterLast('/').replace('_', ' '), if (there.toLocalDate() == here) time else "${pattern("EEE", there)} $time")
            }, short = "World", art = "globe")
        }
        "news" -> Rows(deck, order, place, "Hacker News", item.limit, "No stories yet", j.optJSONObject("news")?.optJSONArray("items").objects().map { Line(it.optString("title"), "${it.optInt("points")}") }, short = "News", art = "type")
        "currency" -> j.optJSONObject("currency").let { c ->
            Rows(deck, order, place, "Currency" + (c?.let { " · 1 ${it.optString("base")}" } ?: ""), item.limit, "No rates yet", c?.optJSONArray("rates").objects().map { Line(it.optString("symbol"), money(it.optDouble("rate"))) }, short = "Rates", art = "coins")
        }
        "crypto" -> j.optJSONObject("crypto").let { c ->
            Rows(deck, order, place, "Crypto" + (c?.let { " · ${it.optString("vs").uppercase()}" } ?: ""), item.limit, "No prices yet", c?.optJSONArray("coins").objects().map {
                val change = if (it.isNull("change24h")) "" else "  %+.1f%%".format(it.optDouble("change24h"))
                Line(it.optString("id").replaceFirstChar { ch -> ch.uppercase() }, money(it.optDouble("price")) + change, bad = it.optDouble("change24h", 0.0) < 0)
            }, short = "Crypto", art = "candles")
        }
        "messages" -> Rows(deck, order, place, "Messages", item.limit, "No messages", j.optJSONArray("notifications").objects().map {
            Line(it.optString("title").ifEmpty { it.optString("body") }, pattern(if (clock24) "HH:mm" else "h:mm a", LocalDateTime.ofInstant(Instant.ofEpochMilli(it.optLong("at")), ZoneId.systemDefault())), bad = it.optString("level") == "crit", id = it.optString("id"))
        }, short = "Inbox", art = "mail", press = dismiss?.let { d -> { l: Line -> d(l.id) } })
        "pushed" -> j.optJSONObject("values").let { v ->
            Rows(deck, order, place, "Pushed values", item.limit, "Nothing pushed yet", v?.keys()?.asSequence()?.map { Line(it, v.optString(it)) }?.toList().orEmpty(), short = "Pushed", art = "inbox")
        }
        "progress" -> {
            val now = rememberNow()
            val day = (now.hour * 60 + now.minute) / 1440f
            val all = listOf(
                "Day" to day,
                "Week" to (now.dayOfWeek.value - 1 + day) / 7f,
                "Month" to (now.dayOfMonth - 1 + day) / now.toLocalDate().lengthOfMonth(),
                "Year" to (now.dayOfYear - 1 + day) / now.toLocalDate().lengthOfYear(),
            )
            Rows(deck, order, place, "Time progress", item.limit, "", all.map { Line(it.first, "${(it.second * 100).toInt()}%", (it.second * 100).toInt()) }, short = "Time", art = "ring")
        }
        "month" -> Month(deck, order, place, item.more?.optString("start"), j.optJSONObject("calendar")?.optJSONArray("events").objects())
        "countdown" -> Countdown(deck, order, place, item.more?.optString("date").orEmpty(), item.more?.optString("name").orEmpty())
        else -> return false
    }
    return true
}

/** which picture suits the weather the PC reported */
private fun scene(text: String): String {
    val k = text.lowercase()
    return when {
        "thunder" in k -> "storm"
        "snow" in k -> "snow"
        "shower" in k || "rain" in k || "drizzle" in k -> "rain"
        "fog" in k -> "fog"
        "clear" in k -> "sunny"
        else -> "cloud"
    }
}

@Composable
private fun Weather(deck: Deck, order: Int, place: Modifier, w: JSONObject?) {
    if (w == null) return Nothing(deck, order, place, "Weather", "Add a location under Online widgets", art = "cloud")
    val imperial = w.optString("units") == "imperial"
    val deg = if (imperial) "°F" else "°C"
    val range = if (w.isNull("high") || w.isNull("low")) "" else " · ${w.optInt("low")}–${w.optInt("high")}$deg"
    val look = deck.look
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val tall = maxHeight >= 80.dp
            val wide = maxWidth >= 140.dp
            val size = minOf(maxWidth.value / 4.2f, maxHeight.value * .3f).coerceIn(14f, 80f)
            val more = maxHeight >= 220.dp
            Column(Modifier.fillMaxSize()) {
                Title(deck, if (!wide) "Weather" else "Weather" + w.optString("name").let { if (it.isEmpty()) "" else " · $it" })
                Label("${w.optInt("temp")}$deg", look.numbers, look.clockWeight, size.sp, look.text, oneLine = true)
                if (tall) Label(w.optString("text") + if (wide) range else "", look.font, 400, 13.sp, look.data, oneLine = true)
                if (tall) Spacer(Modifier.weight(1f).fillMaxWidth().padding(vertical = 4.dp).ambient(scene(w.optString("text")), deck))
                if (more) listOf(
                    "Feels like" to "${w.optInt("feels")}$deg", "Humidity" to "${w.optInt("humidity")}%",
                    "Wind" to "${w.optInt("wind")} ${if (imperial) "mph" else "km/h"}",
                ).forEach { (name, value) ->
                    Row(Modifier.fillMaxWidth().padding(top = 4.dp)) {
                        Label(name, look.font, look.labelWeight, 13.sp, look.text, Modifier.weight(1f), oneLine = true)
                        Label(value, look.numbers, 400, 13.sp, look.text, oneLine = true)
                    }
                }
            }
        }
    }
}

@Composable
private fun Forecast(deck: Deck, order: Int, place: Modifier, days: List<JSONObject>) {
    if (days.isEmpty()) return Nothing(deck, order, place, "Forecast", "Add a location under Online widgets", art = "week")
    val look = deck.look
    val tick by rememberTick(deck)
    val today = LocalDate.now().toString()
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val count = (maxWidth.value / 46f).toInt().coerceIn(1, days.size)
            val short = maxHeight < 56.dp
            val full = maxHeight >= 100.dp
            // one cell: only today, beside its name; a flat strip: the days say what it is
            if (short && count == 1) Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.SpaceBetween) {
                Title(deck, "Forecast")
                Snug("${days[0].optInt("high")}°", look.numbers, look.clockWeight, 16f, look.text)
            } else Column(Modifier.fillMaxSize()) {
                if (!short) Title(deck, "Forecast")
                Row(Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    days.take(count).forEachIndexed { i, d ->
                        Column(Modifier.weight(1f).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally) {
                            val name = if (d.optString("date") == today) "Now" else local(d.optString("date"))?.let { pattern("EEE", it) } ?: ""
                            Label(name, look.font, 700, 11.sp, look.data, oneLine = true)
                            // one day after another comes alive
                            if (full) Box(Modifier.weight(1f).fillMaxWidth().padding(vertical = 4.dp), Alignment.Center) { Spacer(Modifier.fillMaxWidth().aspectRatio(1f).ambient(scene(d.optString("text")), if (tick / 20 % count == i) deck else deck.still())) }
                            Label("${d.optInt("high")}°", look.numbers, 400, 14.sp, look.text, oneLine = true)
                            if (full) Label("${d.optInt("low")}°", look.numbers, 400, 12.sp, look.muted, oneLine = true)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Sun(deck: Deck, order: Int, place: Modifier, j: JSONObject, clock24: Boolean) {
    val now = rememberNow()
    val today = now.toLocalDate().toString()
    val day = j.optJSONObject("weather")?.optJSONArray("days").objects().firstOrNull { it.optString("date") == today }
    val prayer = j.optJSONObject("prayer")?.takeIf { it.optString("date") == today }?.optJSONObject("times")
    val rise = day?.takeIf { !it.isNull("sunrise") }?.optString("sunrise")?.takeLast(5) ?: prayer?.optString("sunrise")
    val set = day?.takeIf { !it.isNull("sunset") }?.optString("sunset")?.takeLast(5) ?: prayer?.optString("maghrib")
    if (rise == null || set == null) return Nothing(deck, order, place, "Sun", "Add a weather location or prayer times", art = "sunny")
    val at = now.hour * 60 + now.minute
    val long = minutes(set) - minutes(rise)
    val t = ((at - minutes(rise)) / maxOf(1, long).toFloat()).coerceIn(0f, 1f)
    val up = at >= minutes(rise) && at < minutes(set)
    val look = deck.look
    val tick by rememberTick(deck)
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val times = maxHeight >= 90.dp && maxWidth >= 100.dp
            val sub = maxHeight >= 120.dp && maxWidth >= 150.dp
            Column(Modifier.fillMaxSize()) {
                Title(deck, "Sun")
                // the sun's way over the day, in dots; by day the sun sends out a ring, by night a glint walks the way
                Canvas(Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp)) {
                    val r = minOf(size.width / 2 - 8.dp.toPx(), size.height - 8.dp.toPx()).coerceAtLeast(4f)
                    val foot = Offset(size.width / 2, size.height - 4.dp.toPx())
                    fun on(f: Float) = Offset(foot.x - r * kotlin.math.cos(Math.PI * f).toFloat(), foot.y - r * kotlin.math.sin(Math.PI * f).toFloat())
                    for (i in 0..24) drawCircle(Color(look.accent).copy(alpha = if (up && i / 24f <= t || !up && tick / 2 % 36 == i) .8f else .2f), 2.dp.toPx(), on(i / 24f))
                    if (up) {
                        val sun = on(t)
                        drawCircle(Color(look.accent), 5.dp.toPx(), sun)
                        drawCircle(Color(look.accent).copy(alpha = 1f - tick % 16 / 16f), (5 + tick % 16 / 2f).dp.toPx(), sun, style = Stroke(1.dp.toPx()))
                    }
                    drawRect(Color(look.accent).copy(alpha = .35f), Offset(foot.x - r, foot.y), Size(r * 2, 1.dp.toPx()))
                }
                if (times) Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    Label("↑ ${clock(rise, clock24)}", look.font, 700, 12.sp, look.text, oneLine = true)
                    Label("↓ ${clock(set, clock24)}", look.font, 700, 12.sp, look.text, oneLine = true)
                }
                if (sub) Label("${long / 60}h ${"%02d".format(long % 60)}m of daylight" + (day?.takeIf { !it.isNull("uv") }?.let { " · UV ${it.optInt("uv")}" } ?: ""), look.font, 400, 12.sp, look.data, oneLine = true)
            }
        }
    }
}

private const val SYNODIC = 29.530588853
private val PHASES = listOf("New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent")

/** Just past full, the last full moon says more than the next one, four weeks off. */
internal fun fullMoon(p: Double, days: Long): String {
    val ago = Math.round((p - .5) * SYNODIC)
    return if (days == 0L || ago == 0L) "full tonight" else if (ago in 1..3) "full $ago d ago" else "full in $days d"
}

@Composable
private fun Moon(deck: Deck, order: Int, place: Modifier) {
    rememberNow()
    val days = (System.currentTimeMillis() - 947182440000L) / 86_400_000.0 // since the new moon of 6 January 2000
    val p = ((days % SYNODIC) + SYNODIC) % SYNODIC / SYNODIC
    val lit = Math.round((1 - kotlin.math.cos(2 * Math.PI * p)) / 2 * 100)
    val name = PHASES[(p * 8 + .5).toInt() % 8]
    val full = Math.round(((1.5 - p) % 1) * SYNODIC)
    val look = deck.look
    val tick by rememberTick(deck)
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val words = maxHeight >= 100.dp
            Column(Modifier.fillMaxSize()) {
                Title(deck, "Moon")
                Canvas(Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp)) {
                    val r = minOf(size.width, size.height) / 2
                    val c = Offset(size.width / 2, size.height / 2)
                    // the moon in blocks: each is lit if the shadow's edge has passed it; stars blink around it
                    val step = r / 7
                    for (row in -7..6) for (col in -7..6) {
                        val x = (col + .5f) / 7f
                        val y = (row + .5f) / 7f
                        if (x * x + y * y > 1f) continue
                        val edge = kotlin.math.cos(2 * Math.PI * p).toFloat() * kotlin.math.sqrt(1f - y * y)
                        val on = if (p < .5) x > edge else x < -edge
                        drawRect(Color(look.accent).copy(alpha = if (on) .9f else .16f), Offset(c.x + col * step, c.y + row * step), Size(step * .8f, step * .8f))
                    }
                    val spare = size.width / 2 - r
                    if (spare > 16.dp.toPx()) for (i in 0 until 10) {
                        val x = (i * 37 % 100) / 100f * (spare - 6.dp.toPx())
                        drawRect(Color(look.accent).copy(alpha = if ((tick / 7 + i * 3) % 5 == 0) .9f else .2f), Offset(if (i % 2 == 0) x else size.width - x - 3.dp.toPx(), (i * 61 % 100) / 100f * (size.height - 3.dp.toPx())), Size(3.dp.toPx(), 3.dp.toPx()))
                    }
                }
                if (words) {
                    Label(name, look.font, 700, 13.sp, look.text, Modifier.padding(top = 4.dp), oneLine = true)
                    Label("$lit% lit · " + fullMoon(p, full), look.font, 400, 12.sp, look.data, oneLine = true)
                }
            }
        }
    }
}

private val PRAYERS = listOf("fajr" to "Fajr", "sunrise" to "Sunrise", "dhuhr" to "Dhuhr", "asr" to "Asr", "maghrib" to "Maghrib", "isha" to "Isha")

@Composable
private fun Prayer(deck: Deck, order: Int, place: Modifier, p: JSONObject?, clock24: Boolean) {
    rememberNow()
    val tick by rememberTick(deck)
    val times = p?.optJSONObject("times")
    val zone = runCatching { ZoneId.of(p?.optString("tz")) }.getOrDefault(ZoneId.systemDefault())
    val now = LocalDateTime.now(zone)
    // yesterday's times are not shown until the PC has fetched today's
    if (p == null || times == null || p.optString("date") != now.toLocalDate().toString()) return Nothing(deck, order, place, "Prayer times", "Turn it on under Online widgets", art = "mosque")
    val at = now.hour * 60 + now.minute
    val upcoming = PRAYERS.filter { it.first != "sunrise" }.firstOrNull { minutes(times.optString(it.first)) > at }
    val next = upcoming ?: PRAYERS[0]
    val diff = if (upcoming != null) minutes(times.optString(next.first)) - at else 1440 - at + minutes(times.optString("fajr"))
    val look = deck.look
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val w = maxWidth
            val h = maxHeight
            val list = h >= 200.dp
            val two = !list && w >= 300.dp && h >= 90.dp
            val size = minOf(w.value / if (two) 11f else 6f, h.value * .25f).coerceIn(13f, 56f)
            @Composable
            fun all(modifier: Modifier) = Column(modifier) {
                PRAYERS.forEach { (key, name) ->
                    val coming = key == upcoming?.first
                    Row(Modifier.fillMaxWidth().padding(top = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                        // the coming prayer's square blinks
                        Canvas(Modifier.size(10.dp, 6.dp)) { if (coming) drawRect(Color(look.accent).copy(alpha = if (tick / 8 % 2 == 0) 1f else .2f), size = Size(6.dp.toPx(), 6.dp.toPx())) }
                        Label(name, look.font, 700, 12.sp, if (coming) look.accent else look.text, Modifier.weight(1f), oneLine = true)
                        Label(clock(times.optString(key), clock24), look.numbers, 400, 12.sp, look.data, oneLine = true)
                    }
                }
            }
            Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                Column(Modifier.weight(1f).fillMaxHeight()) {
                    Title(deck, if (w < 120.dp) next.second else "Prayer · next ${next.second}")
                    Snug(clock(times.optString(next.first), clock24), look.numbers, look.clockWeight, size, look.text)
                    if (h >= 80.dp) Label("in ${diff / 60}h ${"%02d".format(diff % 60)}m", look.font, 400, 12.sp, look.data, oneLine = true)
                    if (list) all(Modifier.padding(top = 8.dp))
                    Spacer(Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp).ambient("mosque", deck))
                }
                if (two) all(Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun Month(deck: Deck, order: Int, place: Modifier, start: String?, events: List<JSONObject>) {
    val now = rememberNow()
    val today = now.toLocalDate()
    val offset = if (start == "sun") 7 else if (start == "sat") 6 else 1 // as java.time numbers the days, Monday 1
    val marked = events.mapNotNull { local(it.optString("start"))?.toLocalDate() }.toSet()
    val look = deck.look
    val tick by rememberTick(deck)
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val full = maxHeight >= 200.dp && maxWidth >= 190.dp
            val week = !full && maxWidth >= 230.dp && maxHeight >= 60.dp
            val tall = maxHeight >= 90.dp
            val big = minOf(maxWidth.value / 2.4f, maxHeight.value * .36f).coerceIn(14f, 80f)
            Column(Modifier.fillMaxSize()) {
                Title(deck, pattern(if (full || week) "MMMM yyyy" else "MMM", now))
                if (!full && !week) {
                    Label("${today.dayOfMonth}", look.numbers, look.clockWeight, big.sp, look.text, Modifier.printed("${today.dayOfMonth}", deck), oneLine = true)
                    if (tall) Label(pattern("EEEE", now), look.font, 400, 13.sp, look.data, oneLine = true)
                } else {
                    val lead = (today.withDayOfMonth(1).dayOfWeek.value - offset + 7) % 7
                    val first = if (week) today.minusDays(((today.dayOfWeek.value - offset + 7) % 7).toLong()) else today.withDayOfMonth(1).minusDays(lead.toLong())
                    val rows = if (week) 1 else (lead + today.lengthOfMonth() + 6) / 7
                    Row(Modifier.fillMaxWidth().padding(top = 4.dp)) {
                        for (i in 0..6) Box(Modifier.weight(1f), Alignment.Center) { Label(pattern("EEEEE", first.plusDays(i.toLong()).atStartOfDay()), look.font, 700, 10.sp, look.muted) }
                    }
                    for (r in 0 until rows) Row(Modifier.fillMaxWidth().weight(1f)) {
                        for (i in 0..6) {
                            val d = first.plusDays((r * 7 + i).toLong())
                            Box(Modifier.weight(1f).fillMaxHeight(), Alignment.Center) {
                                // today is a filled block with a frame pulsing around it
                                if (d == today) Canvas(Modifier.fillMaxSize()) {
                                    val side = minOf(size.width, size.height) * .92f
                                    drawRect(Color(look.accent), Offset((size.width - side) / 2, (size.height - side) / 2), Size(side, side), alpha = .85f)
                                    val grow = side + (tick % 10) * 1.dp.toPx()
                                    drawRect(Color(look.accent).copy(alpha = 1f - tick % 10 / 10f), Offset((size.width - grow) / 2, (size.height - grow) / 2), Size(grow, grow), style = Stroke(1.dp.toPx()))
                                }
                                Label("${d.dayOfMonth}", look.numbers, 400, 11.sp, if (d == today) look.onAccent else if (d.month != today.month && !week) look.muted else look.text)
                                if (d in marked && d != today) Canvas(Modifier.fillMaxSize()) { drawRect(Color(look.accent), Offset(size.width / 2 - 2.dp.toPx(), size.height - 3.dp.toPx()), Size(4.dp.toPx(), 2.dp.toPx())) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Countdown(deck: Deck, order: Int, place: Modifier, date: String, name: String) {
    val now = rememberNow()
    val title = name.ifBlank { "Countdown" }
    val target = runCatching { LocalDate.parse(date) }.getOrNull() ?: return Nothing(deck, order, place, title, "Choose a date in Settings, Layout", short = "No date", art = "hourglass", tiny = if (name.isBlank()) "Until" else title)
    val n = ChronoUnit.DAYS.between(now.toLocalDate(), target)
    val value = if (n == 0L) "Today" else "${kotlin.math.abs(n)}"
    Stat(deck, order, place, title, value, if (n == 0L) pattern("d MMM yyyy", target.atStartOfDay()) else "${if (kotlin.math.abs(n) == 1L) "day" else "days"} ${if (n > 0) "to go" else "ago"}", art = "hourglass")
}
