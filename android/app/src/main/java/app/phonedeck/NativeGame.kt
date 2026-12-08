package app.phonedeck

import android.graphics.BitmapFactory
import android.os.SystemClock
import android.util.Base64
import android.view.HapticFeedbackConstants
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject

/*
 * The game page drawn natively (panel/src/gamepage.tsx is the web one). The panel decides when it shows, keeps the
 * session's samples, and still does the library sheet and any part not ported here (panel/src/nativehome.ts).
 */
@Composable
internal fun GamePageNative(deck: Deck, cache: HomeCache, view: HomeView, s: PcState, say: (String, Boolean) -> Unit, ask: (String) -> Unit) {
    val client = cache.client
    val game = s.game
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { now = System.currentTimeMillis(); delay(15_000) } }
    // the last game played, shown while nothing runs
    LaunchedEffect(game?.id) {
        while (game == null) {
            withContext(Dispatchers.IO) { client.get("api/steam") }?.optJSONArray("games")?.let { list ->
                cache.last = (0 until list.length()).mapNotNull { list.optJSONObject(it) }
                    .firstOrNull { it.optBoolean("installed") && it.optLong("lastPlayed") > 0 }
                    ?.let { LastGame(it.optInt("id"), it.optString("name"), it.optLong("lastPlayed"), it.optInt("playtime")) }
            }
            delay(60_000)
        }
    }
    LaunchedEffect(game?.id) {
        while (true) {
            cache.web = withContext(Dispatchers.IO) { client.get("api/steam/web") }?.takeIf { it.has("friends") }
            delay(60_000)
        }
    }
    val shownId = game?.id ?: cache.last?.id
    val hero = art(cache, shownId, "hero")
    val logo = art(cache, shownId, "logo")
    val tint = cache.tints["$shownId:hero"] ?: Color(deck.look.accent) // worked out once, when the art arrived

    // the music strip takes room only while something plays
    var track by remember { mutableStateOf<JSONObject?>(null) }
    val music = "music" in (if (game != null) s.playing else s.idle) && s.raw?.optJSONObject("controls")?.optBoolean("nowPlaying") == true
    var asked by remember { mutableIntStateOf(0) }
    LaunchedEffect(music, asked) {
        if (asked > 0) delay(400)
        while (music) {
            track = withContext(Dispatchers.IO) { client.get("api/media/now") }?.optJSONObject("track")
            delay(4_000)
        }
    }

    Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Column(Modifier.weight(1.45f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Tile(deck, 0, Modifier.weight(1f).fillMaxWidth(), padding = 0) {
                Hero(deck, cache, view, s, if (s.art) hero else null, logo, tint, now, say, ask)
            }
            if (s.perf) Perf(deck, s, view.samples)
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxHeight()) {
            val parts = (if (game != null) s.playing else s.idle).filter {
                when (it) {
                    "keys" -> game != null && s.gameKeys
                    "sound" -> s.audio
                    "friends" -> cache.web?.let { w -> (w.optJSONArray("friends")?.length() ?: 0) > 0 || (w.optString("problem").isNotEmpty() && !w.has("achievements")) } == true
                    "achievements" -> game != null && (cache.web?.optJSONObject("achievements")?.optInt("total") ?: 0) > 0
                    "history" -> true
                    "library" -> s.steam
                    "music" -> music && track != null
                    "session" -> view.samples.temp.size > 2
                    else -> it.startsWith("w:")
                }
            }
            // each part has the least height it can be read at: they share the column while they fit, and it scrolls when not
            fun least(part: String) = when (part) { "music" -> 60.dp; "keys" -> if ((game?.buttons?.size ?: 0) > 3) 140.dp else 96.dp; "library" -> 170.dp; "history", "session" -> 140.dp; "friends" -> 108.dp; "sound" -> 90.dp; else -> 110.dp }
            val fits = parts.fold(0.dp) { sum, part -> sum + least(part) } + 12.dp * maxOf(0, parts.size - 1) <= maxHeight
            Column(if (fits) Modifier.fillMaxSize() else Modifier.fillMaxSize().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            parts.forEachIndexed { i, part ->
                key(part) {
                    val place = (if (!fits || part == "music") Modifier.height(least(part)) else Modifier.weight(1f)).fillMaxWidth()
                    // the library and any chosen widget are the same tiles the other pages use
                    fun id() = if (part == "library") "steam" else part.removePrefix("w:")
                    when (part) {
                        "keys" -> QuickKeys(deck, i + 1, place, s, client, say)
                        "sound" -> deck.toned("sound").let { d -> Tile(d, i + 1, place) { Sound(d, cache, say) } }
                        "history" -> Tile(deck, i + 1, place) { History(deck, cache, if (deck.signal) Color(deck.look.accent) else tint) }
                        "friends" -> Tile(deck, i + 1, place) { Friends(deck, cache.web) }
                        "achievements" -> Tile(deck, i + 1, place) { Achievements(deck, cache.web) }
                        "music" -> Tile(deck, i + 1, place, padding = 8) { Music(deck, client, track, say) { asked++ } }
                        "session" -> Tile(deck, i + 1, place) { Session(deck, view.samples, if (deck.signal) Color(deck.look.accent) else tint) }
                        else -> Widget(deck, i + 1, place, Slot(Placed(id(), null, null, null), 0, 0, 3, 2), s, cache, s.clock24 ?: true, say)
                    }
                }
            }
            }
        }
    }
}

