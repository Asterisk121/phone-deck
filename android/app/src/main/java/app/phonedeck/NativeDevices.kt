package app.phonedeck

import android.graphics.BitmapFactory
import android.os.SystemClock
import android.view.View
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/**
 * Sound, media, camera and game widgets (panel/src/devices.tsx, nowplaying.tsx, steam.tsx, gameextras.tsx). Each one
 * asks the PC only while its page is on screen. What the PC has switched off is said, not drawn as a dead button.
 */

private fun JSONArray?.objects() = (0 until (this?.length() ?: 0)).mapNotNull { this?.optJSONObject(it) }

private class Reading(val value: JSONObject?, val again: () -> Unit)

/** the PC's answer to `path`, asked again every `every` ms while the tile is shown */
@Composable
private fun reading(deck: Deck, client: PcClient, path: String, every: Long): Reading {
    var value by remember(path) { mutableStateOf<JSONObject?>(null) }
    var nudge by remember { mutableIntStateOf(0) }
    val view = LocalView.current
    val shown = deck.turn >= 0
    LaunchedEffect(path, shown, nudge) {
        if (nudge > 0) delay(350)
        while (shown) {
            if (view.windowVisibility == View.VISIBLE) withContext(Dispatchers.IO) { client.get(path) }?.let { value = it }
            delay(every)
        }
    }
    return Reading(value) { nudge++ }
}

@Composable
private fun Btn(deck: Deck, icon: String, name: String, lit: Boolean, modifier: Modifier, act: suspend () -> Unit) {
    val ink = if (lit) deck.look.onAccent else deck.look.text
    Key(modifier, Color(if (lit) deck.look.accent else deck.look.raised), false, deck, name, { act() }) { Icon(icon, ink, name, 18) }
}

private val MEDIA = listOf("prev" to "Previous track", "playpause" to "Play or pause", "next" to "Next track", "voldown" to "Volume down", "volup" to "Volume up", "mute" to "Mute")
private val MEDIA_ICONS = mapOf("next" to "skip", "voldown" to "quieter", "volup" to "speaker", "mute" to "muted")

@Composable
private fun Media(deck: Deck, order: Int, place: Modifier, cache: HomeCache, say: (String, Boolean) -> Unit) {
    suspend fun send(action: String) {
        val r = withContext(Dispatchers.IO) { cache.client.post("api/media", JSONObject().put("action", action).put("steps", 1)) }
        if (r.status != 200) say("Media: ${r.why()}", true)
    }
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val small = maxHeight < 100.dp || maxWidth < 110.dp
            val across = when {
                maxWidth > maxHeight * 2.6f && maxWidth >= 300.dp -> 6
                maxWidth >= 150.dp -> 3
                else -> 2
            }
            val tall = maxHeight >= 200.dp
            if (small) Btn(deck, "playpause", "Play or pause", true, Modifier.fillMaxSize()) { send("playpause") }
            else Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Title(deck, "Media")
                if (tall) Spacer(Modifier.weight(1f).fillMaxWidth().ambient("equalizer", deck))
                MEDIA.chunked(across).forEach { row ->
                    Row(Modifier.fillMaxWidth().then(if (tall) Modifier.height(48.dp) else Modifier.weight(1f)), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        row.forEach { (action, name) -> Btn(deck, MEDIA_ICONS[action] ?: action, name, action == "playpause", Modifier.weight(1f).fillMaxHeight()) { send(action) } }
                    }
                }
            }
        }
    }
}

private fun mmss(sec: Double) = sec.toInt().coerceAtLeast(0).let { if (it >= 3600) "%d:%02d:%02d".format(it / 3600, it % 3600 / 60, it % 60) else "%d:%02d".format(it / 60, it % 60) }

/** a list to pick one thing from, over the page */
@Composable
private fun Picker(deck: Deck, title: String, close: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val look = deck.look
    Dialog(onDismissRequest = close, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.width(360.dp).heightIn(max = 320.dp).background(Color(look.surface), RoundedCornerShape(look.corner)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Title(deck, title)
            Column(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp), content = content)
            Btn(deck, "close", "Close", false, Modifier.fillMaxWidth().height(36.dp)) { close() }
        }
    }
}

