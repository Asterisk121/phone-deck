package app.phonedeck

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** A pop-up over the native page, which stays where it is behind it. A tap outside closes it. */
@Composable
internal fun Sheet(deck: Deck, cache: HomeCache, title: String, ask: (String) -> Unit, content: @Composable ColumnScope.() -> Unit) {
    val look = deck.look
    Box(
        Modifier.fillMaxSize().background(Color(0xB3000000)).pointerInput(Unit) { detectTapGestures(onPress = { ask("touch") }) { cache.sheet = null } },
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.fillMaxSize().padding(start = 59.dp, end = 40.dp, top = 16.dp, bottom = 16.dp)
                .background(Color(look.surface), RoundedCornerShape(look.corner))
                .pointerInput(Unit) { detectTapGestures(onPress = { ask("touch") }) {} } // a tap inside stays inside
                .padding(14.dp),
        ) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { Title(deck, title) }
                Key(Modifier.size(84.dp, 34.dp), Color(look.raised), false, deck, "close", { cache.sheet = null }) { Icon("close", look.text, "Close", 18) }
            }
            content()
        }
    }
}

/** Every app that is playing sound, each with its own volume, and the main volume on top (panel: MixerSheet). */
@Composable
internal fun MixerSheet(deck: Deck, cache: HomeCache, say: (String, Boolean) -> Unit, ask: (String) -> Unit) {
    val look = deck.look
    val client = cache.client
    val scope = rememberCoroutineScope()
    var dragging by remember { mutableStateOf(false) }
    suspend fun send(body: JSONObject) {
        if (withContext(Dispatchers.IO) { client.post("api/audio", body) }.status != 200) say("The PC would not change the sound", true)
    }
    LaunchedEffect(client) {
        while (true) {
            val a = withContext(Dispatchers.IO) { client.audio() }
            if (a != null && !dragging) cache.audio = a
            delay(3_000)
        }
    }
    Sheet(deck, cache, "Volume mixer", ask) {
        val a = cache.audio
        if (a == null) {
            Label("Reading the sound…", look.font, 400, 13.sp, look.muted)
            return@Sheet
        }
        MixerRow(deck, "PC volume", a.volume, { dragging = it }, { v -> cache.audio = cache.audio?.copy(volume = v) }, { send(JSONObject().put("volume", it.toDouble())) }) {
            Key(Modifier.size(80.dp, 36.dp), Color(if (a.muted) look.accent else look.raised), false, deck, "mixmute", {
                cache.audio = a.copy(muted = !a.muted)
                scope.launch { send(JSONObject().put("muted", !a.muted)) }
            }) { Icon(if (a.muted) "muted" else "speaker", if (a.muted) look.onAccent else look.text, if (a.muted) "Unmute" else "Mute", 20) }
        }
        if (a.sessions.isEmpty()) Label("No app is playing sound right now.", look.font, 400, 13.sp, look.muted, Modifier.padding(top = 10.dp))
        LazyColumn(Modifier.weight(1f)) {
            items(a.sessions, key = { it.pid }) { app ->
                MixerRow(deck, app.name, app.volume, { dragging = it }, { v ->
                    cache.audio = cache.audio?.let { now -> now.copy(sessions = now.sessions.map { if (it.pid == app.pid) it.copy(volume = v) else it }) }
                }, { send(JSONObject().put("session", JSONObject().put("pid", app.pid).put("volume", it.toDouble()))) }) { Spacer(Modifier.width(80.dp)) }
            }
        }
    }
}