private fun minutes(min: Long) = if (min < 60) "${maxOf(0, min)} min" else "${min / 60} h ${min % 60} min"
private fun hours(min: Int) = (if (min >= 600) "%,d".format(min / 60) else "%.1f".format(min / 60.0)) + " h played"

/** A picture from Steam's cache on the PC, kept once read. */
@Composable
internal fun art(cache: HomeCache, id: Int?, kind: String): ImageBitmap? {
    val key = "$id:$kind"
    LaunchedEffect(key) {
        if (id == null || cache.art.containsKey(key)) return@LaunchedEffect
        val picture = withContext(Dispatchers.IO) {
            runCatching {
                val data = cache.client.get("api/steam/art?id=$id&kind=$kind")!!.getString("art")
                val bytes = Base64.decode(data.substringAfter("base64,"), Base64.DEFAULT)
                val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
                var shrink = 1
                while (kind == "hero" && size.outHeight / (shrink * 2) >= 600) shrink *= 2
                val bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = shrink })
                bitmap.prepareToDraw()
                if (kind == "hero") tintOf(bitmap.asImageBitmap())?.let { cache.tints[key] = it }
                bitmap.asImageBitmap()
            }.getOrNull()
        }
        if (picture != null) cache.art[key] = picture
    }
    return cache.art[key]
}

/** The game's own colour: the most colourful part of its art, made bright enough for a dark tile (as the panel does). */
private fun tintOf(art: ImageBitmap?): Color? {
    val small = android.graphics.Bitmap.createScaledBitmap(art?.asAndroidBitmap() ?: return null, 24, 12, true)
    var r = 0f
    var g = 0f
    var b = 0f
    var n = 0f
    for (y in 0 until 12) for (x in 0 until 24) {
        val c = small.getPixel(x, y)
        val cr = android.graphics.Color.red(c)
        val cg = android.graphics.Color.green(c)
        val cb = android.graphics.Color.blue(c)
        val max = maxOf(cr, cg, cb)
        val min = minOf(cr, cg, cb)
        if (max - min < 24 || max < 40) continue
        val w = ((max - min).toFloat() / max).let { it * it }
        r += cr * w; g += cg * w; b += cb * w; n += w
    }
    if (n == 0f) return null
    val k = 210f / maxOf(r / n, g / n, b / n, 1f)
    fun channel(v: Float) = (v / n * k).toInt().coerceIn(0, 255)
    return Color(channel(r), channel(g), channel(b))
}