@Composable
private fun Choice(deck: Deck, id: String, name: String, chosen: Boolean, pick: suspend () -> Unit) {
    val look = deck.look
    Key(Modifier.fillMaxWidth().height(32.dp), Color(if (chosen) look.accent else look.raised), false, deck, id, { if (!chosen) pick() }) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Label(name, look.font, 400, 12.sp, if (chosen) look.onAccent else look.text, Modifier.weight(1f), oneLine = true)
            if (chosen) Icon("check", look.onAccent, "In use", 14)
        }
    }
}

@Composable
private fun NowPlaying(deck: Deck, order: Int, place: Modifier, cache: HomeCache, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val client = cache.client
    val now = reading(deck, client, "api/media/now", 2000)
    val scope = rememberCoroutineScope()
    val t = now.value?.optJSONObject("track")
    val got = remember(now.value) { SystemClock.elapsedRealtime() }
    val playing = t?.optString("status") == "playing"
    var tick by remember { mutableLongStateOf(0L) }
    LaunchedEffect(playing, deck.turn >= 0) { while (playing && deck.turn >= 0) { delay(1000); tick = SystemClock.elapsedRealtime() } }
    val key = t?.optString("coverKey").orEmpty().takeIf { it.isNotEmpty() && it != "null" }
    var cover by remember { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(key) {
        cover = key?.let { k ->
            withContext(Dispatchers.IO) {
                client.get("api/media/cover?k=${java.net.URLEncoder.encode(k, "UTF-8")}")?.optJSONObject("cover")?.let { decode("data:${it.optString("type")};base64,${it.optString("data")}") }
            }
        }
    }
    var drag by remember { mutableStateOf<Float?>(null) }
    var picking by remember { mutableStateOf(false) }
    fun send(body: JSONObject) = scope.launch {
        if (withContext(Dispatchers.IO) { client.post("api/media/control", body) }.status != 200) say("The player did not respond", true)
        now.again()
    }
    if (t == null) return Nothing(deck, order, place, "Now playing", if (now.value == null) "Checking what is playing…" else "Nothing is playing on the PC", "Quiet", art = "vinyl", tiny = "Music")
    val duration = t.optDouble("duration", 0.0)
    val since = if (playing) (t.optLong("serverNow") - t.optLong("at")) / 1000.0 + (maxOf(tick, got) - got) / 1000.0 else 0.0
    val position = minOf(if (duration > 0) duration else Double.MAX_VALUE, t.optDouble("position", 0.0) + maxOf(0.0, since))
    val shownAt = drag?.let { it * duration } ?: position
    val title = t.optString("title").ifEmpty { t.optString("playerName") }
    val players = now.value?.optJSONArray("players").objects()
    val chosen = now.value?.optString("selected").orEmpty().takeIf { it != "null" }.orEmpty()

    @Composable
    fun Art(modifier: Modifier) = Box(modifier.clip(RoundedCornerShape(look.button)).background(Color(look.raised)), Alignment.Center) {
        val c = cover
        if (c != null) Image(c, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) else Spacer(Modifier.fillMaxSize().ambient("vinyl", deck))
    }

    @Composable
    fun Words() = Column(Modifier.fillMaxWidth()) {
        if (players.size > 1) Key(Modifier.height(28.dp).widthIn(max = 160.dp), Color(look.raised), false, deck, "player", { picking = true }) {
            Label(t.optString("playerName"), look.font, 700, 11.sp, look.accent, oneLine = true)
        } else Title(deck, t.optString("playerName"))
        Label(title, look.font, 700, 15.sp, look.text, Modifier.padding(top = 4.dp), oneLine = true)
        t.optString("artist").takeIf { it.isNotEmpty() }?.let { Label(it, look.font, 400, 12.sp, look.muted, oneLine = true) }
    }

    @Composable
    fun Keys(height: Dp, skips: Boolean) = Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (skips) Btn(deck, "prev", "Previous track", false, Modifier.weight(1f).height(height)) { send(JSONObject().put("action", "prev")) }
        Btn(deck, if (playing) "pause" else "play", if (playing) "Pause" else "Play", true, Modifier.weight(1f).height(height)) { send(JSONObject().put("action", "toggle")) }
        if (skips) Btn(deck, "skip", "Next track", false, Modifier.weight(1f).height(height)) { send(JSONObject().put("action", "next")) }
    }

    @Composable
    fun Seek() {
        if (duration <= 0) return
        Column(Modifier.fillMaxWidth()) {
            if (t.optBoolean("canSeek")) VolumeSlider(look, (shownAt / duration).toFloat().coerceIn(0f, 1f), Modifier.fillMaxWidth(), { on ->
                if (!on) drag?.let { send(JSONObject().put("action", "seek").put("position", Math.round(it * duration * 10) / 10.0)) }
                if (!on) drag = null
            }) { drag = it }
            Row(Modifier.fillMaxWidth()) {
                Label(mmss(shownAt), look.numbers, 400, 11.sp, look.data, oneLine = true)
                Spacer(Modifier.weight(1f))
                Label(mmss(duration), look.numbers, 400, 11.sp, look.data, oneLine = true)
            }
        }
    }

    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val w = maxWidth
            val h = maxHeight
            when {
                h < 100.dp || w < 110.dp -> Btn(deck, if (playing) "pause" else "play", if (playing) "Pause $title" else "Play $title", true, Modifier.fillMaxSize()) { send(JSONObject().put("action", "toggle")) }
                w >= 300.dp && h >= 150.dp -> Row(Modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Art(Modifier.size(minOf(h, w * .42f)).align(Alignment.CenterVertically))
                    Column(Modifier.weight(1f).fillMaxHeight()) { Words(); Spacer(Modifier.weight(1f)); Seek(); Keys(if (h >= 200.dp) 48.dp else 36.dp, true) }
                }
                else -> Column(Modifier.fillMaxSize()) {
                    Words()
                    Box(Modifier.weight(1f).fillMaxWidth().padding(vertical = 4.dp), Alignment.Center) { if (h >= 240.dp) Art(Modifier.fillMaxHeight().aspectRatio(1f, matchHeightConstraintsFirst = true)) }
                    if (h >= 240.dp) Seek()
                    Keys(36.dp, w >= 150.dp)
                }
            }
        }
    }
    if (picking) Picker(deck, "Choose a player", { picking = false }) {
        Choice(deck, "auto", "Automatic", chosen.isEmpty()) { send(JSONObject().put("player", JSONObject.NULL)); picking = false }
        players.forEach { p -> Choice(deck, p.optString("id"), p.optString("name"), chosen == p.optString("id")) { send(JSONObject().put("player", p.optString("id"))); picking = false } }
    }
}