@Composable
private fun MixerRow(deck: Deck, name: String, value: Float, drag: (Boolean) -> Unit, show: (Float) -> Unit, send: suspend (Float) -> Unit, end: @Composable () -> Unit) {
    val look = deck.look
    val waiting = remember { Channel<Float>(Channel.CONFLATED) } // only the newest position waits to be sent
    val latest by rememberUpdatedState(send)
    LaunchedEffect(Unit) { for (v in waiting) { latest(v); delay(120) } }
    Row(Modifier.fillMaxWidth().padding(top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Label(if (name.length > 18) name.take(17) + "…" else name, look.font, look.labelWeight, 14.sp, look.text, Modifier.width(150.dp))
        VolumeSlider(look, value, Modifier.weight(1f), drag) { show(it); waiting.trySend(it) }
        Box(Modifier.width(48.dp), contentAlignment = Alignment.CenterEnd) { Label("${Math.round(value * 100)}", look.numbers, 400, 14.sp, look.text) }
        Box(Modifier.padding(start = 12.dp)) { end() }
    }
}

/** Every installed game: search, favourites first, download progress. Tap one to start it (panel: LibrarySheet). */
@Composable
internal fun LibrarySheet(deck: Deck, cache: HomeCache, favs: Set<Int>, say: (String, Boolean) -> Unit, ask: (String) -> Unit) {
    val look = deck.look
    val client = cache.client
    var search by remember { mutableStateOf("") }
    LaunchedEffect(client) {
        while (true) {
            withContext(Dispatchers.IO) { client.games() }?.let { cache.games = it }
            if (cache.games == null) cache.games = emptyList()
            delay(10_000)
        }
    }
    LaunchedEffect(cache.games?.size) {
        for (g in cache.games.orEmpty()) {
            if (g.id in cache.covers) continue
            val cover = withContext(Dispatchers.IO) {
                client.get("api/steam/cover?id=${g.id}")?.optString("cover")
                    ?.takeIf { it.startsWith("data:image/jpeg;base64,") || it.startsWith("data:image/png;base64,") }
                    ?.let { decode(it) }
            }
            if (cover != null) cache.covers[g.id] = cover
        }
    }
    val games = cache.games
    val list = games.orEmpty().filter { it.name.contains(search.trim(), ignoreCase = true) }
        .sortedWith(compareByDescending<SteamGame> { it.id in favs }.thenByDescending { it.lastPlayed }.thenBy { it.name.lowercase() })
    Sheet(deck, cache, "All games", ask) {
        BasicTextField(
            search, { search = it }, singleLine = true,
            textStyle = TextStyle(color = Color(look.text), fontSize = 14.sp), cursorBrush = SolidColor(Color(look.accent)),
            modifier = Modifier.fillMaxWidth().padding(top = 8.dp).background(Color(look.raised), RoundedCornerShape(look.button)).padding(horizontal = 12.dp, vertical = 8.dp),
            decorationBox = { field ->
                if (search.isEmpty()) Label("Search", look.font, 400, 14.sp, look.muted)
                field()
            },
        )
        if (games != null && list.isEmpty()) Label(if (search.isEmpty()) "No games installed." else "No game matches.", look.font, 400, 13.sp, look.muted, Modifier.padding(top = 10.dp))
        LazyVerticalGrid(GridCells.Adaptive(104.dp), Modifier.weight(1f).padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(list, key = { it.id }) { g ->
                Column {
                    Cover(deck, cache, g, say)
                    val fav = g.id in favs
                    Key(Modifier.fillMaxWidth().padding(top = 4.dp).height(28.dp), Color(look.raised), false, deck, "fav${g.id}", { ask("fav:${g.id}") }) {
                        Label(if (fav) "★ Favourite" else "☆", look.font, look.labelWeight, 12.sp, if (fav) look.accent else look.muted)
                    }
                }
            }
        }
    }
}

/** A game's cover. A tap that does not turn into a scroll starts it. */
@Composable
private fun Cover(deck: Deck, cache: HomeCache, g: SteamGame, say: (String, Boolean) -> Unit) {
    val look = deck.look
    val scope = rememberCoroutineScope()
    val latest by rememberUpdatedState(g)
    Box(
        Modifier.fillMaxWidth().aspectRatio(2f / 3f).clip(RoundedCornerShape(look.button)).background(Color(look.raised))
            .pointerInput(g.id) {
                detectTapGestures {
                    val game = latest
                    if (!game.installed) return@detectTapGestures
                    scope.launch {
                        val ok = withContext(Dispatchers.IO) { cache.client.post("api/steam/launch", JSONObject().put("id", game.id)) }.status == 200
                        say(if (ok) "Starting ${game.name}…" else "Couldn't start ${game.name}", !ok)
                        if (ok) cache.sheet = null
                    }
                }
            },
        contentAlignment = Alignment.Center,
    ) {
        val cover = cache.covers[g.id]
        if (cover != null) Image(cover, g.name, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alpha = if (g.installed) 1f else .5f)
        else Label(if (g.name.length > 14) g.name.take(13) + "…" else g.name, look.font, look.labelWeight, 12.sp, look.text)
        g.download?.let { Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Color(0xCC000000)).padding(4.dp), contentAlignment = Alignment.Center) { Label("$it%", look.numbers, 400, 12.sp, 0xFFFFFFFF) } }
    }
}

/** Ends a program from the Top lists (panel: KillSheet). Each button needs the hold, and the PC asks for it separately. */
@Composable
internal fun EndSheet(deck: Deck, cache: HomeCache, name: String, ask: (String) -> Unit) = HoldSheet(
    deck, cache, "End $name?",
    "Close asks the program to quit; it may ask to save, and only works for programs with a window. Force quit ends it at once and can lose unsaved work.",
    listOf("close" to "Close", "force" to "Force quit"), "api/kill", { JSONObject().put("name", name).put("mode", it) }, { "Sent to $name" }, ask,
)

/** Start, stop or restart a listed container (panel: ContainerSheet). */
@Composable
internal fun ContainerSheet(deck: Deck, cache: HomeCache, name: String, ask: (String) -> Unit) {
    val list = cache.state?.raw?.optJSONArray("containers")
    val running = (0 until (list?.length() ?: 0)).mapNotNull { list?.optJSONObject(it) }.firstOrNull { it.optString("name") == name }?.optBoolean("running") == true
    HoldSheet(
        deck, cache, name, "Stopping or restarting a container interrupts whatever it is serving.",
        if (running) listOf("stop" to "Stop", "restart" to "Restart") else listOf("start" to "Start"),
        "api/docker", { JSONObject().put("name", name).put("action", it) }, { "Sent: $it $name" }, ask,
    )
}

@Composable
private fun HoldSheet(
    deck: Deck, cache: HomeCache, title: String, warning: String, actions: List<Pair<String, String>>,
    path: String, body: (String) -> JSONObject, done: (String) -> String, ask: (String) -> Unit,
) {
    val look = deck.look
    var said by remember { mutableStateOf("") }
    Sheet(deck, cache, title, ask) {
        Column(Modifier.weight(1f).fillMaxWidth().padding(top = 16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Label(warning, look.font, 400, 14.sp, look.data, Modifier.widthIn(max = 520.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                actions.forEach { (action, name) ->
                    Key(Modifier.size(160.dp, 72.dp), Color(look.raised), true, deck, action, { hold ->
                        said = "Working…"
                        val r = twoStep(cache.client, path, body(action), hold)
                        said = if (r == null) "Cancelled" else if (r.status == 200) done(action) else r.why()
                    }) { Label(name, look.font, look.labelWeight, 16.sp, look.text) }
                }
            }
            Label(said.ifEmpty { "Press and hold to confirm" }, look.font, 400, 13.sp, look.muted)
        }
    }
}