@Composable
private fun Hero(deck: Deck, cache: HomeCache, view: HomeView, s: PcState, hero: ImageBitmap?, logo: ImageBitmap?, tint: Color, now: Long, say: (String, Boolean) -> Unit, ask: (String) -> Unit) {
    val look = deck.look
    val client = cache.client
    val game = s.game
    val last = cache.last
    var askedAt by remember(game?.id) { mutableLongStateOf(0L) }
    var canForce by remember(game?.id) { mutableStateOf(false) }
    LaunchedEffect(askedAt) { canForce = false; if (askedAt > 0) { delay(8_000); canForce = true } }
    val played = if (game != null) maxOf(0L, (now - game.since) / 60_000) else 0L
    val breakDue = game != null && view.breakEvery > 0 && played >= view.breakEvery
    val buzz = LocalView.current
    LaunchedEffect(breakDue) { if (breakDue && view.haptics) buzz.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS) }

    suspend fun quit(mode: String, hold: suspend () -> Boolean) {
        val r = twoStep(client, "api/steam/quit", JSONObject().put("mode", mode), hold) ?: return
        val ok = r.status == 200
        say(if (!ok) "Couldn't quit: ${r.why()}" else if (mode == "force") "Force quit" else "Asked ${game?.name ?: "the game"} to close", !ok)
        if (ok && mode == "close") askedAt = SystemClock.elapsedRealtime()
    }

    Box(Modifier.fillMaxSize().clip(RoundedCornerShape(look.corner))) {
        if (hero != null) {
            Image(hero, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to Color(0xC0000000), 0.7f to Color(0x20000000))))
        }
        if (game != null && s.steam) Row(Modifier.align(Alignment.TopEnd).padding(10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Key(Modifier.size(64.dp, 44.dp), Color(0xCC6E2B20), true, deck, "quit", { quit("close", it) }) { Icon("quit", 0xFFFFFFFF, "Hold to quit", 22) }
            if (canForce) Key(Modifier.size(150.dp, 44.dp), Color(0xCC8E2418), true, deck, "force", { quit("force", it) }) { Label("Force quit: may lose progress", look.font, 700, 10.sp, 0xFFFFFFFF) }
        }
        Column(Modifier.align(Alignment.BottomStart).padding(22.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val name = game?.name ?: last?.name
            if (logo != null && name != null) Image(logo, name, Modifier.height(74.dp).widthIn(max = 240.dp), contentScale = ContentScale.Fit, alignment = Alignment.CenterStart)
            else Label(name ?: "Not playing", look.font, 700, 26.sp, 0xFFFFFFFF)
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                if (game != null) {
                    Label(if (now - game.since < 60_000) "Just started" else "Playing for ${minutes(played)}", look.font, 700, 14.sp, 0xFFFFFFFF)
                    if (game.playtime > 0) Label(hours(game.playtime), look.font, 400, 14.sp, 0xFFFFFFFF)
                    cache.web?.optJSONObject("achievements")?.takeIf { it.optInt("total") > 0 }?.let { Label("Achievements ${it.optInt("done")} / ${it.optInt("total")}", look.font, 400, 14.sp, 0xFFFFFFFF) }
                } else if (last != null) {
                    Label("Last played " + SimpleDateFormat("MMM d", Locale.getDefault()).format(Date(last.played * 1000)), look.font, 400, 14.sp, 0xFFFFFFFF)
                    if (last.playtime > 0) Label(hours(last.playtime), look.font, 400, 14.sp, 0xFFFFFFFF)
                } else Label("Start a game here or on the PC, and this page follows it.", look.font, 400, 14.sp, 0xFFFFFFFF)
            }
            if (breakDue) Label("You've been playing for ${minutes(played)}. A short break helps.", look.font, 400, 13.sp, 0xFFFFE0A3)
            if (s.highlights && game != null) highlights(view.samples)?.let { Label("This session: $it", look.font, 400, 12.sp, 0xFFDDDDDD) }
            if (game == null) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (last != null) Key(Modifier.size(84.dp, 46.dp), tint, false, deck, "play", {
                    val ok = withContext(Dispatchers.IO) { client.post("api/steam/launch", JSONObject().put("id", last.id)) }.status == 200
                    say(if (ok) "Starting ${last.name}…" else "Couldn't start ${last.name}", !ok)
                }) { Icon("play", 0xFF111111, "Play", 22) }
                Key(Modifier.size(84.dp, 46.dp), Color(0xCC2E2B31), false, deck, "all", { cache.sheet = "library" }) { Icon("games", 0xFFFFFFFF, "All games", 22) }
            }
        }
    }
}

private fun highlights(x: Samples): String? {
    if (x.cpu.size < 3) return null
    fun average(v: List<Float>) = v.average().toInt()
    return listOfNotNull(
        x.temp.maxOrNull()?.let { "Peak temp ${it.toInt()}°C" },
        x.gpu.takeIf { it.isNotEmpty() }?.let { "Average GPU ${average(it)}%" },
        "Average CPU ${average(x.cpu)}%",
        x.fps.takeIf { it.isNotEmpty() }?.let { "Average ${average(it)} FPS" },
    ).joinToString(" · ")
}

private class Cell(val label: String, val value: String, val warn: Boolean, val line: List<Float>, val max: Float = 100f, val note: String? = null)