@Composable
private fun AudioDevices(deck: Deck, order: Int, place: Modifier, cache: HomeCache, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val client = cache.client
    val list = reading(deck, client, "api/audio/devices", 6000)
    var open by remember { mutableStateOf(false) }
    val d = list.value ?: return Nothing(deck, order, place, "Audio devices", "Reading the devices…", "…", art = "waves", tiny = "Audio")
    val outputs = d.optJSONArray("outputs").objects()
    val inputs = d.optJSONArray("inputs").objects()
    val current = outputs.firstOrNull { it.optBoolean("isDefault") }?.optString("name")?.substringBefore(" (") ?: "No output"

    @Composable
    fun Devices(all: List<JSONObject>) = all.forEach { x ->
        val id = x.optString("id")
        key(id) {
            Choice(deck, id, x.optString("name").substringBefore(" ("), x.optBoolean("isDefault")) {
                if (withContext(Dispatchers.IO) { client.post("api/audio/devices", JSONObject().put("id", id)) }.status != 200) say("The PC could not switch to that device", true)
                list.again()
            }
        }
    }

    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            if (maxHeight < 100.dp || maxWidth < 110.dp) Key(Modifier.fillMaxSize(), Color.Transparent, false, deck, "devices", { open = true }) {
                Title(deck, "Audio")
                Label(current, look.font, 700, 10.sp, look.text, oneLine = true)
            } else Column(Modifier.fillMaxSize()) {
                Title(deck, "Audio devices")
                Column(Modifier.weight(1f).fillMaxWidth().padding(top = 6.dp)) {
                    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        // the one in use first: a small tile shows only the top of the list
                        Devices(outputs.sortedByDescending { it.optBoolean("isDefault") })
                        if (inputs.size > 1) { Label("Microphone", look.font, 700, 11.sp, look.muted, Modifier.padding(top = 4.dp)); Devices(inputs) }
                    }
                    Spacer(Modifier.weight(1f).fillMaxWidth().padding(top = 4.dp).ambient("waves", deck))
                }
            }
        }
    }
    if (open) Picker(deck, "Audio devices", { open = false }) {
        Devices(outputs)
        if (inputs.isNotEmpty()) { Label("Microphone", look.font, 700, 11.sp, look.muted, Modifier.padding(top = 4.dp)); Devices(inputs) }
    }
}

