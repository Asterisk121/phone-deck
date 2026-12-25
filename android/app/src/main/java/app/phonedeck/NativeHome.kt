package app.phonedeck

import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.layout.layout
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.graphics.drawscope.DrawScope
import kotlin.math.abs
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.AwaitPointerEventScope
import androidx.compose.ui.graphics.Path
import androidx.compose.foundation.gestures.detectTapGestures
import android.view.HapticFeedbackConstants
import android.content.Intent
import android.content.IntentFilter
import android.graphics.BitmapFactory
import android.os.BatteryManager
import android.os.SystemClock
import android.util.Base64
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/*
 * The owner's Home page drawn natively (plans/native-app.md, phase 2), from the same saved layout the web panel uses.
 * The panel decides when it shows (panel/src/nativehome.ts) and still does the other pages and every sheet.
 */
/** What the panel last said. slide: -1 when the page was swiped to, so the tiles come in from the left. */
data class HomeView(
    val pages: Int = 1, val haptics: Boolean = true, val burn: Boolean = false, val toast: String = "", val bad: Boolean = false, val slide: Int = 0,
    val theme: String = "signal", val page: String = "home", val breakEvery: Int = 0, val samples: Samples = Samples(), val gameDot: Boolean = false, val favs: Set<Int> = emptySet(), val at: Int = 0,
    /** the widgets of the layout page last turned to; none from an older panel, which only ever asks for Home */
    val items: List<Placed>? = null,
    /** how grey the clock of the night screen is; 0 while the screen is not dimmed */
    val night: Float = 0f, val screenDot: Boolean = false,
)
/** The running game's session so far, one value every few seconds, as the panel records it. */
data class Samples(val cpu: List<Float> = emptyList(), val gpu: List<Float> = emptyList(), val temp: List<Float> = emptyList(), val fps: List<Float> = emptyList())
data class LastGame(val id: Int, val name: String, val played: Long, val playtime: Int)

/** What was last read from the PC, kept so the page is complete the moment it returns. */
class HomeCache(val client: PcClient) {
    var state by mutableStateOf<PcState?>(null)
    var shortcuts by mutableStateOf<List<Shortcut>>(emptyList())
    var audio by mutableStateOf<Audio?>(null)
    /** a shutdown or restart counting down, and when it ends: kept here so Cancel survives the page being hidden */
    var pending by mutableStateOf<Pair<String, Long>?>(null)
    var last by mutableStateOf<LastGame?>(null)
    var web by mutableStateOf<org.json.JSONObject?>(null)
    var history by mutableStateOf<org.json.JSONObject?>(null)
    val art = mutableStateMapOf<String, ImageBitmap>()
    val tints = mutableStateMapOf<String, Color>()
    /** shortcut icons, decoded once and not again on every return to Home */
    val icons = HashMap<String, ImageBitmap?>()
    /** the pop-up open over the page: "mixer", "library" or none */
    var sheet by mutableStateOf<String?>(null)
    /** a newer app the PC is offering: its version name, and what "Update" does */
    var update by mutableStateOf<Pair<String, () -> Unit>?>(null)
    /** the world clock's cities, chosen on the phone */
    var zones by mutableStateOf(emptyList<String>())
    /** notes, checklist and counter, as the panel stores them on this phone */
    var kept by mutableStateOf(emptyMap<String, String>())
    var store: (String, String) -> Unit = { _, _ -> }
    fun keep(name: String, value: String) { kept = kept + (name to value); store(name, value) }
    var games by mutableStateOf<List<SteamGame>?>(null)
    val covers = mutableStateMapOf<Int, ImageBitmap>()
}

/** turn: a new number each time this page is turned to (-1 while it is not the one showing), which replays its slide. */
internal class Deck(val look: Look, val theme: String, val slide: Int, val haptics: Boolean, val turn: Int) {
    val signal = theme == "signal"
    /** the same look with nothing moving */
    fun still() = Deck(look, theme, slide, haptics, -1)
    fun tint(signalColour: Long, other: Long = look.surface) = Color(if (signal) signalColour else other)
}

private const val HOLD_MS = 1_500L
private val usual = mapOf("t" to (1 to 1), "s" to (2 to 2), "n" to (2 to 4), "w" to (4 to 2), "l" to (4 to 4), "f" to (8 to 2), "x" to (8 to 4))
private val sizes = mapOf("clock" to "l", "shortcuts" to "w", "sound" to "w", "power" to "w")
private val starter = listOf("clock", "cpu", "memory", "gpu", "network").map { Placed(it, null, null, null) }

internal data class Slot(val item: Placed, val col: Int, val row: Int, val cols: Int, val rows: Int)

/** The panel's grid, 8 wide: a widget with a chosen cell stays in it, the rest take the first free space from the top left. */
internal fun pack(items: List<Placed>): List<Slot> {
    val taken = HashSet<Int>()
    fun span(item: Placed): Pair<Int, Int> {
        val base = usual[item.size ?: sizes[item.widget] ?: "s"] ?: (2 to 2)
        return (item.cols ?: base.first).coerceIn(1, 8) to (item.rows ?: base.second).coerceIn(1, 6)
    }
    fun free(at: Int, cols: Int, rows: Int) = at % 8 + cols <= 8 && (0 until rows).all { r -> (0 until cols).all { c -> at + r * 8 + c !in taken } }
    fun claim(item: Placed, at: Int, cols: Int, rows: Int): Slot {
        for (r in 0 until rows) for (c in 0 until cols) taken += at + r * 8 + c
        return Slot(item, at % 8, at / 8, cols, rows)
    }
    val pinned = items.map { item ->
        val (cols, rows) = span(item)
        val at = if (item.x != null && item.y != null && item.x in 0..7 && item.y >= 0) item.y * 8 + item.x else null
        if (at != null && free(at, cols, rows)) claim(item, at, cols, rows) else null
    }
    return items.mapIndexed { i, item ->
        pinned[i] ?: span(item).let { (cols, rows) -> claim(item, generateSequence(0) { it + 1 }.first { free(it, cols, rows) }, cols, rows) }
    }
}