/** Four numbers at most: FPS when it is on, otherwise memory takes the fourth place. */
@Composable
private fun Perf(deck: Deck, s: PcState, x: Samples) {
    val look = deck.look
    val g = s.gpu
    val cells = mutableListOf<Cell>()
    val f = s.game?.fps
    if (f != null && f.status != "off") cells += Cell(
        if (f.status == "live" && f.low != null) "FPS · 1% low ${f.low}" else "FPS", if (f.status == "live") f.fps?.toString() ?: "–" else "–",
        f.status == "live" && (f.fps ?: 99) < 30, x.fps, maxOf(60f, x.fps.maxOrNull() ?: 60f),
        when (f.status) { "blocked" -> "Turned off"; "missing" -> "Needs setup"; "no-permission" -> "Not allowed yet"; "waiting" -> "Waiting…"; else -> null },
    )
    cells += Cell("CPU", "${s.cpu}%", s.cpu > 90, x.cpu)
    if (g != null) cells += Cell("GPU", "${g.load}%", g.load > 97, x.gpu)
    if (g?.tempC != null) cells += Cell("Temp", "${g.tempC}°C", g.tempC >= 85, x.temp)
    if (cells.none { it.label.startsWith("FPS") }) cells += Cell("RAM", "${s.memory}%", s.memory > 90, emptyList())
    Row(Modifier.fillMaxWidth().height(78.dp), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
        cells.take(4).forEachIndexed { i, c ->
            Tile(deck, i + 1, Modifier.weight(1f).fillMaxHeight(), padding = 10) {
                Label(c.label, look.font, 700, 12.sp, look.accent)
                Label(c.value, look.numbers, look.clockWeight, 22.sp, if (c.warn) 0xFFFF9C8F else look.text)
                c.note?.let { Label(it, look.font, 400, 10.sp, look.muted) }
                if (c.line.size >= 2) Canvas(Modifier.fillMaxWidth().weight(1f)) {
                    val path = Path()
                    c.line.forEachIndexed { n, v ->
                        val px = size.width * n / (c.line.size - 1)
                        val py = size.height * (1 - minOf(1f, v / c.max))
                        if (n == 0) path.moveTo(px, py) else path.lineTo(px, py)
                    }
                    drawPath(path, Color(look.accent), style = Stroke(1.5.dp.toPx()))
                }
            }
        }
    }
}

