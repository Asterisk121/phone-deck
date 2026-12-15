package app.phonedeck

import android.view.HapticFeedbackConstants
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

/*
 * The phone's own settings, drawn natively. The panel still owns every value: it sends them here (App.tsx) and gets
 * back only what was changed, as "set:{…}", "theme:…", "wake" or "unpair". Nothing on this screen acts on the PC.
 */

private val STYLES = listOf("graphite" to "Graphite", "glaze" to "Glazed", "matrix" to "Dot matrix", "midnight" to "Midnight", "glass" to "Glass", "signal" to "Signal")
/** the panel keeps only zones shaped like this (settings.ts) */
private val ZONE = Regex("^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$")

private fun city(zone: String) = if ('@' in zone) zone.substringAfter('@') else zone.substringAfterLast('/').replace('_', ' ')

/** Cities with no time zone of their own, kept as "zone@City" (the same list as the panel's settings.ts). */
private val CITY_ZONES = listOf("Asia/Kolkata@Chennai", "Asia/Kolkata@Mumbai", "Asia/Kolkata@Delhi", "Asia/Kolkata@Bengaluru", "Asia/Kolkata@Hyderabad", "Asia/Kolkata@Kochi", "Asia/Kolkata@Pune", "Asia/Dubai@Abu Dhabi", "Asia/Dubai@Sharjah", "Asia/Riyadh@Jeddah", "Asia/Riyadh@Mecca", "Asia/Riyadh@Medina", "Asia/Qatar@Doha", "Asia/Karachi@Lahore", "Asia/Karachi@Islamabad", "Asia/Shanghai@Beijing", "Asia/Shanghai@Shenzhen", "America/Los_Angeles@San Francisco", "America/Los_Angeles@Seattle", "America/New_York@Washington", "America/New_York@Boston", "America/New_York@Miami", "America/Toronto@Ottawa", "America/Toronto@Montreal", "Europe/Berlin@Munich", "Europe/Berlin@Frankfurt", "Europe/Zurich@Geneva")

private fun JSONArray?.strings() = if (this == null) emptyList() else (0 until length()).map { optString(it) }