@Composable
fun NativeHome(theme: String, clock24: Boolean, cache: HomeCache, view: HomeView, ask: (String) -> Unit) {
    val look = remember(theme) { lookOf(theme) }
    val client = cache.client
    var problem by remember { mutableStateOf<String?>(null) }
    var toast by remember { mutableStateOf<Pair<String, Boolean>?>(null) }
    var step by remember { mutableIntStateOf(0) }
    val slide = remember(view.page) { view.slide }
    val turns = remember { intArrayOf(0) }
    val turn = remember(view.page) { ++turns[0] }
    LaunchedEffect(client) {
        while (true) {
            when (val r = withContext(Dispatchers.IO) { client.state() }) {
                is PcReply.Ok -> { cache.state = r.state; problem = null }
                PcReply.Refused -> { problem = "The PC refused this phone's key."; break }
                PcReply.Unreachable -> problem = "Can't reach the PC."
            }
            delay(2_000)
        }
    }
    LaunchedEffect(client, cache.state != null) {
        while (cache.state != null) {
            withContext(Dispatchers.IO) { client.shortcuts() }?.let { cache.shortcuts = it }
            delay(30_000)
        }
    }
    LaunchedEffect(toast) { if (toast != null) { delay(3_000); toast = null } }
    LaunchedEffect(view.burn) { while (view.burn) { delay(120_000); step++ } }

    fun deckFor(page: String) = Deck(look, theme, slide, view.haptics, if (view.page == page) turn else -1)
    val s = cache.state
    val say: (String, Boolean) -> Unit = { text, bad -> toast = text to bad }
    cache.update?.let { (name, install) -> UpdateOffer(deckFor(view.page), name, { cache.update = null }, install) }
    val walk = listOf(0 to 0, 1 to 0, 2 to 1, 1 to 2, 0 to 2, -1 to 1, -2 to 0, -1 to -1, 0 to -2, 1 to -1)[step % 10]
    LaunchedEffect(view.page) { cache.sheet = null }
    DisposableEffect(Unit) { onDispose { cache.sheet = null } }
    // a pop-up keeps the page behind it still: no swiping while one is open
    Box(Modifier.fillMaxSize().background(Color(look.bg)).drawBehind { backdrop(theme) }.then(if (cache.sheet == null) Modifier.pageGestures(ask) else Modifier)) {
        // both pages stay built, so turning to one only moves it; the other is not drawn and cannot be touched
        // one strip above the page: the pills picked on the PC, then what it has to say at the far end
        val pills = s?.let { pillsFor(it, cache, clock24) }.orEmpty()
        val laid = view.page != "game" && view.page != "screen" && !view.page.startsWith("size:")
        // the PC's alerts and pushed messages belong to the first page; losing the PC is said on any of them
        val first = laid && view.at == 0
        val notes = problem?.takeIf { laid }?.let { listOf(Alert(true, it)) } ?: s?.alerts?.takeIf { first }.orEmpty()
        val pushed = s?.raw?.optJSONArray("notifications")?.takeIf { first }
            ?.let { a -> (0 until minOf(2, a.length())).mapNotNull { a.optJSONObject(it) } }.orEmpty()
        val dismissing = rememberCoroutineScope()
        val strip = when { view.page == "screen" -> 0.dp; pills.isNotEmpty() || pushed.isNotEmpty() -> 32.dp; notes.isNotEmpty() -> 24.dp; else -> 0.dp }
        val frame = Modifier.fillMaxSize().offset(walk.first.dp, walk.second.dp).padding(start = 59.dp, end = 17.dp, top = if (strip == 0.dp) 8.dp else strip + 16.dp, bottom = 31.dp)
        if (strip != 0.dp) Row(Modifier.fillMaxWidth().offset(walk.first.dp, walk.second.dp).padding(start = 59.dp, end = 17.dp, top = 8.dp).height(strip), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            pills.forEach { p ->
                Key(Modifier.fillMaxHeight().widthIn(max = 180.dp).width(IntrinsicSize.Max), Color(look.surface), false, deckFor(view.page), "pill-${p.id}", { cache.sheet = "pill:${p.id}" }) {
                    Label(p.text, look.font, look.labelWeight, 12.sp, look.text, Modifier.padding(horizontal = 8.dp), oneLine = true)
                }
            }
            // takes what the pills leave; long texts are cut short, never wrapped to a second strip
            Row(Modifier.weight(1f).fillMaxHeight(), horizontalArrangement = Arrangement.spacedBy(8.dp, if (pills.isEmpty()) Alignment.Start else Alignment.End)) {
                pushed.forEach { n ->
                    val id = n.optString("id")
                    Key(Modifier.weight(1f, false).fillMaxHeight().widthIn(max = 260.dp).width(IntrinsicSize.Max), Color(if (n.optString("level") == "crit") 0xFF6E2B20 else look.raised), false, deckFor(view.page), "note-$id", { dismissing.launch { dismissNotice(cache, id, say) } }) {
                        Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Label(n.optString("title").ifEmpty { n.optString("body") }, look.font, look.labelWeight, 12.sp, look.text, Modifier.weight(1f, false), oneLine = true)
                            Icon("close", look.muted, "Dismiss", 12)
                        }
                    }
                }
                notes.take(4).forEach {
                    Box(Modifier.weight(1f, false).fillMaxHeight().background(Color(0xFF33280F), RoundedCornerShape(look.button)).padding(horizontal = 8.dp), contentAlignment = Alignment.Center) {
                        Label(it.text, look.font, look.labelWeight, 12.sp, if (it.critical) 0xFFFF9C8F else 0xFFF6DD8B, oneLine = true)
                    }
                }
            }
        }
        if (s != null && view.gameDot) Column(frame.shown(view.page == "game")) { GamePageNative(deckFor("game"), cache, view, s, say, ask) }
        // any other name is one of the owner's own pages
        Column(frame.shown(laid), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val deck = deckFor(if (laid) view.page else "home")
            if (s != null) {
                // a page the owner left empty stays empty; only a PC that says nothing gets the starter
                val shown = (view.items ?: s.home?.takeIf { it.isNotEmpty() } ?: starter).filter {
                    when (it.widget) { "power" -> s.power.isNotEmpty(); "sound" -> s.audio; "gpu" -> s.gpu != null; "network" -> s.rxBps != null; "device-batteries" -> batteries(s).isNotEmpty(); else -> true }
                }
                val slots = remember(shown) { pack(shown) }
                if (shown.isEmpty()) Column(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically), horizontalAlignment = Alignment.CenterHorizontally) {
                    Label("Nothing here yet", deck.look.font, deck.look.labelWeight, 20.sp, deck.look.text)
                    Label("Arrange widgets on your PC (Settings, Layout)", deck.look.font, 400, 14.sp, deck.look.muted)
                } else BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                    val gap = 11.dp
                    val cw = (maxWidth - gap * 7) / 8
                    val rows = maxOf(4, slots.maxOfOrNull { it.row + it.rows } ?: 4)
                    val ch = (maxHeight - gap * (rows - 1)) / rows
                    slots.forEachIndexed { i, slot ->
                        key(slot.item.widget) {
                            val place = Modifier.offset((cw + gap) * slot.col, (ch + gap) * slot.row).size(cw * slot.cols + gap * (slot.cols - 1), ch * slot.rows + gap * (slot.rows - 1))
                            Widget(deck, i, place, slot, s, cache, s.clock24 ?: clock24, say)
                        }
                    }
                }
            }
        }
        if (view.page.startsWith("size:") && s != null) Box(frame) { SizePage(deckFor(view.page), view.page.removePrefix("size:"), s, cache, s.clock24 ?: clock24, say) }
        // like the panel: the running game's own icon, or a controller while nothing runs
        val playing = if (view.gameDot) art(cache, s?.game?.id, "icon") else null
        Dots(look, view.pages, view.at, view.gameDot, view.screenDot, playing, Modifier.align(Alignment.BottomCenter)) { ask("overview") }
        // the second monitor covers the page and its dots; the gear stays, faintly
        if (view.page == "screen") NativeScreen(look, deckFor("screen"), client, s?.raw?.optJSONObject("controls")?.optBoolean("screenInput") == true, ask)
        Gear(look, Modifier.align(Alignment.BottomEnd).alpha(if (view.page == "screen") .35f else 1f)) { ask("settings") }
        when (cache.sheet) {
            "mixer" -> MixerSheet(deckFor(view.page), cache, say, ask)
            "library" -> LibrarySheet(deckFor(view.page), cache, view.favs, say, ask)
            else -> cache.sheet?.let { open ->
                if (open.startsWith("end:")) EndSheet(deckFor(view.page), cache, open.removePrefix("end:"), ask)
                if (open.startsWith("box:")) ContainerSheet(deckFor(view.page), cache, open.removePrefix("box:"), ask)
                if (open.startsWith("pill:") && s != null) pills.firstOrNull { it.id == open.removePrefix("pill:") }?.let { pill ->
                    val deck = deckFor(view.page)
                    Sheet(deck, cache, pill.title, ask) {
                        Row(Modifier.weight(1f).fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            pill.widgets.forEachIndexed { i, w ->
                                key(w) { Widget(deck, i, Modifier.weight(1f).fillMaxHeight(), Slot(Placed(w, null, null, null), 0, 0, 4, 4), s, cache, s.clock24 ?: clock24, say) }
                            }
                        }
                    }
                }
            }
        }
        (toast ?: view.toast.takeIf { it.isNotEmpty() }?.let { it to view.bad })?.let { (text, bad) ->
            Box(Modifier.align(Alignment.BottomCenter).padding(bottom = 30.dp).background(Color(if (bad) 0xFF6E2B20 else look.raised), RoundedCornerShape(look.button)).padding(horizontal = 18.dp, vertical = 10.dp)) {
                Label(text, look.font, look.labelWeight, 14.sp, look.text)
            }
        }
    }
}

private fun Modifier.shown(on: Boolean) = layout { measurable, constraints ->
    val page = measurable.measure(constraints)
    layout(page.width, page.height) { if (on) page.place(0, 0) }
}

/**
 * Swipe left for the next page. Read after the widgets: the volume slider keeps its own
 * drags, and a button keeps its own long press (both mark the touch as theirs).
 */
private fun Modifier.pageGestures(ask: (String) -> Unit) = pointerInput(Unit) {
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Final)
        ask("touch")
        val still = !down.isConsumed
        var moved = false
        var taken = false
        var last = down.position
        suspend fun AwaitPointerEventScope.follow() {
            while (true) {
                val finger = awaitPointerEvent(PointerEventPass.Final).changes.first()
                last = finger.position
                if (finger.isConsumed) taken = true
                if ((last - down.position).getDistance() > 12.dp.toPx()) moved = true
                if (!finger.pressed || (moved && still)) return
            }
        }
        follow()
        // finish the gesture
        if (currentEvent.changes.any { it.pressed }) {
            while (true) {
                val finger = awaitPointerEvent(PointerEventPass.Final).changes.first()
                last = finger.position
                if (finger.isConsumed) taken = true
                if (!finger.pressed) break
            }
        }
        val d = last - down.position
        if (!taken && abs(d.x) > 70.dp.toPx() && abs(d.x) > abs(d.y) * 1.5f) ask(if (d.x < 0) "next" else "prev")
    }
}