/** The owner's buttons for this game: each presses one key shortcut on the PC. */
@Composable
private fun QuickKeys(deck: Deck, order: Int, place: Modifier, s: PcState, client: PcClient, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val game = s.game ?: return
    Tile(deck, order, place, padding = 8) {
        if (!game.input) {
            Label("Buttons are off for this game", look.font, 700, 14.sp, look.text)
            Label("In Settings: Layout, Game page", look.font, 400, 12.sp, look.muted)
        } else Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            game.buttons.chunked(3).forEach { line ->
                Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    line.forEach { (id, label) ->
                        Key(Modifier.weight(1f).fillMaxHeight(), Color(look.raised), false, deck, id, {
                            val r = withContext(Dispatchers.IO) { client.post("api/game/key", JSONObject().put("action", id)) }
                            say(if (r.status == 200) "$label sent" else "$label: ${r.why()}", r.status != 200)
                        }) {
                            // the built-in buttons are pictures, named for a screen reader; the owner's own keep their words
                            val picture = KEY_ICONS[id]
                            if (picture != null) Icon(picture, look.text, label, 28) else Label(label, look.font, look.labelWeight, 12.sp, look.text)
                        }
                    }
                    repeat(3 - line.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

private val KEY_ICONS = mapOf("screenshot" to "shot", "clip" to "replay", "record" to "record", "overlay" to "overlay", "discordMute" to "mic", "discordDeafen" to "headphones")

/** What is playing on the PC in one line, with previous, play or pause, and next. */
@Composable
private fun Music(deck: Deck, client: PcClient, t: JSONObject?, say: (String, Boolean) -> Unit, again: () -> Unit) {
    if (t == null) return
    val look = deck.look
    val playing = t.optString("status") == "playing"
    Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(start = 8.dp)) {
            Label(t.optString("title").ifEmpty { t.optString("playerName") }, look.font, 700, 13.sp, look.text, oneLine = true)
            t.optString("artist").takeIf { it.isNotEmpty() && it != "null" }?.let { Label(it, look.font, 400, 12.sp, look.muted, oneLine = true) }
        }
        listOf(Triple("prev", "canPrev", "prev"), Triple("toggle", "canToggle", if (playing) "pause" else "play"), Triple("next", "canNext", "skip")).forEach { (action, can, icon) ->
            val able = t.optBoolean(can)
            Key(Modifier.width(48.dp).fillMaxHeight(), Color(look.raised), false, deck, "music-$action", {
                if (able) {
                    if (withContext(Dispatchers.IO) { client.post("api/media/control", JSONObject().put("action", action)) }.status != 200) say("The player did not respond", true)
                    again()
                }
            }) { Icon(icon, if (able) look.text else look.muted, if (action == "toggle") (if (playing) "Pause" else "Play") else if (action == "prev") "Previous" else "Next", 18) }
        }
    }
}

/** How hot the GPU has run since the game started, with the session's highs and averages. */
@Composable
private fun ColumnScope.Session(deck: Deck, x: Samples, tint: Color) {
    val look = deck.look
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Title(deck, "This session")
        Label("GPU temperature", look.font, 400, 12.sp, look.muted)
    }
    Canvas(Modifier.fillMaxWidth().weight(1f).padding(vertical = 6.dp)) {
        val path = Path()
        x.temp.forEachIndexed { n, v ->
            val px = size.width * n / (x.temp.size - 1)
            val py = size.height * (1 - minOf(1f, v / 100f))
            if (n == 0) path.moveTo(px, py) else path.lineTo(px, py)
        }
        drawPath(path, tint, style = Stroke(2.dp.toPx()))
    }
    highlights(x)?.let { Label(it, look.font, 400, 12.sp, look.data) }
}

@Composable
private fun ColumnScope.History(deck: Deck, cache: HomeCache, tint: Color) {
    val look = deck.look
    LaunchedEffect(Unit) {
        while (true) {
            withContext(Dispatchers.IO) { cache.client.get("api/games/history") }?.takeIf { it.has("days") }?.let { cache.history = it }
            delay(60_000)
        }
    }
    val h = cache.history ?: return Title(deck, "Play history")
    val days = h.optJSONArray("days")
    val values = (0 until (days?.length() ?: 0)).map { days!!.optJSONObject(it)?.optInt("minutes") ?: 0 }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Title(deck, "Play history")
        Label("${minutes(values.takeLast(7).sum().toLong())} this week", look.font, 700, 12.sp, look.accent)
    }
    Canvas(Modifier.fillMaxWidth().weight(1f).padding(vertical = 6.dp)) {
        if (values.isEmpty()) return@Canvas
        val max = maxOf(60, values.max())
        val gap = 3.dp.toPx()
        val w = (size.width - gap * (values.size - 1)) / values.size
        values.forEachIndexed { i, v ->
            val tall = maxOf(size.height * 0.04f, size.height * v / max)
            drawRoundRect(if (i >= 7) tint else Color(0x30FFFFFF), Offset(i * (w + gap), size.height - tall), Size(w, tall), CornerRadius(2.dp.toPx()))
        }
    }
    val week = h.optJSONArray("week")
    val top = (0 until minOf(3, week?.length() ?: 0)).mapNotNull { week?.optJSONObject(it) }
    Label(if (top.isEmpty()) "Sessions show here from now on." else top.joinToString(" · ") { "${it.optString("name")} ${minutes(it.optLong("minutes"))}" }, look.font, 400, 12.sp, look.data, oneLine = true) // the games that do not fit end in …
}

@Composable
private fun Friends(deck: Deck, web: JSONObject?) {
    val look = deck.look
    val list = web?.optJSONArray("friends")
    Title(deck, "Friends online ${list?.length() ?: 0}")
    if ((list?.length() ?: 0) == 0) Label("Steam didn't answer. Check the key in Settings.", look.font, 400, 12.sp, look.muted)
    else (0 until minOf(6, list!!.length())).mapNotNull { list.optJSONObject(it) }.forEach {
        Row(Modifier.fillMaxWidth().padding(top = 3.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Label(it.optString("name"), look.font, 700, 13.sp, look.text)
            Label(it.optString("game").ifEmpty { it.optString("status") }, look.font, 400, 12.sp, look.muted)
        }
    }
}

@Composable
private fun Achievements(deck: Deck, web: JSONObject?) {
    val look = deck.look
    val a = web?.optJSONObject("achievements") ?: return
    Title(deck, "Achievements ${a.optInt("done")} / ${a.optInt("total")}")
    val recent = a.optJSONArray("recent")
    (0 until minOf(4, recent?.length() ?: 0)).forEach { Label(recent!!.optJSONObject(it)?.optString("name") ?: "", look.font, 400, 13.sp, look.data, Modifier.padding(top = 3.dp)) }
}