/** the whole tile is the button; its picture moves only while the button is doing something */
@Composable
private fun BigFace(deck: Deck, title: String, tiny: String, icon: String, word: String, short: String, on: Boolean, art: String) {
    val look = deck.look
    val ink = if (on) look.onAccent else look.text
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val small = maxHeight < 100.dp || maxWidth < 110.dp
        val tall = maxHeight >= 150.dp
        Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Label((if (small) tiny else title).uppercase(), look.font, 700, 12.sp, if (on) look.onAccent else look.accent, oneLine = true)
            Spacer(Modifier.height(if (small) 2.dp else 8.dp))
            Icon(icon, ink, word, if (tall) 40 else 22)
            if (!small) Label(word, look.font, 700, 15.sp, ink, Modifier.padding(top = 8.dp), oneLine = true)
            else if (this@BoxWithConstraints.maxHeight >= 70.dp) Label(short, look.font, 700, 11.sp, ink, oneLine = true)
            if (tall) Spacer(Modifier.fillMaxWidth().height(this@BoxWithConstraints.maxHeight * .3f).ambient(if (on) art else null, if (on) deck.inked(ink) else deck))
        }
    }
}

private fun Deck.inked(ink: Long) = Deck(look.copy(accent = ink), theme, slide, haptics, turn)

/** The phone's own speaker and microphone, flipped from the activity: the same switches as in its settings. */
internal object PhoneIo {
    var speaker by mutableStateOf(false)
    var volume by mutableStateOf(1f)
    var mic: () -> Boolean = { false }
    var cam: () -> Boolean = { false }
    var camFront: () -> Boolean = { false }
    var act: (String) -> Unit = {}
}

/** One button that turns a feature of this phone on or off; `ask` is what the activity is told. */
@Composable
private fun PhoneSwitch(deck: Deck, order: Int, place: Modifier, title: String, tiny: String, iconOn: String, iconOff: String, on: Boolean, wordOn: String, wordOff: String, shortOn: String, shortOff: String, ask: String) {
    val look = deck.look
    Tile(deck, order, place, Color(if (on) look.accent else look.surface), padding = 4) {
        Key(Modifier.fillMaxSize(), Color.Transparent, false, deck, ask, { PhoneIo.act(ask) }) {
            BigFace(deck, title, tiny, if (on) iconOn else iconOff, if (on) wordOn else wordOff, if (on) shortOn else shortOff, on, "hush")
        }
    }
}

@Composable
private fun Panic(deck: Deck, order: Int, place: Modifier, cache: HomeCache, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val audio = reading(deck, cache.client, "api/audio", 3000)
    val on = audio.value?.optBoolean("panicked") == true
    Tile(deck, order, place, Color(if (on) look.accent else look.surface), padding = 4) {
        Key(Modifier.fillMaxSize(), Color.Transparent, false, deck, "panic", {
            if (withContext(Dispatchers.IO) { cache.client.post("api/audio", JSONObject().put("panic", !on)) }.status != 200) say("The PC would not change the sound", true)
            audio.again()
        }) { BigFace(deck, "Panic mute", "Panic", if (on) "speaker" else "muted", if (on) "Restore sound" else "Mute all", if (on) "Restore" else "Mute", on, "hush") }
    }
}

/** How long a finger rests on Push to talk before it counts as a hold and not as the start of a swipe. */
private const val HOLD_MS = 180L