@Composable
private fun Dots(look: Look, count: Int, at: Int, game: Boolean, screen: Boolean, playing: ImageBitmap?, modifier: Modifier, open: () -> Unit) {
    Canvas(modifier.size(if (count > 6) 360.dp else 200.dp, 28.dp).pointerInput(Unit) { detectTapGestures { open() } }) {
        val gameAt = if (game) count - (if (screen) 2 else 1) else -1
        // the house, the controller and the monitor are wider than a dot, so each keeps its own room however many pages there are
        val gap = 6.dp.toPx()
        val step = minOf(30.dp.toPx(), (size.width - 20.dp.toPx() - gap * 3) / maxOf(1, count - 1))
        val side = minOf(8.dp.toPx(), step * .75f) // the grid above ends 31 dp up, clear of these
        var x = (size.width - step * (count - 1) - gap * (1 + (if (game) 1 else 0) + (if (screen) 1 else 0))) / 2
        val y = size.height - 14.dp.toPx()
        repeat(count) { i ->
            if (i == 1) x += gap
            if (i > 0 && (i == gameAt || (screen && i == count - 1))) x += gap
            if (i == 0) {
                val r = side * .75f
                val roof = Path().apply { moveTo(x - r, y); lineTo(x, y - r); lineTo(x + r, y); lineTo(x + r * .7f, y); lineTo(x + r * .7f, y + r); lineTo(x - r * .7f, y + r); lineTo(x - r * .7f, y); close() }
                drawPath(roof, Color(if (at == 0) look.accent else 0x60FFFFFF), style = Stroke(1.6.dp.toPx()))
            } else if (screen && i == count - 1) {
                val u = 1.dp.toPx()
                val ink = Color(if (i == at) look.accent else 0x60FFFFFF)
                drawRoundRect(ink, Offset(x - 7 * u, y - 6 * u), Size(14 * u, 9.5f * u), CornerRadius(1.5f * u), style = Stroke(1.6f * u))
                drawLine(ink, Offset(x - 3.5f * u, y + 6.5f * u), Offset(x + 3.5f * u, y + 6.5f * u), 1.6f * u, StrokeCap.Round)
                drawLine(ink, Offset(x, y + 3.5f * u), Offset(x, y + 6.5f * u), 1.6f * u)
            } else if (i == gameAt) gameDot(Offset(x, y), Color(if (i == at) look.accent else 0x60FFFFFF), playing)
            else drawRoundRect(Color(if (i == at) look.accent else 0x30FFFFFF), Offset(x - side / 2, y - side / 2), Size(side, side * .75f), CornerRadius(2.dp.toPx()))
            x += step
        }
    }
}

private fun DrawScope.gameDot(at: Offset, colour: Color, icon: ImageBitmap?) {
    val u = 1.dp.toPx()
    if (icon != null) {
        val side = (15 * u).toInt()
        drawImage(icon, dstOffset = IntOffset((at.x - side / 2).toInt(), (at.y - side / 2).toInt()), dstSize = IntSize(side, side))
        return
    }
    val pen = Stroke(1.6f * u, cap = StrokeCap.Round)
    drawRoundRect(colour, Offset(at.x - 9 * u, at.y - 5.5f * u), Size(18 * u, 11 * u), CornerRadius(5.5f * u), style = pen)
    drawLine(colour, Offset(at.x - 6 * u, at.y), Offset(at.x - 2 * u, at.y), 1.6f * u, StrokeCap.Round)
    drawLine(colour, Offset(at.x - 4 * u, at.y - 2 * u), Offset(at.x - 4 * u, at.y + 2 * u), 1.6f * u, StrokeCap.Round)
    drawCircle(colour, 1.2f * u, Offset(at.x + 3 * u, at.y + 1.2f * u))
    drawCircle(colour, 1.2f * u, Offset(at.x + 5.5f * u, at.y - 1.2f * u))
}

@Composable
private fun Gear(look: Look, modifier: Modifier, open: () -> Unit) {
    Canvas(modifier.size(48.dp, 34.dp).pointerInput(Unit) { detectTapGestures { open() } }) {
        val u = 1.dp.toPx()
        listOf(12f to 28f, 20f to 18f).forEach { (y, knob) ->
            drawLine(Color(look.muted), Offset(14 * u, y * u), Offset(32 * u, y * u), 1.6f * u, StrokeCap.Round)
            drawCircle(Color(look.muted), 2.6f * u, Offset(knob * u - u, y * u))
        }
    }
}

