package app.phonedeck

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

/**
 * The tools (panel/src/tools.tsx, pack.tsx). Timers run in the app. Notes, the checklist and the counter stay in the
 * panel's own storage on this phone, so both draw the same thing.
 */

/** a countdown: it keeps the end time, so nothing drifts, and buzzes even while another page is shown */
internal class Counting(private val pattern: LongArray, private val done: () -> Unit = {}) {
    var endAt by mutableStateOf<Long?>(null)
    var held by mutableStateOf<Long?>(null)
    var finished by mutableStateOf(false)
    var total by mutableLongStateOf(0L)
    private val handler = Handler(Looper.getMainLooper())
    private var buzzer: Vibrator? = null
    private val end = Runnable {
        endAt = null; held = null; finished = true
        @Suppress("DEPRECATION")
        buzzer?.vibrate(VibrationEffect.createWaveform(pattern, -1))
        done()
    }
    val running get() = endAt != null
    val going get() = endAt != null || held != null
    fun left(now: Long) = endAt?.let { maxOf(0L, it - now) } ?: held ?: 0L
    fun start(context: Context, ms: Long) {
        buzzer = context.applicationContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        finished = false; held = null; endAt = SystemClock.elapsedRealtime() + ms
        handler.removeCallbacks(end); handler.postDelayed(end, ms)
    }
    fun pause() { val e = endAt ?: return; held = maxOf(0L, e - SystemClock.elapsedRealtime()); endAt = null; handler.removeCallbacks(end) }
    fun clear() { handler.removeCallbacks(end); endAt = null; held = null; finished = false }
}

private val MINUTES = mapOf("work" to 25, "break" to 5, "long" to 15)

internal object Running {
    var mode by mutableStateOf("work")
    var done by mutableIntStateOf(0)
    val pomodoro: Counting = Counting(longArrayOf(0, 300, 120, 300)) { if (mode == "work") done++; mode = next() }
    val timer = Counting(longArrayOf(0, 400, 150, 400, 150, 400))
    fun next(count: Int = done) = if (mode == "work") (if (count % 4 == 0) "long" else "break") else "work"
    var since by mutableStateOf<Long?>(null)
    var before by mutableLongStateOf(0L)
    var breathing by mutableStateOf<Long?>(null)
}

private fun mmss(ms: Long) = ((ms + 999) / 1000).let { "%02d:%02d".format(it / 60, it % 60) }

@Composable
private fun clockNow(active: Boolean, every: Long): Long {
    var now by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    LaunchedEffect(active, every) { while (active) { now = SystemClock.elapsedRealtime(); delay(every) } }
    return if (active) now else SystemClock.elapsedRealtime()
}

/** one icon button of a tool; `lit` for the one that moves it on */
@Composable
private fun RowScope.Press(deck: Deck, icon: String, name: String, lit: Boolean, height: Dp, text: String? = null, act: () -> Unit) {
    val look = deck.look
    val ink = if (lit) look.onAccent else look.text
    Key(Modifier.weight(1f).height(height), Color(if (lit) look.accent else look.raised), false, deck, name, { act() }) {
        if (text != null) Label(text, look.numbers, 700, 13.sp, ink, oneLine = true) else Icon(icon, ink, name, 18)
    }
}

/**
 * A name, a large figure, a line under it, a picture in the room left over and the buttons along the foot. A tile too
 * small for buttons is one button itself.
 */