/** Hold to talk. The hold is renewed while the finger is down; if renewing stops, the PC closes the microphone itself. */
@Composable
private fun Talk(deck: Deck, order: Int, place: Modifier, cache: HomeCache, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val client = cache.client
    val audio = reading(deck, client, "api/audio", 3000)
    val view = LocalView.current
    var held by remember { mutableStateOf(false) }
    var talking by remember { mutableStateOf(false) }
    LaunchedEffect(held) {
        if (!held) return@LaunchedEffect
        var opened = false
        try {
            while (held && view.hasWindowFocus()) {
                // not cancellable: an answer that opens the microphone must be seen, so it can be closed again
                var active = false
                // `opened` is set inside: a finger lifted while the request is out must still close the microphone
                val r = withContext(NonCancellable + Dispatchers.IO) {
                    client.post("api/audio/ptt", JSONObject().put("on", true)).also { active = it.status == 200 && it.body.optBoolean("active"); if (active) opened = true }
                }
                if (!active) {
                    if (!opened) say(if (r.status == 200) "The microphone is already live" else "The PC would not open the microphone", r.status != 200)
                    break
                }
                if (!isActive) break
                talking = true
                delay(800)
            }
        } finally {
            talking = false
            if (opened) withContext(NonCancellable + Dispatchers.IO) { client.post("api/audio/ptt", JSONObject().put("on", false)) }
            audio.again()
        }
    }
    val live = audio.value?.let { !it.optBoolean("micMuted") } == true
    val tapped by rememberUpdatedState({ say(if (live) "The microphone is already live" else "Keep holding to talk", false) })
    val word = if (talking) "Talking" else if (live) "Mic is live" else "Hold to talk"
    Tile(deck, order, place, Color(if (talking) look.accent else look.surface), padding = 4) {
        Box(Modifier.fillMaxSize().semantics { contentDescription = word }.pointerInput(Unit) {
            awaitEachGesture {
                // not taken yet: a finger that moves straight away is turning the page, and must not open the microphone
                val down = awaitFirstDown()
                val passing = withTimeoutOrNull(HOLD_MS) {
                    var left = false
                    while (!left) {
                        val finger = awaitPointerEvent().changes.first()
                        if (!finger.pressed) tapped()
                        left = !finger.pressed || (finger.position - down.position).getDistance() > viewConfiguration.touchSlop
                    }
                    true
                }
                if (passing == true) return@awaitEachGesture
                held = true
                try {
                    while (true) {
                        val finger = awaitPointerEvent().changes.first()
                        if (!finger.pressed) break
                        finger.consume()
                    }
                } finally { held = false }
            }
        }) { BigFace(deck, "Push to talk", "Talk", if (talking || live) "mic" else "mic-off", word, if (talking) "Talking" else if (live) "Live" else "Hold", talking, "voice") }
    }
}

@Composable
private fun CameraAccess(deck: Deck, order: Int, place: Modifier, cache: HomeCache, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val state = reading(deck, cache.client, "api/camera-access", 8000)
    val access = state.value?.optString("access")
    val blocked = access == "blocked"
    val word = when (access) { "allowed" -> "Apps may use it"; "blocked" -> "Blocked for apps"; null -> "Reading…"; else -> "Unknown" }

    suspend fun set(allowed: Boolean, hold: suspend () -> Boolean) {
        val r = twoStep(cache.client, "api/camera-access", JSONObject().put("allowed", allowed), hold) ?: return
        if (r.status == 200) say(if (allowed) "Apps may use the camera again" else "Apps are blocked from the camera", false) else say("Camera: ${r.why()}", true)
        state.again()
    }

    @Composable
    fun Switch(modifier: Modifier) {
        if (access != "allowed" && !blocked) return
        // turning the camera back on is the risky way round, so it is held
        val name = if (blocked) "Hold to allow the camera" else "Block the camera"
        Key(modifier, Color(look.raised), blocked, deck, name, { hold -> set(blocked, hold) }) { Icon(if (blocked) "camera" else "camera-off", look.text, name, 20) }
    }

    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            if (maxHeight < 100.dp || maxWidth < 110.dp) Column(Modifier.fillMaxSize()) {
                Title(deck, "Cam")
                Switch(Modifier.fillMaxWidth().weight(1f).padding(top = 4.dp))
            } else Column(Modifier.fillMaxSize()) {
                Title(deck, "Camera")
                Label(word, look.font, 700, 15.sp, look.text, Modifier.padding(top = 4.dp))
                Spacer(Modifier.weight(1f).fillMaxWidth().padding(vertical = 6.dp).ambient(if (blocked) "shut" else "iris", deck))
                Switch(Modifier.fillMaxWidth().height(if (this@BoxWithConstraints.maxHeight >= 200.dp) 48.dp else 36.dp))
            }
        }
    }
}