/** One widget at each of the seven sizes, on Home's own grid, so what is seen here is what Home would show. Scrolls. */
@Composable
private fun SizePage(deck: Deck, widget: String, s: PcState, cache: HomeCache, clock24: Boolean, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val slots = remember(widget) { pack(listOf("l", "w", "s", "t", "n", "f", "x").map { Placed(widget, it, null, null) }) }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val gap = 11.dp
        val cw = (maxWidth - gap * 7) / 8
        val ch = (maxHeight - 28.dp - gap * 3) / 4 // the room a Home row has under its warning strip
        val rows = slots.maxOf { it.row + it.rows }
        key(widget) {
            Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                Box(Modifier.fillMaxWidth().height(ch * rows + gap * (rows - 1))) {
                    slots.forEachIndexed { i, slot ->
                        val place = Modifier.offset((cw + gap) * slot.col, (ch + gap) * slot.row).size(cw * slot.cols + gap * (slot.cols - 1), ch * slot.rows + gap * (slot.rows - 1))
                        Widget(deck, i, place, slot, s, cache, clock24, say)
                        Box(place, contentAlignment = Alignment.TopEnd) {
                            Label("${slot.item.size?.uppercase()} ${slot.cols}×${slot.rows}", look.font, 700, 9.sp, look.muted, Modifier.padding(top = 2.dp, end = 8.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun Widget(base: Deck, order: Int, place: Modifier, slot: Slot, s: PcState, cache: HomeCache, clock24: Boolean, say: (String, Boolean) -> Unit) {
    val deck = base.toned(slot.item.widget)
    val look = deck.look
    val client = cache.client
    if (StatusWidget(deck, order, place, slot.item, s, cache)) return
    val scope = rememberCoroutineScope()
    if (InfoWidget(deck, order, place, slot.item, s, clock24, cache.zones) { id -> scope.launch { dismissNotice(cache, id, say) } }) return
    if (ToolWidget(deck, order, place, slot.item, cache)) return
    if (DeviceWidget(deck, order, place, slot.item, s, cache, say)) return
    if (slot.item.widget == "stack") return Stack(base, order, place, slot, s, cache, clock24, say)
    when (slot.item.widget) {
        "clock" -> Tile(deck, order, place, deck.tint(0xFF1B4A3B), amb = "seconds") {
            val face = slot.item.more?.optString("face")?.ifEmpty { null } ?: s.raw?.optJSONObject("display")?.optString("clockFace")
            if (face == "analog" || face == "words") OtherFace(deck, face) else ClockFace(deck, clock24)
        }
        "cpu" -> Stat(deck, order, place, "CPU", "${s.cpu}%")
        "memory" -> Stat(deck, order, place, "Memory", "${s.memory}%")
        "gpu" -> Stat(deck, order, place, "GPU", "${s.gpu?.load ?: 0}%", s.gpu?.tempC?.let { "$it°C" })
        "phone-battery" -> phoneBattery().let { (level, charging) -> Stat(deck, order, place, "Phone", level, charging = charging) }
        "network" -> Tile(deck, order, place, deck.tint(0xFF6E2B20), amb = "packets") {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val tiny = maxWidth < 110.dp || maxHeight < 80.dp
                val wide = maxWidth > maxHeight * 3f && maxWidth > 500.dp
                val size = (if (wide) minOf(maxWidth.value / 17f, maxHeight.value * .3f) else minOf(maxWidth.value / 6.6f, maxHeight.value * .16f)).coerceIn(10f, 52f)
                Column(Modifier.fillMaxSize()) {
                    if (!tiny) Title(deck, "Network", live = true)
                    Spacer(Modifier.weight(1f))
                    if (wide) Row(Modifier.fillMaxWidth()) {
                        Rate(look, "down", speed(s.rxBps), size, Modifier.weight(1f))
                        Rate(look, "up", speed(s.txBps), size, Modifier.weight(1f))
                    } else {
                        Rate(look, "down", speed(s.rxBps), size)
                        Rate(look, "up", speed(s.txBps), size, Modifier.padding(top = (size / 3).dp))
                    }
                    if (!tiny) Spacer(Modifier.weight(0.5f))
                }
            }
        }
        "power" -> Tile(deck, order, place, padding = 8) { Power(deck, s.power, cache, say) }
        "sound" -> Tile(deck, order, place) { Sound(deck, cache, say) }
        "shortcuts" -> Tile(deck, order, place) { Shortcuts(deck, cache, s.shortcutLook, say) }
        else -> Tile(deck, order, place) {
            Title(deck, slot.item.widget.replace('-', ' '))
            Label("Not native yet", look.font, 400, 12.sp, look.muted, Modifier.padding(top = 4.dp))
        }
    }
}

/** Several widgets taking turns in one slot; tap the dots for the next. It only turns while its page is on screen. */
@Composable
private fun Stack(base: Deck, order: Int, place: Modifier, slot: Slot, s: PcState, cache: HomeCache, clock24: Boolean, say: (String, Boolean) -> Unit) {
    val ids = stackOf(slot.item)
    var at by remember { mutableIntStateOf(0) }
    val seconds = maxOf(5, slot.item.more?.optInt("secs", 10) ?: 10)
    val shown = base.turn >= 0
    LaunchedEffect(shown, ids, at) { if (shown && ids.size > 1) { delay(seconds * 1000L); at++ } }
    val id = ids[at % ids.size]
    key(id) { Widget(base, order, place, slot.copy(item = slot.item.copy(widget = id)), s, cache, clock24, say) }
    if (ids.size > 1) Box(place, contentAlignment = Alignment.BottomCenter) {
        Canvas(Modifier.size(72.dp, 12.dp).pointerInput(Unit) { detectTapGestures { at++ } }) {
            val step = 9.dp.toPx()
            ids.indices.forEach { i -> drawRect(Color(base.look.accent).copy(alpha = if (i == at % ids.size) 1f else .3f), Offset(size.width / 2 + (i - ids.size / 2f) * step, size.height / 2 - 2.dp.toPx()), Size(5.dp.toPx(), 3.dp.toPx())) }
        }
    }
}

@Composable
private fun ClockFace(deck: Deck, clock24: Boolean) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { now = System.currentTimeMillis(); delay(1000 - now % 1000) } }
    fun at(pattern: String) = SimpleDateFormat(pattern, Locale.getDefault()).format(Date(now))
    val look = deck.look
    // the lettering is as large as the tile lets it be; a small tile drops AM/PM, seconds and then the date
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val w = maxWidth.value
        val h = maxHeight.value
        val stacked = w < 240f && h > 170f
        val block = !stacked && h >= 200f && w >= 240f && w < h * 1.6f
        val ampm = !clock24 && !stacked && !block && w >= 180f
        val seconds = !stacked && !block && w >= 250f
        val date = h >= 80f && w >= 120f
        val across = if (stacked) 1.9f else (if (ampm) 5.8f else 4.4f) + (if (seconds) 1.3f else 0f)
        val size = minOf(w / across, h * (if (stacked) .34f else if (block) .38f else .56f)).coerceIn(12f, 120f)
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center) {
            if (stacked) {
                val hours = at(if (clock24) "HH" else "hh")
                Label(hours, look.numbers, look.clockWeight, size.sp, look.text, Modifier.printed(hours, deck))
                Label(at("mm"), look.numbers, look.clockWeight, size.sp, look.data, Modifier.printed(at("mm"), deck))
            } else Row {
                val time = at(if (clock24) "HH:mm" else if (ampm) "hh:mm a" else "hh:mm").uppercase()
                Label(time, look.numbers, look.clockWeight, size.sp, look.text, Modifier.alignByBaseline().printed(time, deck), oneLine = true)
                if (seconds) Label(at("ss"), look.numbers, look.clockWeight, (size * .48f).sp, look.data, Modifier.alignByBaseline().padding(start = 10.dp))
            }
            if (block) Label(at(if (clock24) "ss" else "a   ss").uppercase(), look.numbers, look.clockWeight, (size * .34f).sp, look.data)
            if (date) Label(at(if (w < 260f) "EEE, MMM d" else "EEEE, MMMM d").uppercase(), look.font, 400, (size * .33f).coerceIn(12f, 26f).sp, look.data, Modifier.padding(top = 4.dp), oneLine = true)
        }
    }
}

@Composable
private fun phoneBattery(): Pair<String, Boolean> {
    val context = LocalContext.current
    var text by remember { mutableStateOf("–" to false) }
    LaunchedEffect(Unit) {
        while (true) {
            val i: Intent? = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            if (i != null) {
                val level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, 0) * 100 / i.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
                text = "$level%" to (i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0)
            }
            delay(30_000)
        }
    }
    return text
}

/**
 * A button, with the panel's two ways of pressing (HoldButton.tsx). One that needs confirming sends its first request
 * as the finger goes down, and `hold` says yes only if the finger is still on it 1.5 s after that.
 */
@Composable
internal fun Key(modifier: Modifier, fill: Color, confirm: Boolean, deck: Deck, id: String, act: suspend (hold: suspend () -> Boolean) -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val scope = rememberCoroutineScope()
    val latest by rememberUpdatedState(act)
    val progress = remember { Animatable(0f) }
    var down by remember { mutableStateOf(false) }
    var presses by remember { mutableIntStateOf(0) }
    val buzz = LocalView.current
    Box(
        modifier
            .graphicsLayer { val k = if (down) .97f else 1f; scaleX = k; scaleY = k }
            .clip(RoundedCornerShape(deck.look.button))
            .drawBehind { drawRect(fill); drawRect(Color(0x40FFFFFF), size = Size(size.width * progress.value, size.height)) }
            .pointerInput(id, confirm) {
                awaitEachGesture {
                    val start = awaitFirstDown()
                    start.consume()
                    down = true
                    presses++
                    if (deck.haptics) buzz.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
                    val held = AtomicBoolean(true)
                    var tapped = false
                    val since = SystemClock.elapsedRealtime()
                    if (confirm) {
                        scope.launch { progress.snapTo(0f); progress.animateTo(1f, tween(HOLD_MS.toInt(), easing = LinearEasing)) }
                        scope.launch {
                            latest {
                                while (held.get() && SystemClock.elapsedRealtime() - since < HOLD_MS) delay(30)
                                held.get().also { if (it && deck.haptics) buzz.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS) }
                            }
                        }
                    }
                    try {
                        while (true) {
                            val finger = awaitPointerEvent().changes.first()
                            val on = finger.position.x in 0f..size.width.toFloat() && finger.position.y in 0f..size.height.toFloat()
                            if (!finger.pressed) { tapped = on; break }
                            if (!on || abs(finger.position.x - start.position.x) > 24.dp.toPx()) break
                        }
                    } finally {
                        held.set(false)
                        down = false
                        scope.launch { progress.snapTo(0f) }
                    }
                    if (!confirm && tapped) scope.launch { latest { true } }
                }
            },
    ) {
        CompositionLocalProvider(LocalPresses provides presses) {
            Column(Modifier.fillMaxSize().padding(4.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center, content = content)
        }
    }
}

/** The two-step request dangerous actions use: the PC answers 202 with a token, which only a full hold sends back. */
internal suspend fun twoStep(client: PcClient, path: String, body: JSONObject, hold: suspend () -> Boolean): Answer? {
    val first = withContext(Dispatchers.IO) { client.post(path, JSONObject(body.toString())) }
    val token = first.body.optString("confirm")
    if (first.status != 202 || token.isEmpty()) return first
    if (!hold()) return null
    return withContext(Dispatchers.IO) { client.post(path, JSONObject(body.toString()).put("confirm", token)) }
}

internal fun Answer.why() = body.optString("error").ifEmpty { "failed" }

@Composable
private fun Power(deck: Deck, actions: List<String>, cache: HomeCache, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val client = cache.client
    var pending by cache::pending
    var left by remember { mutableIntStateOf(0) }
    LaunchedEffect(pending) {
        val p = pending ?: return@LaunchedEffect
        while (SystemClock.elapsedRealtime() < p.second) { left = ((p.second - SystemClock.elapsedRealtime() + 999) / 1000).toInt(); delay(500) }
        pending = null
    }
    suspend fun power(action: String, hold: suspend () -> Boolean) {
        val r = twoStep(client, "api/power", JSONObject().put("action", action), hold) ?: return
        if (r.status != 200) { say("Power: ${r.why()}", true); return }
        val grace = r.body.optInt("graceSeconds")
        when {
            action == "cancel" -> { pending = null; say("Cancelled. The PC will stay on.", false) }
            grace > 0 -> pending = (if (action == "shutdown") "Shutting down" else "Restarting") to SystemClock.elapsedRealtime() + grace * 1000L
            else -> say(if (action == "sleep") "Going to sleep." else "Locked.", false)
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val p = pending
        val shown = listOf("shutdown" to "Shut down", "restart" to "Restart", "sleep" to "Sleep", "lock" to "Lock").filter { it.first in actions }
        val count = shown.size.coerceAtLeast(1)
        val across = if (maxWidth >= maxHeight * 1.6f) count else if (maxHeight >= maxWidth * 1.8f) 1 else minOf(2, count)
        val down = (count + across - 1) / across
        val icon = (minOf(maxWidth.value / across, maxHeight.value / down) * .45f).coerceIn(14f, 52f).toInt()
        if (p != null) Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) { Label("${p.first} in $left s", look.font, 700, 13.sp, look.text) }
            Key(Modifier.weight(1f).fillMaxWidth(), Color(look.raised), false, deck, "cancel", { power("cancel", it) }) { Icon("close", look.text, "Cancel", 22) }
        } else Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            shown.chunked(across).forEach { line ->
                Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    line.forEach { (action, name) ->
                        val fill = when (action) { "lock" -> deck.tint(0xFF3A1A14, look.raised); "sleep" -> deck.tint(0xFF4E231C, look.raised); "restart" -> deck.tint(0xFF8A3626, 0xFF5A2A25); else -> deck.tint(0xFFA8432F, 0xFF5A2A25) }
                        Key(Modifier.weight(1f).fillMaxHeight(), fill, action != "lock", deck, action, { power(action, it) }) {
                            Box(Modifier.gesture(action, deck)) { PowerIcon(action, Color(look.text), name, icon) }
                        }
                    }
                    repeat(across - line.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun PowerIcon(action: String, colour: Color, name: String, side: Int) {
    Canvas(Modifier.size(side.dp).semantics { contentDescription = name }) {
        val u = size.width / 20f
        val pen = Stroke(1.8f * u, cap = StrokeCap.Round)
        fun line(x1: Float, y1: Float, x2: Float, y2: Float) = drawLine(colour, Offset(x1 * u, y1 * u), Offset(x2 * u, y2 * u), 1.8f * u, StrokeCap.Round)
        fun arc(from: Float, sweep: Float, x: Float, y: Float, d: Float) = drawArc(colour, from, sweep, false, Offset(x * u, y * u), Size(d * u, d * u), style = pen)
        when (action) {
            "shutdown" -> { arc(-55f, 290f, 3f, 3f, 14f); line(10f, 1.5f, 10f, 9f) }
            "restart" -> { arc(-150f, 300f, 3f, 3f, 14f); line(3.5f, 2.5f, 3.5f, 7f); line(3.5f, 7f, 8f, 7f) }
            "sleep" -> { arc(20f, 245f, 3f, 3f, 14f); arc(70f, 140f, 9f, -1f, 11f) }
            else -> { drawRoundRect(colour, Offset(4f * u, 9f * u), Size(12f * u, 9f * u), CornerRadius(2f * u), style = pen); arc(180f, 180f, 6.5f, 2.5f, 7f); line(6.5f, 6f, 6.5f, 9f); line(13.5f, 6f, 13.5f, 9f) }
        }
    }
}

@Composable
internal fun ColumnScope.Sound(deck: Deck, cache: HomeCache, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val client = cache.client
    var audio by cache::audio
    var dragging by remember { mutableStateOf(false) }
    val volume = remember { Channel<Float>(Channel.CONFLATED) } // only the newest position waits to be sent
    suspend fun send(body: JSONObject) {
        if (withContext(Dispatchers.IO) { client.post("api/audio", body) }.status != 200) say("The PC would not change the sound", true)
    }
    LaunchedEffect(client) { for (v in volume) { send(JSONObject().put("volume", v.toDouble())); delay(120) } }
    LaunchedEffect(client) {
        while (true) {
            val a = withContext(Dispatchers.IO) { client.audio() }
            if (a != null && !dragging) audio = a
            delay(4_000)
        }
    }
    val a = cache.audio
    if (a == null) {
        Title(deck, "Sound")
        Label("Reading the sound…", look.font, 400, 13.sp, look.muted)
        return
    }
    // while the speaker setting is on, the big slider can move this phone's own volume instead of the PC's
    var target by remember { mutableStateOf(false) }
    val onPhone = PhoneIo.speaker && target
    @Composable
    fun pick() {
        if (!PhoneIo.speaker) return
        Row(Modifier.padding(start = 8.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            listOf(false to "PC", true to "Phone").forEach { (phone, name) ->
                Key(Modifier.size(width = if (phone) 60.dp else 44.dp, height = 28.dp), Color(if (target == phone) look.accent else look.raised), false, deck, "target$name", { target = phone }) {
                    Label(name, look.font, 700, 12.sp, if (target == phone) look.onAccent else look.text, oneLine = true)
                }
            }
        }
    }
    val shown = if (onPhone) "${Math.round(PhoneIo.volume * 100)}%" else if (a.muted) "Muted" else "${Math.round(a.volume * 100)}%"
    var glyph = 22 // larger on the tall sizes, whose buttons are large
    @Composable
    fun mute(mic: Boolean, place: Modifier) {
        val off = if (mic) a.micMuted else a.muted
        Key(place, Color(if (off) look.accent else look.raised), false, deck, "mute$mic", {
            audio = if (mic) a.copy(micMuted = !off) else a.copy(muted = !off)
            send(JSONObject().put(if (mic) "micMuted" else "muted", !off))
        }) {
            val icon = if (mic) (if (off) "mic-off" else "mic") else (if (off) "muted" else "speaker")
            Icon(icon, if (off) look.onAccent else look.text, if (mic) (if (off) "Turn the mic on" else "Mute the mic") else (if (off) "Unmute" else "Mute"), glyph)
        }
    }
    @Composable
    fun mixer(place: Modifier) = Key(place, Color(look.raised), false, deck, "mixer", { cache.sheet = "mixer" }) { Icon("mixer", look.text, "Volume mixer", glyph) }
    @Composable
    fun slider(place: Modifier) = if (onPhone) VolumeSlider(look, PhoneIo.volume, place, {}) { v -> PhoneIo.volume = v; PhoneIo.act("vol:" + "%.2f".format(java.util.Locale.US, v)) }
    else VolumeSlider(look, a.volume, place, { dragging = it }) { v ->
        audio = audio?.copy(volume = v)
        volume.trySend(v)
    }
    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
        val w = maxWidth
        val h = maxHeight
        Column(Modifier.fillMaxSize()) {
            when {
                w < 110.dp -> Key(Modifier.fillMaxSize(), Color(if (a.muted) look.accent else look.raised), false, deck, "mutefalse", {
                    audio = a.copy(muted = !a.muted)
                    send(JSONObject().put("muted", !a.muted))
                }) { // one cell: a mute button that also says the volume
                    Icon(if (a.muted) "muted" else "speaker", if (a.muted) look.onAccent else look.text, if (a.muted) "Unmute" else "Mute", 16)
                    Label(shown, look.numbers, look.clockWeight, 12.sp, if (a.muted) look.onAccent else look.text, oneLine = true)
                }
                h < 100.dp -> Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                    mute(false, Modifier.size(46.dp))
                    slider(Modifier.weight(1f).padding(horizontal = 8.dp))
                    if (w >= 220.dp) Label(shown, look.numbers, look.clockWeight, 18.sp, look.text)
                }
                w < 250.dp -> {
                    Row(verticalAlignment = Alignment.CenterVertically) { Title(deck, "Sound"); Spacer(Modifier.weight(1f)); pick() }
                    Label(shown, look.numbers, look.clockWeight, 24.sp, look.text, Modifier.padding(top = 2.dp))
                    Spacer(Modifier.weight(1f).fillMaxWidth().ambient(if (a.muted) null else "eq", deck, Math.round(a.volume * 100)))
                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        mute(false, Modifier.weight(1f).height(40.dp)); mute(true, Modifier.weight(1f).height(40.dp)); mixer(Modifier.weight(1f).height(40.dp))
                    }
                    slider(Modifier.fillMaxWidth())
                }
                h > 240.dp -> {
                    glyph = 34
                    Row(verticalAlignment = Alignment.CenterVertically) { Title(deck, "Sound"); Spacer(Modifier.weight(1f)); pick() }
                    Label(shown, look.numbers, look.clockWeight, 64.sp, look.text, Modifier.padding(top = 4.dp), oneLine = true)
                    Spacer(Modifier.weight(1f).fillMaxWidth().ambient(if (a.muted) null else "eq", deck, Math.round(a.volume * 100)))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        mute(false, Modifier.weight(1f).height(96.dp)); mute(true, Modifier.weight(1f).height(96.dp)); mixer(Modifier.weight(1f).height(96.dp))
                    }
                    slider(Modifier.padding(top = 12.dp).fillMaxWidth())
                }
                else -> {
                    Row(verticalAlignment = Alignment.CenterVertically) { Title(deck, "Sound"); Spacer(Modifier.weight(1f)); pick() }
                    Row(Modifier.padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Label(shown, look.numbers, look.clockWeight, 32.sp, look.text, Modifier.weight(1f), oneLine = true)
                        mute(false, Modifier.padding(start = 6.dp).size(52.dp, 48.dp)); mute(true, Modifier.padding(start = 6.dp).size(52.dp, 48.dp)); mixer(Modifier.padding(start = 6.dp).size(52.dp, 48.dp))
                    }
                    Spacer(Modifier.weight(1f).fillMaxWidth().ambient(if (a.muted) null else "eq", deck, Math.round(a.volume * 100)))
                    slider(Modifier.fillMaxWidth())
                }
            }
        }
    }
}

@Composable
internal fun VolumeSlider(look: Look, value: Float, modifier: Modifier, drag: (Boolean) -> Unit, change: (Float) -> Unit) {
    val now by rememberUpdatedState(value)
    val dragged by rememberUpdatedState(drag)
    val changed by rememberUpdatedState(change)
    Box(
        modifier.height(40.dp)
            .drawBehind {
                val h = 9.dp.toPx()
                val knob = 15.dp.toPx()
                val x = knob + (size.width - knob * 2) * now
                drawRoundRect(Color(0x24FFFFFF), Offset(0f, (size.height - h) / 2), Size(size.width, h), CornerRadius(h))
                drawRoundRect(Color(look.accent), Offset(0f, (size.height - h) / 2), Size(x, h), CornerRadius(h))
                drawCircle(Color(look.text), knob, Offset(x, size.height / 2))
            }
            .pointerInput(Unit) {
                awaitEachGesture {
                    fun move(px: Float) {
                        val knob = 15.dp.toPx()
                        changed(((px - knob) / (size.width - knob * 2)).coerceIn(0f, 1f))
                    }
                    val down = awaitFirstDown()
                    down.consume()
                    dragged(true)
                    try {
                        move(down.position.x)
                        while (true) {
                            val finger = awaitPointerEvent().changes.first()
                            if (!finger.pressed) break
                            move(finger.position.x)
                            finger.consume()
                        }
                    } finally { dragged(false) }
                }
            },
    )
}

@Composable
private fun ColumnScope.Shortcuts(deck: Deck, cache: HomeCache, only: String?, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val list = cache.shortcuts
    val client = cache.client
    if (list.isEmpty()) {
        Title(deck, "Shortcuts")
        Label("None yet. Add some in Settings.", look.font, 400, 13.sp, look.muted)
        return
    }
    val shades = listOf(0xFFF58A63 to 0xFF1D0D08, 0xFF6E2B20 to 0xFFFFC0A8, 0xFFA8432F to 0xFFFFF3EE, 0xFF3A1A14 to 0xFFFFC0A8, 0xFFE0603F to 0xFF1D0D08)
    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
        val title = maxHeight >= 100.dp
        val room = maxHeight.value - if (title) 20f else 0f
        val fit = (maxWidth.value / 54f).toInt().coerceIn(1, 8)
        val down = (room / 40f).toInt().coerceAtLeast(1)
        // as few across as still shows them all, so the buttons stay large
        val square = if (maxWidth > maxHeight * .7f) kotlin.math.ceil(kotlin.math.sqrt(list.size.toDouble())).toInt() else 1
        val across = minOf(fit, maxOf(square, (list.size + down - 1) / down))
        val rows = minOf(down, (list.size + across - 1) / across)
        // the picture fills about half of a button; past 64dp a small icon file would blur
        val picture = (minOf((maxWidth.value - 4f * (across - 1)) / across, (room - 4f * (rows - 1)) / rows) * .55f).coerceIn(20f, 64f)
        Column(Modifier.fillMaxSize()) {
            if (title) Title(deck, "Shortcuts")
            Column(Modifier.weight(1f).padding(top = if (title) 4.dp else 0.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                list.take(across * down).chunked(across).forEach { line ->
                    Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        line.forEach { sc ->
                            val (fill, ink) = if (deck.signal) shades[list.indexOf(sc) % shades.size] else look.raised to look.text
                            Key(Modifier.weight(1f).fillMaxHeight(), Color(fill), sc.confirm, deck, sc.id, { hold ->
                                val r = twoStep(client, "api/run", JSONObject().put("id", sc.id), hold)
                                if (r != null) say(if (r.status == 200) "${sc.label}: done" else "${sc.label}: ${r.why()}", r.status != 200)
                            }) {
                                val icon = sc.icon?.let { data -> cache.icons.getOrPut(data) { decode(data)?.also { it.prepareToDraw() } } }
                                // pictures only; a shortcut without one, or the owner asking for names, gets its name
                                if (icon != null && only != "label") Image(icon, sc.label, Modifier.size(picture.dp).gesture("hop", deck))
                                else Label(sc.label, look.font, look.labelWeight, 12.sp, ink, oneLine = true)
                            }
                        }
                        repeat(across - line.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }
    }
}

internal fun decode(dataUrl: String?) = runCatching {
    val bytes = Base64.decode(dataUrl!!.substringAfter("base64,"), Base64.DEFAULT)
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size).asImageBitmap()
}.getOrNull()

// The PC sends bytes per second; shown in bits, like the panel's formatRate.
internal fun speed(bytesPerSec: Double?): String {
    val bits = (bytesPerSec ?: return "–") * 8
    return when {
        bits >= 1e9 -> "%.2f Gbps".format(bits / 1e9)
        bits >= 1e7 -> "%.0f Mbps".format(bits / 1e6)
        bits >= 1e6 -> "%.1f Mbps".format(bits / 1e6)
        bits >= 1e3 -> "%.0f Kbps".format(bits / 1e3)
        else -> "%.0f bps".format(bits)
    }
}

private val Slide = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)

/** A tile that slides in when the page is swiped to, each a beat after the one before. Only the layer moves. */
@Composable
internal fun Tile(deck: Deck, order: Int, place: Modifier, fill: Color = Color(deck.look.surface), padding: Int = 12, amb: String? = null, content: @Composable ColumnScope.() -> Unit) {
    val from = with(LocalDensity.current) { LocalConfiguration.current.screenWidthDp.dp.toPx() } // in from the side the swipe came from
    val width = from
    var right by remember { mutableFloatStateOf(0f) }
    val away = remember { Animatable(0f) }
    var seen by remember { mutableIntStateOf(if (deck.slide == 0) deck.turn else 0) }
    LaunchedEffect(deck.turn) {
        if (deck.turn < 0 || (seen == deck.turn && away.value == 0f)) return@LaunchedEffect
        away.snapTo(if (deck.slide != 0) 1f else 0f)
        seen = deck.turn
        if (deck.slide == 0) return@LaunchedEffect
        delay(50)
        // from the right, in reading order; from the left, mirrored (rightmost first), so no tile passes over another
        delay(if (deck.slide > 0) order * 45L else ((1f - right / width).coerceIn(0f, 1f) * 360).toLong())
        away.animateTo(0f, tween(480, easing = Slide))
    }
    Column(place.onGloballyPositioned { right = it.positionInRoot().x + it.size.width }.graphicsLayer { translationX = (if (deck.slide != 0 && seen != deck.turn) 1f else away.value) * from * deck.slide }.background(fill, RoundedCornerShape(deck.look.corner)).ambient(amb, deck).padding(padding.dp), content = content)
}

@Composable
internal fun Title(deck: Deck, text: String, live: Boolean = false) = Label(text.uppercase(), deck.look.font, 700, 12.sp, deck.look.accent, if (live) Modifier.live(deck) else Modifier)

/** One line that gets smaller, down to 8 sp, rather than lose its end: the figure is the point of the tile. */
@Composable
internal fun Snug(text: String, font: androidx.compose.ui.text.font.FontFamily, weight: Int, size: Float, color: Long, modifier: Modifier = Modifier) {
    val measurer = androidx.compose.ui.text.rememberTextMeasurer()
    BoxWithConstraints(modifier) {
        val style = androidx.compose.ui.text.TextStyle(fontFamily = font, fontWeight = androidx.compose.ui.text.font.FontWeight(weight), fontSize = size.sp, fontFeatureSettings = "tnum")
        val needs = remember(text, style) { measurer.measure(text, style, softWrap = false, maxLines = 1).size.width }
        val room = constraints.maxWidth
        val fitted = if (needs <= room) size else (size * room / needs * .98f).coerceAtLeast(8f)
        Label(text, font, weight, fitted.sp, color, oneLine = true)
    }
}

@Composable
internal fun Stat(deck: Deck, order: Int, place: Modifier, name: String, value: String, note: String? = null, charging: Boolean = false, art: String? = null) {
    val picture = art ?: when {
        name == "CPU" -> "chip"
        name == "Memory" -> "cells"
        name == "GPU" -> "fan"
        name == "Phone" -> "phone"
        name == "Battery" -> "battery"
        name == "Wi-Fi" -> "wifi"
        name == "Uptime" -> "pulse"
        else -> "platter"
    }
    val level = value.removeSuffix("%").toIntOrNull()
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val tall = maxHeight >= 80.dp
            val size = minOf(maxWidth.value / maxOf(3.9f, value.length * .9f), maxHeight.value * (if (note == null) .36f else .3f)).coerceIn(14f, 96f)
            Column(Modifier.fillMaxSize()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Title(deck, name, live = name == "CPU" || name == "Memory" || name == "GPU") // performance figures blink
                    if (charging) Box(Modifier.padding(start = 4.dp).charge(deck)) { Icon("bolt", deck.look.accent, "Charging", 12) }
                }
                if (tall) Spacer(Modifier.height(4.dp)) else Spacer(Modifier.weight(1f))
                // the picture takes the room left under the figure, or beside it on a short tile
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Snug(value, deck.look.numbers, deck.look.clockWeight, size, deck.look.text)
                    // a long figure needs the picture's room
                    if (!tall && value.length <= 5) Spacer(Modifier.weight(1f).padding(start = 4.dp).height(22.dp).ambient(picture, deck, level, charging))
                }
                if (note != null && tall) Label(note, deck.look.font, 400, 14.sp, deck.look.data, Modifier.padding(top = 4.dp), oneLine = true)
                if (tall) Spacer(Modifier.weight(1f).fillMaxWidth().padding(top = 8.dp).ambient(picture, deck, level, charging))
            }
        }
    }
}

