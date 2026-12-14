package app.phonedeck

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONObject

/** Every page as a small map of where its widgets sit. The panel names them (App.tsx); a press asks it to turn there. */
@Composable
fun NativePages(data: JSONObject, ask: (String) -> Unit) {
    val theme = data.optString("theme", "graphite")
    val look = remember(theme) { lookOf(theme) }
    val list = data.optJSONArray("pages")
    val pages = (0 until (list?.length() ?: 0)).mapNotNull { list?.optJSONObject(it) }
    val here = data.optString("page")
    // opens on the row with the page that is showing
    val grid = rememberLazyGridState(pages.indexOfFirst { it.optString("id") == here }.coerceAtLeast(0))
    BackHandler { ask("overview-closed") }
    Column(
        Modifier.fillMaxSize().background(Color(look.bg))
            .pointerInput(Unit) { awaitPointerEventScope { while (true) { awaitPointerEvent() } } }
            .padding(start = 56.dp, end = 24.dp, top = 16.dp),
    ) {
        Row(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Label("Pages", look.font, look.labelWeight, 22.sp, look.text, Modifier.weight(1f))
            Press("Close", look, theme) { ask("overview-closed") }
        }
        LazyVerticalGrid(
            GridCells.Fixed(4), Modifier.fillMaxSize(), grid, contentPadding = PaddingValues(bottom = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            itemsIndexed(pages, key = { _, p -> p.optString("id") }) { _, p ->
                val id = p.optString("id")
                val on = id == here
                val shape = RoundedCornerShape(look.corner)
                Column(
                    Modifier.height(132.dp).background(Color(look.surface), shape).border(2.dp, if (on) Color(look.accent) else Color.Transparent, shape)
                        .semantics { selected = on }
                        .clickable(remember { MutableInteractionSource() }, indication = null, role = Role.Button) { ask("page:$id") }
                        .padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    val tiles = p.optJSONArray("tiles")
                    val slots = remember(tiles.toString()) {
                        pack((0 until (tiles?.length() ?: 0)).mapNotNull { tiles?.optJSONArray(it) }.mapIndexed { i, t -> Placed("$i", null, t.optInt(0), t.optInt(1), x = if (t.length() > 3) t.optInt(2) else null, y = if (t.length() > 3) t.optInt(3) else null) })
                    }
                    BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                        val gap = 3.dp
                        val rows = maxOf(4, slots.maxOfOrNull { it.row + it.rows } ?: 4)
                        val cw = (maxWidth - gap * 7) / 8
                        val ch = (maxHeight - gap * (rows - 1)) / rows
                        slots.forEach { s ->
                            Box(Modifier.offset((cw + gap) * s.col, (ch + gap) * s.row).size(cw * s.cols + gap * (s.cols - 1), ch * s.rows + gap * (s.rows - 1))
                                .background(Color(if (on) look.accent else look.raised), RoundedCornerShape(look.corner / 4)))
                        }
                        // the game and screen pages have no widgets to map
                        if (slots.isEmpty()) Box(Modifier.fillMaxSize().background(Color(look.raised), RoundedCornerShape(look.corner / 4)), contentAlignment = Alignment.Center) {
                            Icon(if (id == "screen") "monitor" else "games", look.muted, p.optString("title"), 24)
                        }
                    }
                    Label(p.optString("title"), look.font, look.labelWeight, 13.sp, if (on) look.accent else look.text, oneLine = true)
                }
            }
        }
    }
}

/** The first run: how to find the code on the PC, the scanner, and a key typed by hand for when scanning can't be used. */
@Composable
fun NativePair(data: JSONObject, scan: () -> Unit, ask: (String) -> Unit) {
    val theme = data.optString("theme", "graphite")
    val look = remember(theme) { lookOf(theme) }
    var byHand by remember { mutableStateOf(false) }
    var key by remember { mutableStateOf("") }
    Row(
        Modifier.fillMaxSize().background(Color(look.bg))
            .pointerInput(Unit) { awaitPointerEventScope { while (true) { awaitPointerEvent() } } }
            .imePadding().padding(horizontal = 56.dp, vertical = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(48.dp), verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Label("Pair this phone", look.font, look.labelWeight, 32.sp, look.text)
            Label("On the PC, open Phone Deck Settings, then Settings › With a USB cable", look.font, 400, 16.sp, look.data)
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Press("Scan pairing code", look, theme, Modifier.fillMaxWidth(), primary = true, onClick = scan)
            Press("Paste a key instead", look, theme, Modifier.fillMaxWidth(), quiet = true) { byHand = !byHand }
            if (byHand) Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                BasicTextField(
                    key, { key = it.trim() }, singleLine = true,
                    textStyle = TextStyle(color = Color(look.text), fontSize = 15.sp), cursorBrush = SolidColor(Color(look.accent)),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false),
                    modifier = Modifier.weight(1f).border(1.dp, Color(look.raised), RoundedCornerShape(look.button)).padding(horizontal = 12.dp, vertical = 14.dp),
                    decorationBox = { field -> if (key.isEmpty()) Label("Device key", look.font, 400, 15.sp, look.muted); field() },
                )
                Press("Pair", look, theme, enabled = key.isNotEmpty()) { ask("key:$key") }
            }
        }
    }
}

/** Nothing to show yet: still connecting, or the PC no longer accepts this phone, which only pairing again can mend. */
@Composable
fun NativeNotice(data: JSONObject, scan: () -> Unit, ask: (String) -> Unit) {
    val theme = data.optString("theme", "graphite")
    val look = remember(theme) { lookOf(theme) }
    val again = data.optBoolean("again")
    // over Wi-Fi there is no pairing screen to go back to: a new Wi-Fi code is scanned from here
    val lost = again || data.optBoolean("scan")
    Column(
        Modifier.fillMaxSize().background(Color(look.bg))
            .pointerInput(Unit) { awaitPointerEventScope { while (true) { awaitPointerEvent() } } }
            .padding(horizontal = 56.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp, Alignment.CenterVertically), horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Label(data.optString("text"), look.font, look.labelWeight, if (lost) 24.sp else 18.sp, if (lost) look.text else look.data)
        if (again) Press("Pair again", look, theme, primary = true) { ask("unpair") }
        if (data.optBoolean("scan")) {
            Label("Plug in the USB cable, then scan a new Wi-Fi code from Phone Deck Settings on the PC", look.font, 400, 16.sp, look.data)
            Press("Scan pairing code", look, theme, primary = true, onClick = scan)
        }
    }
}