@Composable
private fun SteamGames(deck: Deck, order: Int, place: Modifier, cache: HomeCache, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val client = cache.client
    val state = reading(deck, client, "api/steam", 10_000)
    val covers = remember { mutableStateMapOf<Int, ImageBitmap?>() }
    val games = state.value?.optJSONArray("games").objects().filter { it.optBoolean("installed") || it.has("download") }.take(8)
    LaunchedEffect(games.map { it.optInt("id") }) {
        games.map { it.optInt("id") }.filter { it !in covers }.forEach { id ->
            covers[id] = withContext(Dispatchers.IO) { decode(client.get("api/steam/cover?id=$id")?.optString("cover")) }
        }
    }
    if (games.isEmpty()) return Nothing(deck, order, place, "Steam", if (state.value == null) "Reading your Steam library…" else "No games installed yet", "None", art = "steam")
    val running = state.value?.optInt("running") ?: 0
    var started by remember { mutableLongStateOf(0L) }
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val small = maxHeight < 100.dp || maxWidth < 110.dp
            val room = maxHeight - 22.dp
            // covers are two wide to three tall; as many as fit, in one or two rows
            val rows = if (room >= 260.dp) 2 else 1
            val each = (room - 6.dp * (rows - 1)) / rows
            val across = if (small) 1 else ((maxWidth + 6.dp) / (each * .667f + 6.dp)).toInt().coerceIn(if (maxWidth >= 150.dp) 2 else 1, 4)
            Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (!small) Title(deck, games.firstOrNull { it.optInt("id") == running }?.let { "Playing ${it.optString("name")}" } ?: "Steam")
                games.take(if (small) 1 else across * rows).chunked(across).forEach { row ->
                    Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        row.forEach { g ->
                            val id = g.optInt("id")
                            val name = g.optString("name")
                            key(id) {
                                Key(Modifier.weight(1f).fillMaxHeight().semantics { contentDescription = "Start $name" }, Color(look.raised), false, deck, "game$id", {
                                    if (g.optBoolean("installed") && SystemClock.elapsedRealtime() - started > 4000) {
                                        started = SystemClock.elapsedRealtime()
                                        val ok = withContext(Dispatchers.IO) { client.post("api/steam/launch", JSONObject().put("id", id)) }.status == 200
                                        say(if (ok) "Starting $name…" else "Couldn't start $name", !ok)
                                    }
                                }) {
                                    val cover = covers[id]
                                    Box(Modifier.fillMaxSize(), Alignment.BottomCenter) {
                                        if (cover != null) Image(cover, null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
                                        else Box(Modifier.fillMaxSize(), Alignment.Center) { Label(name, look.font, 700, 11.sp, look.text) }
                                        if (id == running) Box(Modifier.background(Color(look.accent)).padding(horizontal = 6.dp)) { Label("Playing", look.font, 700, 10.sp, look.onAccent) }
                                        if (g.has("download")) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth(g.optDouble("download").toFloat().coerceIn(0f, 1f)).height(3.dp).background(Color(look.accent)))
                                    }
                                }
                            }
                        }
                        repeat(across - row.size) { Spacer(Modifier.weight(1f)) }
                    }
                }
            }
        }
    }
}

private fun hm(minutes: Long) = if (minutes < 60) "${maxOf(0, minutes)} min" else "${minutes / 60} h ${minutes % 60} min"

@Composable
private fun GameNow(deck: Deck, order: Int, place: Modifier, s: PcState) {
    val look = deck.look
    val g = s.game ?: return Nothing(deck, order, place, "Current game", "Nothing is running", "None", art = "pad", tiny = "Game")
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(deck.turn >= 0) { while (deck.turn >= 0) { now = System.currentTimeMillis(); delay(30_000) } }
    val played = hm((now - g.since) / 60_000)
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val small = maxHeight < 100.dp || maxWidth < 110.dp
            Column(Modifier.fillMaxSize()) {
                Title(deck, if (small) "Game" else "Current game")
                Label(g.name, look.font, 700, if (small) 12.sp else 18.sp, look.text, Modifier.padding(top = 4.dp), oneLine = small)
                if (!small) Label("$played this session", look.font, 400, 12.sp, look.data, oneLine = true)
                if (!small) Spacer(Modifier.weight(1f).fillMaxWidth().padding(top = 6.dp).ambient("pad", deck))
            }
        }
    }
}