/** One network speed: a drawn arrow and the figure. */
@Composable
private fun Rate(look: Look, way: String, text: String, size: Float, modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Icon(way, look.text, if (way == "down") "Download" else "Upload", size.toInt())
        Snug(text, look.numbers, 400, size, look.text, Modifier.padding(start = if (size < 14f) 4.dp else 8.dp))
    }
}

/** The buttons' pictures, drawn on a 24 by 24 grid; `name` is what a screen reader says. */
@Composable
internal fun Icon(icon: String, ink: Long, name: String, side: Int) {
    Canvas(Modifier.size(side.dp).semantics { contentDescription = name }) {
        val u = size.width / 24f
        val colour = Color(ink)
        val pen = Stroke(2f * u, cap = StrokeCap.Round)
        fun line(x1: Float, y1: Float, x2: Float, y2: Float) = drawLine(colour, Offset(x1 * u, y1 * u), Offset(x2 * u, y2 * u), 2f * u, StrokeCap.Round)
        fun arc(from: Float, sweep: Float, x: Float, y: Float, d: Float) = drawArc(colour, from, sweep, false, Offset(x * u, y * u), Size(d * u, d * u), style = pen)
        fun box(x: Float, y: Float, w: Float, h: Float, r: Float) = drawRoundRect(colour, Offset(x * u, y * u), Size(w * u, h * u), CornerRadius(r * u), style = pen)
        fun shape(vararg p: Float) = Path().apply { moveTo(p[0] * u, p[1] * u); for (i in 2 until p.size step 2) lineTo(p[i] * u, p[i + 1] * u); close() }
        when (icon) {
            "speaker", "muted" -> {
                drawPath(shape(3f, 9f, 7f, 9f, 12f, 4f, 12f, 20f, 7f, 15f, 3f, 15f), colour, style = pen)
                if (icon == "muted") { line(16f, 9f, 22f, 15f); line(22f, 9f, 16f, 15f) }
                else { arc(-45f, 90f, 10f, 8f, 8f); arc(-45f, 90f, 7f, 5f, 14f) }
            }
            "mic", "mic-off" -> {
                box(9f, 3f, 6f, 11f, 3f); arc(0f, 180f, 5f, 4f, 14f); line(12f, 18f, 12f, 21f); line(8f, 21f, 16f, 21f)
                if (icon == "mic-off") line(4f, 3f, 20f, 19f)
            }
            "mixer" -> listOf(5f to 15f, 12f to 8f, 19f to 13f).forEach { (x, y) -> line(x, 3f, x, 21f); line(x - 2.5f, y, x + 2.5f, y) }
            "bolt" -> drawPath(shape(14f, 2f, 5f, 14f, 11f, 14f, 10f, 22f, 19f, 10f, 13f, 10f), colour)
            "down" -> { line(12f, 4f, 12f, 20f); line(6f, 14f, 12f, 20f); line(18f, 14f, 12f, 20f) }
            "up" -> { line(12f, 4f, 12f, 20f); line(6f, 10f, 12f, 4f); line(18f, 10f, 12f, 4f) }
            "close" -> { line(6f, 6f, 18f, 18f); line(18f, 6f, 6f, 18f) }
            "back" -> { line(15f, 5f, 8f, 12f); line(8f, 12f, 15f, 19f) }
            "play" -> drawPath(shape(7f, 4f, 20f, 12f, 7f, 20f), colour)
            "pause" -> { line(8f, 5f, 8f, 19f); line(16f, 5f, 16f, 19f) }
            "reset" -> { arc(-60f, 300f, 5f, 5f, 14f); line(5f, 4f, 5f, 9f); line(5f, 9f, 10f, 9f) }
            "skip" -> { drawPath(shape(5f, 5f, 15f, 12f, 5f, 19f), colour); line(18f, 5f, 18f, 19f) }
            "plus" -> { line(12f, 5f, 12f, 19f); line(5f, 12f, 19f, 12f) }
            "minus" -> line(5f, 12f, 19f, 12f)
            "check" -> { line(5f, 13f, 10f, 18f); line(10f, 18f, 19f, 7f) }
            "prev" -> { drawPath(shape(19f, 5f, 9f, 12f, 19f, 19f), colour); line(6f, 5f, 6f, 19f) }
            "playpause" -> { drawPath(shape(3f, 5f, 12f, 12f, 3f, 19f), colour); line(16f, 5f, 16f, 19f); line(21f, 5f, 21f, 19f) }
            "quieter" -> { drawPath(shape(3f, 9f, 7f, 9f, 12f, 4f, 12f, 20f, 7f, 15f, 3f, 15f), colour, style = pen); arc(-45f, 90f, 10f, 8f, 8f) }
            "camera", "camera-off" -> {
                box(3f, 7f, 13f, 10f, 2f); line(16f, 10f, 21f, 7f); line(21f, 7f, 21f, 17f); line(21f, 17f, 16f, 14f)
                if (icon == "camera-off") line(3f, 3f, 21f, 21f)
            }
            // two arrows chasing each other round a dot: turn to the other camera
            "flip" -> {
                arc(200f, 140f, 4f, 4f, 16f); line(19.5f, 9.3f, 19.5f, 4.5f); line(19.5f, 9.3f, 14.7f, 9.5f)
                arc(20f, 140f, 4f, 4f, 16f); line(4.5f, 14.7f, 4.5f, 19.5f); line(4.5f, 14.7f, 9.3f, 14.5f)
                drawCircle(colour, 2.2f * u, Offset(12f * u, 12f * u))
            }
            "monitor" -> { box(3f, 4f, 18f, 12f, 2f); line(8f, 20f, 16f, 20f); line(12f, 16f, 12f, 20f) }
            "games" -> listOf(4f to 4f, 14f to 4f, 4f to 14f, 14f to 14f).forEach { (x, y) -> box(x, y, 6f, 6f, 1.5f) }
            // the game page's own buttons
            "shot" -> { box(3f, 7f, 18f, 13f, 2f); line(8f, 7f, 10f, 4f); line(10f, 4f, 14f, 4f); line(14f, 4f, 16f, 7f); arc(0f, 360f, 8.5f, 10f, 7f) }
            "replay" -> { arc(-60f, 300f, 3f, 3f, 18f); line(3f, 3f, 3f, 9f); line(3f, 9f, 9f, 9f); drawPath(shape(10f, 8.5f, 16f, 12f, 10f, 15.5f), colour) }
            "record" -> { arc(0f, 360f, 3f, 3f, 18f); drawCircle(colour, 4.5f * u, Offset(12f * u, 12f * u)) }
            "overlay" -> { box(3f, 3f, 13f, 13f, 2f); box(8f, 8f, 13f, 13f, 2f) }
            "headphones" -> { arc(180f, 180f, 4f, 4f, 16f); line(4f, 12f, 4f, 15f); line(20f, 12f, 20f, 15f); box(3f, 14f, 5f, 7f, 2f); box(16f, 14f, 5f, 7f, 2f) }
            "quit" -> drawRoundRect(colour, Offset(6f * u, 6f * u), Size(12f * u, 12f * u), CornerRadius(2f * u))
        }
    }
}