@Composable
private fun Face(deck: Deck, order: Int, place: Modifier, title: String, tiny: String, value: String, note: String, art: String, part: Float?, tap: () -> Unit, tapName: String, keys: @Composable RowScope.(Dp, Dp) -> Unit) {
    val look = deck.look
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val small = maxHeight < 100.dp || maxWidth < 110.dp
            val wide = maxWidth >= 150.dp
            val tall = maxHeight >= 150.dp
            val height = if (maxHeight >= 200.dp) 48.dp else 36.dp
            val size = minOf(maxWidth.value / maxOf(3.9f, value.length * .85f), maxHeight.value * .26f).coerceIn(16f, 96f)
            if (small) Key(Modifier.fillMaxSize(), Color.Transparent, false, deck, tapName, { tap() }) {
                Title(deck, tiny)
                val brief = value.substringBefore('.')
                Label(brief, look.numbers, look.clockWeight, (this@BoxWithConstraints.maxWidth.value / maxOf(4.5f, brief.length * 1.05f)).coerceIn(10f, 28f).sp, look.text, oneLine = true)
            } else Column(Modifier.fillMaxSize()) {
                Title(deck, if (wide) title else tiny)
                Label(value, look.numbers, look.clockWeight, size.sp, look.text, oneLine = true)
                if (tall) Label(note, look.font, 400, 12.sp, look.data, oneLine = true)
                Box(Modifier.weight(1f).fillMaxWidth().padding(vertical = 4.dp)) {
                    if (tall) Spacer(Modifier.fillMaxSize().ambient(art, deck))
                    // how far a running count has come, in blocks
                    if (part != null) Canvas(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(4.dp)) {
                        val w = this.size.width / 24f
                        for (i in 0 until 24) drawRect(Color(look.accent).copy(alpha = if (i < part * 24) .9f else .18f), Offset(i * w, 0f), Size(w * .7f, this.size.height))
                    }
                }
                val width = this@BoxWithConstraints.maxWidth
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) { keys(height, width) }
            }
        }
    }
}

@Composable
private fun Pomodoro(deck: Deck, order: Int, place: Modifier) {
    val context = LocalContext.current
    val cd = Running.pomodoro
    val now = clockNow(cd.running, 250)
    val total = MINUTES.getValue(Running.mode) * 60_000L
    val left = if (cd.going) cd.left(now) else total
    val name = if (Running.mode == "work") "Focus" else if (Running.mode == "break") "Short break" else "Long break"
    val toggle = { if (cd.running) cd.pause() else cd.start(context, cd.held ?: total) }
    Face(deck, order, place, "Pomodoro · $name", name.substringAfterLast(' '), mmss(left), "${Running.done} done", "tomato", if (cd.going) 1f - left / total.toFloat() else null, toggle, "pomodoro") { h, width ->
        Press(deck, if (cd.running) "pause" else "play", if (cd.running) "Pause" else "Start", true, h) { toggle() }
        if (width >= 150.dp) Press(deck, "reset", "Reset", false, h) { cd.clear() }
        Press(deck, "skip", "Skip", false, h) { cd.clear(); Running.mode = Running.next(if (Running.mode == "work") Running.done + 1 else Running.done) }
    }
}

@Composable
private fun Timer(deck: Deck, order: Int, place: Modifier) {
    val context = LocalContext.current
    val cd = Running.timer
    val now = clockNow(cd.running, 250)
    val left = if (cd.going) cd.left(now) else cd.total
    val busy = cd.going || cd.finished
    fun set(minutes: Int) { cd.total = minutes * 60_000L; cd.start(context, cd.total) }
    val tap = { if (cd.running) cd.pause() else if (cd.held != null) cd.start(context, cd.held!!) else if (cd.finished) cd.clear() else set(5) }
    Face(deck, order, place, "Timer", "Timer", if (cd.finished) "Done" else mmss(left), if (cd.finished) "Time's up" else if (busy) "of ${cd.total / 60_000} min" else "Minutes", "dial", if (cd.going && cd.total > 0) 1f - left / cd.total.toFloat() else null, tap, "timer") { h, width ->
        if (busy) {
            if (!cd.finished) Press(deck, if (cd.running) "pause" else "play", if (cd.running) "Pause" else "Resume", true, h) { tap() }
            Press(deck, "close", "Clear", false, h) { cd.clear(); cd.total = 0 }
        } else (if (width >= 220.dp) listOf(1, 5, 10, 15, 30) else listOf(1, 5, 15)).forEach { m -> Press(deck, "", "$m minutes", false, h, "$m") { set(m) } }
    }
}