@Composable
private fun History(deck: Deck, order: Int, place: Modifier, cache: HomeCache) {
    val look = deck.look
    val history = reading(deck, cache.client, "api/games/history", 60_000)
    val h = history.value
    val days = h?.optJSONArray("days").objects().map { it.optLong("minutes") }
    if (days.isEmpty()) return Nothing(deck, order, place, "Play history", "Reading the history…", "…", art = "pad", tiny = "Played")
    val week = hm(days.takeLast(7).sum())
    val most = maxOf(60L, days.max())
    // a light walks across the fortnight: the widget's own movement, on the data itself
    var lit by remember { mutableIntStateOf(-1) }
    LaunchedEffect(deck.turn >= 0) { while (deck.turn >= 0) { delay(450); lit = (lit + 1) % (days.size + 6) } }
    Tile(deck, order, place) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val small = maxHeight < 100.dp || maxWidth < 110.dp
            Column(Modifier.fillMaxSize()) {
                Title(deck, if (small) "Played" else "Play history")
                Label(if (small) week.substringBefore(" h ").let { if (week.contains(" h ")) "$it h" else week } else "$week this week", look.font, 700, if (small) 12.sp else 15.sp, look.text, Modifier.padding(top = 2.dp), oneLine = true)
                Canvas(Modifier.weight(1f).fillMaxWidth().padding(top = 6.dp).semantics { contentDescription = "Play time over the last 14 days" }) {
                    val w = size.width / days.size
                    days.forEachIndexed { i, m ->
                        val tall = maxOf(size.height * m / most, 3.dp.toPx())
                        drawRect(Color(look.accent).copy(alpha = if (i == lit) 1f else if (i >= days.size - 7) .75f else .35f), Offset(i * w, size.height - tall), Size(w * .7f, tall))
                    }
                }
                val names = h?.optJSONArray("week").objects().take(3).joinToString(" · ") { "${it.optString("name")} ${hm(it.optLong("minutes"))}" }
                if (!small && this@BoxWithConstraints.maxHeight >= 150.dp && names.isNotEmpty()) Label(names, look.font, 400, 11.sp, look.muted, Modifier.padding(top = 4.dp), oneLine = true)
            }
        }
    }
}

@Composable
private fun Friends(deck: Deck, order: Int, place: Modifier, item: Placed, cache: HomeCache) {
    val web = reading(deck, cache.client, "api/steam/web", 60_000)
    val friends = web.value?.optJSONArray("friends").objects()
    Rows(deck, order, place, "Friends online", item.limit, if (web.value == null) "Asking Steam…" else "No friends online", friends.map { Line(it.optString("name"), it.optString("game").takeIf { g -> g.isNotEmpty() && g != "null" } ?: it.optString("status")) }, short = "Friends", art = "buddies")
}

/** the camera's newest picture while `on`, and why there is none when there is none */
@Composable
private fun frames(client: PcClient, id: String, on: Boolean): Pair<ImageBitmap?, String> {
    var frame by remember(id) { mutableStateOf<ImageBitmap?>(null) }
    var why by remember(id) { mutableStateOf("Connecting…") }
    val view = LocalView.current
    LaunchedEffect(id, on) {
        while (on) {
            if (view.windowVisibility != View.VISIBLE) { delay(1000); continue }
            val status = withContext(Dispatchers.IO) {
                client.frames("api/camera/${java.net.URLEncoder.encode(id, "UTF-8")}/stream", { isActive && view.windowVisibility == View.VISIBLE }) { jpeg ->
                    BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size)?.let { frame = it.asImageBitmap() }
                }
            }
            if (status != 200) frame = null
            why = when (status) { 503 -> "Paused: two other cameras are playing"; 200 -> "Connecting…"; else -> "No picture. Check the camera is on." }
            delay(if (status == 200) 2000 else if (status == 503) 6000 else 12_000)
        }
        frame = null
    }
    return frame to why
}

@Composable
private fun Camera(deck: Deck, order: Int, place: Modifier, id: String, name: String, cache: HomeCache) {
    val look = deck.look
    var big by remember { mutableStateOf(false) }
    val (frame, why) = frames(cache.client, id, deck.turn >= 0)

    @Composable
    fun Picture(modifier: Modifier) = Box(modifier, Alignment.Center) {
        if (frame != null) Image(frame, "Live view of $name", Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
        else Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
            Spacer(Modifier.weight(1f).fillMaxWidth().ambient("viewfinder", deck))
            Label(why, look.font, 400, 11.sp, look.muted)
        }
    }

    Tile(deck, order, place, padding = 8) {
        Title(deck, name)
        Key(Modifier.fillMaxWidth().weight(1f).padding(top = 4.dp), Color.Transparent, false, deck, "cam$id", { big = true }) { Picture(Modifier.fillMaxSize()) }
    }
    if (big) Dialog(onDismissRequest = { big = false }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.fillMaxSize().background(Color.Black).padding(8.dp)) {
            Picture(Modifier.fillMaxWidth().weight(1f))
            Btn(deck, "close", "Close", false, Modifier.fillMaxWidth().height(36.dp)) { big = false }
        }
    }
}