@Composable
fun NativeSettings(data: JSONObject, talking: Boolean, filming: Boolean, frontCamera: Boolean, keepAwake: Boolean, ask: (String) -> Unit) {
    val theme = data.optString("theme", "graphite")
    val look = remember(theme) { lookOf(theme) }
    val s = data.optJSONObject("s") ?: JSONObject()
    val games = data.optBoolean("games")
    var section by remember { mutableStateOf("Look") }
    val sections = listOfNotNull("Look", "Screen", "Sound".takeIf { !data.isNull("sound") || data.optBoolean("mic") }, "Camera".takeIf { data.optBoolean("phoneCamera") }, "Games".takeIf { games }, "This phone")
    fun set(key: String, value: Any) = ask("set:" + JSONObject().put(key, value))
    BackHandler { ask("settings-closed") }

    Row(
        Modifier.fillMaxSize().background(Color(look.bg))
            .pointerInput(Unit) { awaitPointerEventScope { while (true) { awaitPointerEvent() } } } // nothing reaches the page behind
            .padding(start = 56.dp, end = 24.dp, top = 16.dp, bottom = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        Column(Modifier.width(152.dp).fillMaxHeight()) {
            Label("Settings", look.font, look.labelWeight, 22.sp, look.text, Modifier.padding(start = 12.dp, bottom = 12.dp))
            Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                sections.forEach { name ->
                    val on = name == section
                    Touch({ section = name }, Modifier.fillMaxWidth().height(42.dp).semantics { selected = on }
                        .background(if (on) Color(look.raised) else Color.Transparent, RoundedCornerShape(look.button))) {
                        Row(Modifier.fillMaxSize().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            // the deck's square mark: here it says which section is open
                            Box(Modifier.size(8.dp).background(if (on) Color(look.accent) else Color.Transparent, RoundedCornerShape(if (look.corner == 0.dp) 4.dp else 1.dp)))
                            Label(name, look.font, look.labelWeight, 15.sp, if (on) look.text else look.muted, oneLine = true)
                        }
                    }
                }
            }
            Press("Done", look, theme, Modifier.fillMaxWidth(), primary = true) { ask("settings-closed") }
        }
        key(section) {
            Column(Modifier.weight(1f).fillMaxHeight().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                when (section) {
                    "Look" -> {
                        Styles(look, theme) { ask("theme:$it") }
                        Toggle(look, "24-hour clock", "Shared by every phone on this PC", s.optBoolean("clock24")) { set("clock24", it) }
                        Line(look, "Clock face", null) {
                            Options(look, listOf("digital" to "Digital", "analog" to "Analog", "words" to "Words"), s.optString("clockFace", "digital")) { set("clockFace", it) }
                        }
                        Cities(look, theme, s.optJSONArray("worldClocks").strings()) { set("worldClocks", JSONArray(it)) }
                    }
                    "Screen" -> {
                        Toggle(look, "Keep the screen on", "Off: only while the phone is charging", keepAwake) { ask("awake") }
                        Toggle(look, "Vibrate on touch", "A short tick on each press", s.optBoolean("haptics")) { set("haptics", it) }
                        Toggle(look, "Dim in a dark room", "Follows the phone's light sensor", s.optBoolean("darkDim")) { set("darkDim", it) }
                        Toggle(look, "Burn-in shift", "Moves the page a pixel or two every 2 minutes", s.optBoolean("burnShift")) { set("burnShift", it) }
                        Toggle(look, "Smoother pages", "The app draws the pages itself", s.optBoolean("nativeHome")) { set("nativeHome", it) }
                        Toggle(look, "Widget size pages", "Extra pages showing each widget at every size", s.optBoolean("sizePages")) { set("sizePages", it) }
                        Line(look, "Return to first page", "After this long without a touch") {
                            Options(look, listOf(0 to "Never", 1 to "1 min", 2 to "2", 5 to "5", 10 to "10", 30 to "30"), s.optInt("idleHome")) { set("idleHome", it) }
                        }
                        val on = s.optBoolean("nightOn")
                        Toggle(look, "Dim the screen at night", "Only a dim clock stays. A tap wakes it for 30 seconds", on) { set("nightOn", it) }
                        if (on) {
                            val h24 = s.optBoolean("clock24")
                            Line(look, "From", null) { Time(look, "From", s.optString("nightStart", "00:30"), h24) { set("nightStart", it) } }
                            Line(look, "Until", null) { Time(look, "Until", s.optString("nightEnd", "07:30"), h24) { set("nightEnd", it) } }
                            // the panel's limits: below .3 the digits can't be read, above .6 it is no longer dim
                            var level by remember { mutableFloatStateOf(((s.optDouble("nightLevel", .35) - .3) / .3).toFloat().coerceIn(0f, 1f)) }
                            Line(look, "Clock brightness", null) {
                                VolumeSlider(look, level, Modifier.width(260.dp), { dragging -> if (!dragging) set("nightLevel", .3 + level * .3) }) { level = it }
                            }
                        }
                    }
                    "Sound" -> {
                        if (!data.isNull("sound")) Toggle(look, "Play this PC’s sound", "Comes out of this phone. The PC keeps playing too", data.optBoolean("sound")) { ask("sound") }
                        if (!data.isNull("sound") && data.optBoolean("sound")) {
                            // this phone's own level; the panel keeps it, so what is drawn here is only where it started
                            var volume by remember { mutableFloatStateOf(data.optDouble("soundVolume", 1.0).toFloat().coerceIn(0f, 1f)) }
                            Line(look, "Volume", null) {
                                VolumeSlider(look, volume, Modifier.width(260.dp), {}) { volume = it; ask("vol:" + "%.2f".format(java.util.Locale.US, it)) }
                            }
                        }
                        if (data.optBoolean("mic")) Toggle(look, "Use as the PC’s microphone", "Stops when you leave the app. On the PC, pick CABLE Output", talking) { ask("mic") }
                    }
                    "Camera" -> {
                        Toggle(look, "Use as the PC’s camera", "Stops when you leave the app. On the PC, pick Phone Deck Camera", filming) { ask("cam") }
                        Line(look, "Which camera", "You can change it while the camera is on") {
                            Options(look, listOf("back" to "Back", "front" to "Front"), if (frontCamera) "front" else "back") { ask("cam:$it") }
                        }
                    }
                    "Games" -> {
                        val pages = data.optJSONArray("pages").strings().filter { it != "game" }
                        val at = s.optString("gamePage")
                        if (pages.isNotEmpty()) {
                            val index = pages.indexOf(at)
                            Line(look, "During a game", "Which page the phone turns to") {
                                Options(look, listOf("game" to "Game page", "" to "Stay here", "other" to "Another page"), if (index >= 0) "other" else at) {
                                    set("gamePage", if (it == "other") pages[0] else it)
                                }
                            }
                            if (index >= 0) Line(look, "Page to show", null) {
                                Stepper(look, "Page ${index + 1}", "page", { set("gamePage", pages[(index - 1 + pages.size) % pages.size]) }) { set("gamePage", pages[(index + 1) % pages.size]) }
                            }
                        }
                        Line(look, "Break reminder", "After this much play") {
                            Options(look, listOf(0 to "Off", 60 to "1 h", 90 to "1.5 h", 120 to "2 h", 180 to "3 h"), s.optInt("breakEvery")) { set("breakEvery", it) }
                        }
                    }
                    "This phone" -> {
                        if (data.has("about")) {
                            val about = data.optJSONObject("about") ?: JSONObject()
                            Line(look, "App on this phone", BuildConfig.VERSION_NAME) {}
                            Line(look, "Phone Deck on the PC", about.optString("pc").ifEmpty { "Asking the PC" }) {}
                            val action = if (about.isNull("action")) "" else about.optString("action")
                            if (action.isNotEmpty()) Line(look, "Updates", about.optString("said").ifEmpty { "Installs on the PC; this app follows it" }) {
                                val label = if (about.optBoolean("busy")) "Working…" else if (action == "update") "Update" else "Check"
                                Press(label, look, theme, primary = action == "update") { ask("about") }
                            }
                        }
                        if (data.optBoolean("unpair")) {
                            var sure by remember { mutableStateOf(false) }
                            LaunchedEffect(sure) { if (sure) { delay(4_000); sure = false } }
                            Line(look, "Unpair this phone", "It stops showing this PC until it is paired again") {
                                Press(if (sure) "Tap again to unpair" else "Unpair", look, theme, primary = sure) { if (sure) ask("unpair") else sure = true }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** Anything pressable here: it gives a little and ticks, and a finger that scrolls does not press it. */
@Composable
private fun Touch(onClick: () -> Unit, modifier: Modifier = Modifier, role: Role = Role.Button, content: @Composable BoxScope.() -> Unit) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val view = LocalView.current
    Box(
        Modifier.scale(if (pressed) .97f else 1f).then(modifier)
            .clickable(source, indication = null, role = role) { view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP); onClick() },
        contentAlignment = Alignment.Center, content = content,
    )
}

@Composable
private fun Line(look: Look, name: String, help: String?, control: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().background(Color(look.surface), RoundedCornerShape(look.corner)).heightIn(min = 60.dp).padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Column(Modifier.weight(1f)) {
            Label(name, look.font, look.labelWeight, 15.sp, look.text)
            if (help != null) Label(help, look.font, 400, 12.sp, look.muted)
        }
        control()
    }
}

/** The whole row switches it. */
@Composable
private fun Toggle(look: Look, name: String, help: String?, on: Boolean, change: (Boolean) -> Unit) {
    val view = LocalView.current
    Box(Modifier.clickable(remember { MutableInteractionSource() }, indication = null, role = Role.Switch) {
        view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP); change(!on)
    }.semantics { selected = on }) {
        Line(look, name, help) {
            val shape = RoundedCornerShape(if (look.button < 10.dp) 6.dp else 15.dp)
            Box(Modifier.size(52.dp, 30.dp).background(Color(if (on) look.accent else look.raised), shape).padding(4.dp), contentAlignment = if (on) Alignment.CenterEnd else Alignment.CenterStart) {
                Box(Modifier.size(22.dp).background(Color(if (on) look.bg else look.muted), RoundedCornerShape(if (look.button < 10.dp) 4.dp else 11.dp)))
            }
        }
    }
}

/** All the choices in view, so none of them hides in a list. */
@Composable
private fun <T> Options(look: Look, choices: List<Pair<T, String>>, chosen: T, pick: (T) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        choices.forEach { (value, name) ->
            val on = value == chosen
            Touch({ pick(value) }, Modifier.height(40.dp).widthIn(min = 44.dp).semantics { selected = on }.background(Color(if (on) look.accent else look.raised), RoundedCornerShape(look.button))) {
                Label(name, look.font, look.labelWeight, 13.sp, if (on) look.bg else look.text, Modifier.padding(horizontal = 12.dp), oneLine = true)
            }
        }
    }
}

@Composable
private fun Stepper(look: Look, value: String, what: String, less: () -> Unit, more: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        listOf("−" to less, null, "+" to more).forEach { side ->
            if (side == null) Box(Modifier.width(112.dp), contentAlignment = Alignment.Center) { Label(value, look.numbers, 400, 18.sp, look.text, oneLine = true) }
            else Touch(side.second, Modifier.size(52.dp, 44.dp).background(Color(look.raised), RoundedCornerShape(look.button))
                .semantics { contentDescription = "$what ${if (side.first == "+") "later" else "earlier"}" }) {
                Label(side.first, look.font, look.labelWeight, 20.sp, look.text)
            }
        }
    }
}

/** A time of day in quarter hours. */
@Composable
private fun Time(look: Look, what: String, hhmm: String, h24: Boolean, change: (String) -> Unit) {
    val h = hhmm.substringBefore(':').toIntOrNull() ?: 0
    val m = hhmm.substringAfter(':').toIntOrNull() ?: 0
    val at = h * 60 + m
    fun move(by: Int) {
        val to = (at + by + 1440) % 1440
        change("%02d:%02d".format(java.util.Locale.ROOT, to / 60, to % 60))
    }
    val shown = if (h24) hhmm else "%d:%02d %s".format(java.util.Locale.ROOT, (h + 11) % 12 + 1, m, if (h < 12) "AM" else "PM")
    Stepper(look, shown, what, { move(-15) }) { move(15) }
}

@Composable
private fun Cities(look: Look, theme: String, chosen: List<String>, change: (List<String>) -> Unit) {
    var adding by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf("") }
    val zones = remember { java.time.ZoneId.getAvailableZoneIds().filter { '/' in it && !it.startsWith("Etc/") && !it.startsWith("SystemV/") && ZONE.matches(it) }.sorted().let { CITY_ZONES + it } }
    Column(Modifier.fillMaxWidth().background(Color(look.surface), RoundedCornerShape(look.corner)).padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Label(if (chosen.size >= 6) "World clocks (6 is the most)" else "World clocks", look.font, look.labelWeight, 15.sp, look.text)
        Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            chosen.forEach { zone ->
                Touch({ change(chosen - zone) }, Modifier.height(40.dp).background(Color(look.raised), RoundedCornerShape(look.button)).semantics { contentDescription = "Remove ${city(zone)}" }) {
                    Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Label(city(zone), look.font, look.labelWeight, 13.sp, look.text, oneLine = true)
                        Icon("close", look.muted, "Remove", 12)
                    }
                }
            }
            if (chosen.size < 6) Press(if (adding) "Close" else "Add a city", look, theme) { adding = !adding; search = "" }
        }
        if (adding && chosen.size < 6) {
            BasicTextField(
                search, { search = it }, singleLine = true,
                textStyle = TextStyle(color = Color(look.text), fontSize = 15.sp), cursorBrush = SolidColor(Color(look.accent)),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                modifier = Modifier.fillMaxWidth().border(1.dp, Color(look.raised), RoundedCornerShape(look.button)).padding(horizontal = 12.dp, vertical = 10.dp),
                decorationBox = { field -> if (search.isEmpty()) Label("City or region", look.font, 400, 15.sp, look.muted); field() },
            )
            val found = if (search.isBlank()) emptyList() else zones.filter { it !in chosen && it.replace('_', ' ').contains(search.trim(), ignoreCase = true) }.take(8)
            if (search.isNotBlank() && found.isEmpty()) Label("No city by that name", look.font, 400, 13.sp, look.muted)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                found.forEach { zone ->
                    Press(city(zone), look, theme) { change(chosen + zone); adding = false }
                }
            }
        }
    }
}