@Composable
private fun Stopwatch(deck: Deck, order: Int, place: Modifier) {
    val on = Running.since != null
    val now = clockNow(on, 100)
    val ms = Running.before + (Running.since?.let { maxOf(0L, now - it) } ?: 0L)
    val toggle = {
        val since = Running.since
        if (since == null) Running.since = SystemClock.elapsedRealtime() else { Running.before += SystemClock.elapsedRealtime() - since; Running.since = null }
    }
    val s = ms / 1000
    Face(deck, order, place, "Stopwatch", "Watch", "%02d:%02d.%d".format(s / 60, s % 60, ms % 1000 / 100), if (on) "Running" else if (ms > 0) "Stopped" else "Ready", "sweep", null, toggle, "stopwatch") { h, _ ->
        Press(deck, if (on) "pause" else "play", if (on) "Stop" else "Start", true, h) { toggle() }
        Press(deck, "reset", "Reset", false, h) { Running.since = null; Running.before = 0 }
    }
}

private val PHASES = listOf("Breathe in", "Hold", "Breathe out", "Hold") // box breathing, 4 seconds each

@Composable
private fun Breathing(deck: Deck, order: Int, place: Modifier) {
    val from = Running.breathing
    val now = clockNow(from != null, 50)
    val into = from?.let { maxOf(0L, now - it) % 16_000 }
    val phase = into?.let { (it / 4000).toInt() }
    val tick by rememberTick(deck)
    val look = deck.look
    val toggle = { Running.breathing = if (Running.breathing == null) SystemClock.elapsedRealtime() else null }
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val small = maxHeight < 100.dp || maxWidth < 110.dp
            val words = maxHeight >= 130.dp
            Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.fillMaxWidth()) { Title(deck, if (small) "Breathe" else "Breathing") }
                val square: @Composable (Modifier) -> Unit = { m ->
                    // the square fills as you breathe in and empties as you breathe out; at rest it barely stirs
                    Canvas(m) {
                        val room = minOf(size.width, size.height)
                        val k = if (into == null) .42f + .04f * kotlin.math.sin(tick / 8.0).toFloat() else {
                            val f = into % 4000 / 4000f
                            when (phase) { 0 -> .3f + .7f * f; 1 -> 1f; 2 -> 1f - .7f * f; else -> .3f }
                        }
                        val frame = Offset((size.width - room) / 2, (size.height - room) / 2)
                        drawRect(Color(look.accent).copy(alpha = .25f), frame, Size(room, room), style = Stroke(1.dp.toPx()))
                        val side = room * k
                        drawRect(Color(look.accent).copy(alpha = .75f), Offset((size.width - side) / 2, (size.height - side) / 2), Size(side, side))
                    }
                }
                if (small) Key(Modifier.weight(1f).fillMaxWidth(), Color.Transparent, false, deck, "breathe", { toggle() }) { square(Modifier.fillMaxSize()) }
                else {
                    square(Modifier.weight(1f).fillMaxWidth().padding(vertical = 4.dp))
                    if (words) Label(phase?.let { PHASES[it] } ?: "Box, 4-4-4-4", look.font, 700, 13.sp, look.text, Modifier.padding(bottom = 4.dp), oneLine = true)
                    Row(Modifier.fillMaxWidth()) { Press(deck, if (from != null) "pause" else "play", if (from != null) "Stop" else "Start", true, 36.dp) { toggle() } }
                }
            }
        }
    }
}