/**
 * The deck one widget's tile is drawn with. Signal colours its own tiles (Deck.tint); Glazed Tile has a glaze per kind
 * of widget, Dot Matrix a white clock, Midnight a colour per measure, Frosted Glass see-through tiles.
 */
internal fun Deck.toned(widget: String): Deck {
    fun with(l: Look) = Deck(l, theme, slide, haptics, turn)
    return when (theme) {
        "glaze" -> {
            val (fill, ink, label) = when (widget) {
                "clock" -> Triple(0xFFEAE4D4, 0xFF1B1914, 0xFF3B372B)
                "cpu", "memory", "gpu", "phone-battery" -> Triple(0xFF285142, 0xFFF1EEE5, 0xFFC3D5CC)
                "network" -> Triple(0xFF24575E, 0xFFEFF6F5, 0xFFBFD7DA)
                "sound", "shortcuts", "power" -> Triple(0xFF884B36, 0xFFF8EFE9, 0xFFF2DED4)
                else -> Triple(0xFF55364C, 0xFFF4EAF0, 0xFFDFCAD8)
            }
            val key = if (widget == "clock") 0x1A1D1A12L else 0x40000000L
            with(look.copy(surface = fill, text = ink, data = label, muted = label, accent = label, onAccent = fill, raised = key))
        }
        "matrix" -> if (widget == "clock") with(look.copy(surface = 0xFFF2F2F2, text = 0xFF0A0A0A, data = 0xFF333333, accent = 0xFFC42C32)) else this
        "midnight" -> {
            val hue = when (widget) {
                "cpu" -> 0xFF2DD4BF
                "gpu" -> 0xFF84CC16
                "memory" -> 0xFFA78BFA
                "network", "power", "shortcuts", "sound" -> 0xFFF59E0B
                "phone-battery" -> 0xFF60A5FA
                else -> 0xFFE879C9
            }
            with(look.copy(accent = hue, onAccent = 0xFF06080B, surface = if (widget == "clock") 0x00000000L else look.surface))
        }
        "glass" -> with(look.copy(surface = 0x18FFFFFF, raised = 0x1FFFFFFF))
        else -> this
    }
}