/** what each widget needs the PC to have switched on, and how to say it is not */
private val NEEDS = mapOf(
    "media" to Triple("media", "Media", "Turn on Media buttons in Settings on the PC"),
    "now-playing" to Triple("nowPlaying", "Now playing", "Turn on Now playing in Settings on the PC"),
    "audio-devices" to Triple("audioDevices", "Audio devices", "Turn on Switch sound devices in Settings on the PC"),
    "panic-mute" to Triple("audio", "Panic mute", "Turn on Sound in Settings on the PC"),
    "push-to-talk" to Triple("audio", "Push to talk", "Turn on Sound in Settings on the PC"),
    "phone-speaker" to Triple("sound", "Phone speaker", "Turn on Speaker in Settings on the PC"),
    "phone-mic" to Triple("mic", "Phone microphone", "Turn on Microphone in Settings on the PC"),
    "phone-camera" to Triple("phoneCamera", "Phone camera", "Turn on Webcam in Settings on the PC"),
    "phone-camera-switch" to Triple("phoneCamera", "Switch camera", "Turn on Webcam in Settings on the PC"),
    "camera-access" to Triple("cameraAccess", "Camera", "Turn on Camera on/off in Settings on the PC"),
    "steam" to Triple("steam", "Steam", "Turn on Steam games in Settings on the PC"),
    "game-now" to Triple("steam", "Current game", "Turn on Steam games in Settings on the PC"),
    "play-history" to Triple("steam", "Play history", "Turn on Steam games in Settings on the PC"),
    "steam-friends" to Triple("steam", "Friends online", "Turn on Steam games in Settings on the PC"),
)

/** Draws the device widget `item`; false when it is not one of them. */
@Composable
internal fun DeviceWidget(deck: Deck, order: Int, place: Modifier, item: Placed, s: PcState, cache: HomeCache, say: (String, Boolean) -> Unit): Boolean {
    val widget = item.widget
    if (widget.startsWith("cam-")) {
        val id = widget.removePrefix("cam-")
        val cam = s.raw?.optJSONArray("cameras").objects().firstOrNull { it.optString("id") == id }
        if (cam == null) Nothing(deck, order, place, "Camera", "This camera is not set up", "Off", art = "viewfinder")
        else Camera(deck, order, place, id, cam.optString("name").ifEmpty { id }, cache)
        return true
    }
    val need = NEEDS[widget] ?: return false
    if (s.raw?.optJSONObject("controls")?.optBoolean(need.first) != true) {
        Nothing(deck, order, place, need.second, need.third, "Off", art = if (widget == "camera-access") "shut" else "waves")
        return true
    }
    when (widget) {
        "media" -> Media(deck, order, place, cache, say)
        "now-playing" -> NowPlaying(deck, order, place, cache, say)
        "audio-devices" -> AudioDevices(deck, order, place, cache, say)
        "panic-mute" -> Panic(deck, order, place, cache, say)
        "push-to-talk" -> Talk(deck, order, place, cache, say)
        "phone-speaker" -> PhoneSwitch(deck, order, place, "Phone speaker", "Speaker", "speaker", "muted", PhoneIo.speaker, "Speaker on", "Speaker off", "On", "Off", "sound")
        "phone-camera" -> PhoneSwitch(deck, order, place, "Phone camera", "Camera", "camera", "camera-off", PhoneIo.cam(), "Camera on", "Camera off", "On", "Off", "cam")
        "phone-camera-switch" -> PhoneSwitch(deck, order, place, "Switch camera", "Switch", "flip", "flip", PhoneIo.camFront(), "Front camera", "Back camera", "Front", "Back", "cam:flip")
        "phone-mic" -> PhoneSwitch(deck, order, place, "Phone microphone", "Mic", "mic", "mic-off", PhoneIo.mic(), "Mic on", "Mic off", "On", "Off", "mic")
        "camera-access" -> CameraAccess(deck, order, place, cache, say)
        "steam" -> SteamGames(deck, order, place, cache, say)
        "game-now" -> GameNow(deck, order, place, s)
        "play-history" -> History(deck, order, place, cache)
        "steam-friends" -> Friends(deck, order, place, item, cache)
    }
    return true
}