/** Each style shown as a small deck in its own colours, so it is picked by sight. */
@Composable
private fun Styles(look: Look, current: String, pick: (String) -> Unit) {
    STYLES.chunked(3).forEach { row ->
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            row.forEach { (id, name) ->
                val own = remember(id) { lookOf(id) }
                val on = id == current
                Touch({ pick(id) }, Modifier.weight(1f).height(160.dp).semantics { selected = on }
                    .background(Color(look.surface), RoundedCornerShape(look.corner))
                    .border(2.dp, if (on) Color(look.accent) else Color.Transparent, RoundedCornerShape(look.corner))) {
                    Column(Modifier.fillMaxSize().padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Deckling(id, own, Modifier.fillMaxWidth().weight(1f))
                        Label(name, look.font, look.labelWeight, 14.sp, if (on) look.accent else look.text, oneLine = true)
                    }
                }
            }
        }
    }
}

@Composable
private fun Deckling(id: String, own: Look, modifier: Modifier) {
    val shape = RoundedCornerShape(own.corner / 3)
    val clock = when (id) { "signal" -> Color(0xFF1B4A3B); "glaze" -> Color(0xFF1F5A45); "glass" -> Color(0xFF3A2A50); else -> Color(own.surface) }
    val tile = when (id) { "signal" -> Color(0xFF6E2B20); "glaze" -> Color(0xFF9A4224); else -> Color(own.surface) }
    Row(modifier.background(Color(own.bg), RoundedCornerShape(8.dp)).padding(6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Box(Modifier.weight(3f).fillMaxHeight().background(clock, shape), contentAlignment = Alignment.Center) {
            Label("12:30", own.numbers, own.clockWeight, 24.sp, own.text, oneLine = true)
        }
        Column(Modifier.weight(2f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Box(Modifier.weight(1f).fillMaxWidth().background(tile, shape).padding(6.dp)) { Box(Modifier.size(7.dp).background(Color(own.accent), shape)) }
            Box(Modifier.weight(1f).fillMaxWidth().background(Color(own.surface), shape).padding(6.dp), contentAlignment = Alignment.CenterStart) {
                Box(Modifier.fillMaxWidth(.7f).height(5.dp).background(Color(own.accent), shape))
            }
        }
    }
}