/** What lies behind the tiles, still: the panel's --bg-sheen for the styles that have one. */
private fun DrawScope.backdrop(theme: String) {
    fun glow(x: Float, y: Float, reach: Float, colour: Long) {
        val centre = Offset(size.width * x, size.height * y)
        drawCircle(Brush.radialGradient(listOf(Color(colour), Color.Transparent), centre, size.width * reach), size.width * reach, centre)
    }
    when (theme) {
        "glass" -> { glow(.12f, .18f, .45f, 0x8C5E348C); glow(.88f, .12f, .42f, 0x8C1C4078); glow(.7f, .95f, .38f, 0x52AA5218) }
        "midnight" -> { glow(.78f, .3f, .45f, 0x1C2DD4BF); glow(.1f, 1f, .38f, 0x12A78BFA) }
        "matrix" -> {
            val step = 14.dp.toPx()
            var y = step / 2
            while (y < size.height) {
                var x = step / 2
                while (x < size.width) { drawCircle(Color(0x1AFFFFFF), 1.dp.toPx(), Offset(x, y)); x += step }
                y += step
            }
        }
    }
}

private suspend fun dismissNotice(cache: HomeCache, id: String, say: (String, Boolean) -> Unit) {
    if (withContext(Dispatchers.IO) { cache.client.post("api/notify/dismiss", JSONObject().put("id", id)) }.status != 200) say("Couldn't dismiss it", true)
}