/** asks before fetching the newer app from the PC; Android then asks again before installing it */
@Composable
internal fun UpdateOffer(deck: Deck, name: String, close: () -> Unit, install: () -> Unit) {
    val look = deck.look
    Dialog(onDismissRequest = close) {
        Column(Modifier.width(360.dp).background(Color(look.surface), RoundedCornerShape(look.corner)).padding(16.dp)) {
            Title(deck, "Update")
            Label("Your PC has version $name of Phone Deck. This phone has ${BuildConfig.VERSION_NAME}.", look.font, 400, 15.sp, look.text, Modifier.padding(vertical = 12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Press(deck, "close", "Not now", false, 48.dp) { close() }
                Press(deck, "check", "Update", true, 48.dp) { close(); install() }
            }
        }
    }
}

/** a box to type in, over the page, for as long as it takes */
@Composable
private fun Typing(deck: Deck, title: String, first: String, limit: Int, lines: Int, close: () -> Unit, save: (String) -> Unit) {
    val look = deck.look
    var text by remember { mutableStateOf(TextFieldValue(first, TextRange(first.length))) }
    val focus = remember { FocusRequester() }
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        // top left: a keyboard takes the bottom, or floats on the right
        Box(Modifier.fillMaxSize().padding(start = 24.dp, top = 28.dp)) {
        Column(Modifier.width(360.dp).background(Color(look.surface), RoundedCornerShape(look.corner)).padding(12.dp)) {
            Title(deck, title)
            BasicTextField(
                text, { if (it.text.length <= limit) text = it },
                Modifier.fillMaxWidth().padding(vertical = 8.dp).background(Color(look.raised), RoundedCornerShape(look.button)).padding(10.dp).focusRequester(focus),
                textStyle = TextStyle(color = Color(look.text), fontSize = 15.sp, fontFamily = look.font), cursorBrush = SolidColor(Color(look.accent)),
                singleLine = lines == 1, maxLines = lines,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Press(deck, "close", "Cancel", false, 36.dp) { close() }
                Press(deck, "check", "Save", true, 36.dp) { save(text.text); close() }
            }
        }
        }
    }
    LaunchedEffect(Unit) { focus.requestFocus() }
}

@Composable
private fun Notes(deck: Deck, order: Int, place: Modifier, cache: HomeCache) {
    val look = deck.look
    val text = cache.kept["notes"].orEmpty()
    var typing by remember { mutableStateOf(false) }
    Tile(deck, order, place) {
        Key(Modifier.fillMaxSize(), Color.Transparent, false, deck, "notes", { typing = true }) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val lines = ((maxHeight.value - 20f) / 18f).toInt().coerceAtLeast(1)
                val tiny = maxHeight < 56.dp
                Column(Modifier.fillMaxSize()) {
                    Title(deck, "Notes")
                    Label(text.ifEmpty { "Tap to write" }.lines().take(lines).joinToString("\n"), look.font, 400, if (tiny) 11.sp else 13.sp, if (text.isEmpty()) look.muted else look.text, Modifier.padding(top = if (tiny) 0.dp else 4.dp), oneLine = tiny)
                    Spacer(Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp).ambient("pencil", deck))
                }
            }
        }
    }
    if (typing) Typing(deck, "Notes", text, 2000, 5, { typing = false }) { cache.keep("notes", it) }
}

private data class Todo(val id: Long, val text: String, val done: Boolean)

private fun todos(raw: String?) = runCatching { JSONArray(raw) }.getOrNull().let { a ->
    (0 until (a?.length() ?: 0)).mapNotNull { a?.optJSONObject(it) }.map { Todo(it.optLong("id"), it.optString("text"), it.optBoolean("done")) }.take(40)
}

private fun written(list: List<Todo>) = JSONArray(list.map { JSONObject().put("id", it.id).put("text", it.text).put("done", it.done) }).toString()