private class Pill(val id: String, val title: String, val text: String, val widgets: List<String>)

/** The pills picked on the PC (panel: pills.tsx). One whose feature is off or has no data is left out. */
@Composable
private fun pillsFor(s: PcState, cache: HomeCache, clock24: Boolean): List<Pill> {
    val j = s.raw ?: return emptyList()
    val ids = j.optJSONObject("display")?.optJSONArray("pills")?.let { a -> (0 until a.length()).map { a.optString(it) } }.orEmpty()
    val controls = j.optJSONObject("controls")
    val music = "now-playing" in ids && controls?.optBoolean("nowPlaying") == true
    var playing by remember { mutableStateOf("Nothing playing") }
    LaunchedEffect(music) {
        while (music) {
            val t = withContext(Dispatchers.IO) { cache.client.get("api/media/now") }?.optJSONObject("track")
            val title = t?.optString("title").orEmpty()
            playing = if (title.isEmpty()) "Nothing playing" else (if (t?.optString("status") == "paused") "Paused · " else "") + title
            delay(5_000)
        }
    }
    return ids.mapNotNull { id ->
        when (id) {
            "weather" -> j.optJSONObject("weather")?.let { Pill(id, "Weather", "${Math.round(it.optDouble("temp"))}° ${it.optString("text")}", listOf("weather")) }
            "prayer" -> j.optJSONObject("prayer")?.optJSONObject("times")?.let { times ->
                val clock = SimpleDateFormat("HH:mm", Locale.ROOT).format(Date())
                val all = listOf("fajr" to "Fajr", "dhuhr" to "Dhuhr", "asr" to "Asr", "maghrib" to "Maghrib", "isha" to "Isha").filter { times.optString(it.first).length == 5 }
                val next = all.firstOrNull { times.optString(it.first) > clock } ?: all.firstOrNull()
                next?.let {
                    val at = times.optString(it.first)
                    val h = at.take(2).toIntOrNull() ?: 0
                    Pill(id, "Prayer times", "${it.second} ${if (clock24) at else "${(h + 11) % 12 + 1}:${at.takeLast(2)} ${if (h < 12) "AM" else "PM"}"}", listOf("prayer"))
                }
            }
            "system" -> Pill(id, "This PC", "CPU ${s.cpu}% · RAM ${s.memory}%", listOfNotNull("cpu", "memory", "gpu".takeIf { s.gpu != null }))
            "now-playing" -> if (music) Pill(id, "Now playing", playing, listOf("now-playing")) else null
            "sound" -> if (s.audio) Pill(id, "Sound", "Sound", listOf("sound")) else null
            "shortcuts" -> if (cache.shortcuts.isNotEmpty()) Pill(id, "Shortcuts", "Shortcuts", listOf("shortcuts")) else null
            else -> null
        }
    }
}

private val HOURS = listOf("twelve", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven")
private val PAST = mapOf(5 to "five past", 10 to "ten past", 15 to "quarter past", 20 to "twenty past", 25 to "twenty-five past", 30 to "half past", 35 to "twenty-five to", 40 to "twenty to", 45 to "quarter to", 50 to "ten to", 55 to "five to")

/** The time as a person would say it, to the nearest five minutes (panel: wordTime). */
private fun wordTime(hour: Int, minute: Int): String {
    var h = hour % 12
    var m = Math.round(minute / 5f) * 5
    if (m == 60) { m = 0; h = (h + 1) % 12 }
    if (m > 30) h = (h + 1) % 12
    return (if (m == 0) "${HOURS[h]} o'clock" else "${PAST[m]} ${HOURS[h]}").replaceFirstChar { it.uppercase() }
}

/** The dial and the spoken time, the clock's two other faces. */
@Composable
private fun OtherFace(deck: Deck, face: String) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { now = System.currentTimeMillis(); delay(1000 - now % 1000) } }
    val look = deck.look
    val c = java.util.Calendar.getInstance().apply { timeInMillis = now }
    val h = c.get(java.util.Calendar.HOUR_OF_DAY)
    val m = c.get(java.util.Calendar.MINUTE)
    val sec = c.get(java.util.Calendar.SECOND)
    fun date(pattern: String) = SimpleDateFormat(pattern, Locale.getDefault()).format(Date(now))
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val dated = maxHeight >= 80.dp && maxWidth >= 100.dp
        val long = maxWidth >= 200.dp
        if (face == "words") {
            val size = minOf(maxWidth.value / 7.5f, maxHeight.value / 3.6f).coerceIn(13f, 56f)
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.Center) {
                Label(wordTime(h, m), look.font, look.labelWeight, size.sp, look.text)
                if (dated) Label(date(if (long) "EEEE, MMMM d" else "EEE d"), look.font, look.labelWeight, 13.sp, look.data, Modifier.padding(top = 4.dp))
            }
        } else {
            // beside the date when the tile is wide, above it otherwise
            val beside = maxWidth > maxHeight * 1.5f
            val side = if (beside) maxHeight else minOf(maxWidth, maxHeight - if (dated) 24.dp else 0.dp)
            val dial: @Composable () -> Unit = {
                androidx.compose.foundation.Canvas(Modifier.size(side).semantics { contentDescription = "Clock: ${wordTime(h, m)}" }) {
                    val r = size.minDimension / 2
                    fun at(turn: Float, length: Float) = Offset(
                        center.x + r * length * kotlin.math.sin(turn * 2 * Math.PI).toFloat(),
                        center.y - r * length * kotlin.math.cos(turn * 2 * Math.PI).toFloat(),
                    )
                    for (i in 0 until 12) drawLine(Color(if (i % 3 == 0) look.text else look.muted), at(i / 12f, if (i % 3 == 0) .8f else .87f), at(i / 12f, .96f), r * .03f, StrokeCap.Round)
                    drawLine(Color(look.text), center, at((h % 12 + m / 60f) / 12f, .5f), r * .08f, StrokeCap.Round)
                    drawLine(Color(look.text), center, at((m + sec / 60f) / 60f, .76f), r * .05f, StrokeCap.Round)
                    drawLine(Color(look.accent), center, at(sec / 60f, .84f), r * .02f, StrokeCap.Round)
                    drawCircle(Color(look.accent), r * .06f, center)
                }
            }
            val words: @Composable () -> Unit = { if (dated) Label(date(if (long) "EEEE, MMMM d" else "EEE d"), look.font, look.labelWeight, 13.sp, look.data) }
            if (beside) Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) { dial(); words() }
            else Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) { dial(); words() }
        }
    }
}

/** Overnight: black with a grey clock. A touch brings the page back and is used up doing it, so it presses nothing. */
@Composable
internal fun NightCover(view: HomeView, clock24: Boolean, ask: (String) -> Unit) {
    val shade by androidx.compose.animation.core.animateFloatAsState(if (view.night > 0f) 1f else 0f, androidx.compose.animation.core.tween(if (view.night > 0f) 800 else 150), label = "night")
    if (view.night <= 0f && shade == 0f) return
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { now = System.currentTimeMillis(); delay(5_000) } }
    val look = remember(view.theme) { lookOf(view.theme) }
    val grey = view.night.coerceIn(.15f, 1f)
    BoxWithConstraints(
        Modifier.fillMaxSize().graphicsLayer { alpha = shade }.background(Color.Black).pointerInput(Unit) {
            awaitEachGesture {
                awaitFirstDown(requireUnconsumed = false).consume()
                do { val e = awaitPointerEvent(); e.changes.forEach { it.consume() } } while (e.changes.any { it.pressed })
                ask("touch")
            }
        }.semantics { contentDescription = "Screen dimmed. Tap to wake." },
        contentAlignment = Alignment.Center,
    ) {
        val size = with(LocalDensity.current) { minOf(maxHeight * .3f, 170.dp).toSp() }
        Label(SimpleDateFormat(if (clock24) "HH:mm" else "h:mm a", Locale.getDefault()).format(Date(now)), look.numbers, look.clockWeight, size, 0L, exact = Color(grey, grey, grey))
    }
}