@Composable
private fun Checklist(deck: Deck, order: Int, place: Modifier, cache: HomeCache) {
    val look = deck.look
    val list = todos(cache.kept["checklist"])
    var typing by remember { mutableStateOf(false) }
    fun keep(next: List<Todo>) = cache.keep("checklist", written(next))
    val count = if (list.isEmpty()) "" else " · ${list.count { it.done }}/${list.size}"
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val small = maxHeight < 100.dp || maxWidth < 110.dp
            if (small) Column(Modifier.fillMaxSize()) {
                Title(deck, "List")
                Label(if (list.isEmpty()) "None" else "${list.count { !it.done }} left", look.font, 700, 13.sp, look.text, Modifier.padding(top = 4.dp), oneLine = true)
            } else Column(Modifier.fillMaxSize()) {
                Title(deck, "Checklist$count")
                Column(Modifier.weight(1f).fillMaxWidth().padding(vertical = 4.dp)) {
                    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (list.isEmpty()) Label("Nothing to do", look.font, 400, 12.sp, look.muted)
                        list.forEach { item ->
                            key(item.id) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Key(Modifier.weight(1f).height(32.dp), Color(look.raised), false, deck, "todo${item.id}", { keep(list.map { if (it.id == item.id) it.copy(done = !it.done) else it }) }) {
                                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                            Box(Modifier.size(16.dp).background(Color(if (item.done) look.accent else look.surface), RoundedCornerShape(2.dp)), Alignment.Center) { if (item.done) Icon("check", look.onAccent, "Done", 12) }
                                            Label(item.text, look.font, 400, 12.sp, if (item.done) look.muted else look.text, Modifier.padding(start = 8.dp), oneLine = true)
                                        }
                                    }
                                    if (item.done) Key(Modifier.size(32.dp), Color(look.raised), false, deck, "remove${item.id}", { keep(list.filter { it.id != item.id }) }) { Icon("close", look.text, "Remove ${item.text}", 14) }
                                }
                            }
                        }
                    }
                    Spacer(Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp).ambient("ticks", deck))
                }
                if (list.size < 40) Row(Modifier.fillMaxWidth()) { Press(deck, "plus", "Add item", false, 32.dp) { typing = true } }
            }
        }
    }
    if (typing) Typing(deck, "New item", "", 60, 1, { typing = false }) { if (it.isNotBlank()) keep(list + Todo(System.currentTimeMillis(), it.trim(), false)) }
}

@Composable
private fun Counter(deck: Deck, order: Int, place: Modifier, cache: HomeCache, item: Placed) {
    val n = cache.kept["counter"]?.toDoubleOrNull()?.toLong() ?: 0L
    val by = item.more?.optInt("step")?.takeIf { it > 0 } ?: 1
    val name = item.more?.optString("name").orEmpty().ifBlank { "Counter" }
    var sure by remember { mutableStateOf(false) }
    LaunchedEffect(sure) { if (sure) { delay(3000); sure = false } }
    fun keep(v: Long) = cache.keep("counter", "$v")
    val reset = { if (sure) { keep(0); sure = false } else if (n != 0L) sure = true }
    Face(deck, order, place, name, if (name.length > 5) "Count" else name, if (sure) "Reset?" else "%,d".format(n), "Tap − or +", "tally", null, { keep(n + by) }, "count") { h, width ->
        Press(deck, "minus", "Subtract $by", false, h) { keep(n - by) }
        if (width >= 150.dp) Press(deck, "reset", if (sure) "Tap again to reset" else "Reset", sure, h) { reset() }
        Press(deck, "plus", "Add $by", true, h) { keep(n + by) }
    }
}

/** Draws the tool `item`; false when it is not one of them. */
@Composable
internal fun ToolWidget(deck: Deck, order: Int, place: Modifier, item: Placed, cache: HomeCache): Boolean {
    when (item.widget) {
        "pomodoro" -> Pomodoro(deck, order, place)
        "timer" -> Timer(deck, order, place)
        "stopwatch" -> Stopwatch(deck, order, place)
        "breathing" -> Breathing(deck, order, place)
        "notes" -> Notes(deck, order, place, cache)
        "checklist" -> Checklist(deck, order, place, cache)
        "counter" -> Counter(deck, order, place, cache, item)
        else -> return false
    }
    return true
}

/** which widgets a Smart Stack turns through (dashboard.tsx STACK_DEFAULT) */
internal fun stackOf(item: Placed): List<String> =
    (1..6).mapNotNull { item.more?.optString("slot$it")?.takeIf { w -> w.isNotEmpty() && w != "stack" } }.distinct()
        .ifEmpty { listOf("cpu", "memory", "network", "weather", "moon", "month") }
