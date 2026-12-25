@file:OptIn(androidx.compose.ui.text.ExperimentalTextApi::class, androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package app.phonedeck

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.text.format.DateUtils
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.min
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.random.Random

/** What the screen shows while the PC can't be reached. Everything here is already on the phone. */
data class AwayState(
    val kind: String = "away", // "away", "waking" or "problem": the colour of the lamp
    val text: String = "",
    val canWake: Boolean = false,
    val theme: String = "graphite",
    val clock24: Boolean = false,
    val nightOn: Boolean = false,
    val nightStart: String = "",
    val nightEnd: String = "",
    val nightLevel: Float = .4f,
    val lastOk: Long = 0L,
    val canUseWifi: Boolean = false, // on the cable, with a Wi-Fi setup kept from before
)

class AwayActions(val wake: () -> Unit, val retry: () -> Unit, val scan: () -> Unit, val useUsb: () -> Unit, val useWifi: () -> Unit)

/** One style's colours, lettering and corners: the panel's own tokens (panel/src/themes.css, art-*.css). */
data class Look(
    val bg: Long, val surface: Long, val raised: Long, val text: Long, val muted: Long, val data: Long,
    val accent: Long, val accentSolid: Long, val onAccent: Long, val warn: Long,
    val corner: Dp, val button: Dp, val font: FontFamily, val numbers: FontFamily, val clockWeight: Int, val labelWeight: Int,
)

private fun family(res: Int, vararg weights: Int) = FontFamily(weights.map { Font(res, FontWeight(it), variationSettings = FontVariation.Settings(FontVariation.weight(it))) })

fun lookOf(theme: String): Look = when (theme) {
    "glaze" -> family(R.font.bricolage, 300, 600).let { Look(0xFF0F1311, 0xFF1C2220, 0xFF2D3833, 0xFFF1EEE5, 0xFFAAB1AA, 0xFFD2D6CE, 0xFFD1AD62, 0xFF785624, 0xFFFFFFFF, 0xFFD9AC63, 14.dp, 10.dp, it, it, 300, 600) }
    "matrix" -> Look(0xFF000000, 0xFF121212, 0xFF232323, 0xFFF2F2F2, 0xFFA0A0A0, 0xFFD2D2D2, 0xFFC42C32, 0xFFF2F2F2, 0xFF000000, 0xFFDBBF77, 0.dp, 24.dp, family(R.font.onest, 500), family(R.font.doto, 700), 700, 500)
    "midnight" -> Look(0xFF06080B, 0xFF101317, 0xFF1D2228, 0xFFEEF2F6, 0xFF98A2B1, 0xFFC9D1DC, 0xFF2DD4BF, 0xFF0F766E, 0xFFFFFFFF, 0xFFFBBF24, 18.dp, 12.dp, FontFamily.Default, FontFamily.Default, 200, 600)
    "glass" -> Look(0xFF0B0B10, 0xFF1D1C24, 0x1FFFFFFF, 0xFFF5F5F7, 0xFFA1A1AA, 0xFFD4D4D8, 0xFFFF9F0A, 0xFFB45F06, 0xFFFFFFFF, 0xFFFFD60A, 22.dp, 24.dp, family(R.font.manrope, 600), family(R.font.manrope, 300), 300, 600)
    "signal" -> Look(0xFF0D0C0E, 0xFF18171A, 0xFF2E2B31, 0xFFEFECE6, 0xFFA8A4A6, 0xFFD3CFCA, 0xFFF58A63, 0xFFF58A63, 0xFF151018, 0xFFF2C14B, 12.dp, 8.dp, family(R.font.manrope, 700), family(R.font.orbitron, 800), 800, 700)
    else -> family(R.font.archivo, 300, 500, 600).let { Look(0xFF100F0E, 0xFF221F1C, 0xFF35312C, 0xFFF3EEE6, 0xFFA8A094, 0xFFCFC7BA, 0xFFDF7F3A, 0xFFAA5024, 0xFFFFFFFF, 0xFFF2C14B, 20.dp, 12.dp, it, it, 300, 500) }
}

private fun minutesOf(hhmm: String): Int? = Regex("^(\\d{1,2}):(\\d{2})$").find(hhmm)?.let { it.groupValues[1].toInt() * 60 + it.groupValues[2].toInt() }

private fun inNight(s: AwayState, now: Long): Boolean {
    if (!s.nightOn) return false
    val a = minutesOf(s.nightStart) ?: return false
    val b = minutesOf(s.nightEnd) ?: return false
    if (a == b) return false
    val c = Calendar.getInstance().apply { timeInMillis = now }
    val t = c.get(Calendar.HOUR_OF_DAY) * 60 + c.get(Calendar.MINUTE)
    return if (a < b) t in a until b else t >= a || t < b
}

private fun format(pattern: String, at: Long) = SimpleDateFormat(pattern, Locale.getDefault()).format(Date(at))

private fun batteryText(context: Context): String? {
    val b: Intent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return null
    val level = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
    val scale = b.getIntExtra(BatteryManager.EXTRA_SCALE, 0)
    if (level < 0 || scale <= 0) return null
    return "Phone ${level * 100 / scale}%" + if (b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0) ", charging" else ""
}

/** A desk clock first, then one plain line about the PC and one main action. */
@Composable
fun AwayScreen(s: AwayState, visible: Boolean, actions: AwayActions) {
    val look = remember(s.theme) { lookOf(s.theme) }
    val context = LocalContext.current
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var wakeUntil by remember { mutableLongStateOf(0L) }
    var help by remember { mutableStateOf(false) }
    var drift by remember { mutableStateOf(0 to 0) }
    LaunchedEffect(visible) {
        // a still screen for hours: everything moves a few pixels each minute, too little to notice
        var minute = 0L
        while (visible) {
            now = System.currentTimeMillis()
            if (now / 60_000 != minute) { minute = now / 60_000; drift = Random.nextInt(-6, 7) to Random.nextInt(-6, 7) }
            delay(1000 - now % 1000)
        }
    }
    val night = inNight(s, now) && now > wakeUntil && !help
    val time = format(if (s.clock24) "HH:mm" else "h:mm", now)

    BoxWithConstraints(
        Modifier.fillMaxSize().background(Color(look.bg)).sheen(s.theme)
            // any touch on the lit screen keeps it lit for half a minute
            .pointerInput(night) { if (!night) awaitPointerEventScope { while (true) { awaitPointerEvent(PointerEventPass.Initial); wakeUntil = System.currentTimeMillis() + 30_000 } } },
    ) {
        val height = maxHeight
        val side = maxOf(300.dp, maxWidth * .42f)
        Row(Modifier.fillMaxSize().offset(drift.first.dp, drift.second.dp).padding(horizontal = 40.dp, vertical = 28.dp), horizontalArrangement = Arrangement.spacedBy(32.dp), verticalAlignment = Alignment.Bottom) {
            BoxWithConstraints(Modifier.weight(1f).fillMaxHeight(), contentAlignment = Alignment.CenterStart) {
                // as large as the room allows; the squared and dotted faces are wider than the rest
                val wide = s.theme == "signal" || s.theme == "matrix"
                val size = max(48.dp, min(min(height * if (wide) .36f else .44f, maxWidth * if (wide) .22f else .3f), 240.dp))
                Column {
                    Row {
                        Label(time, look.numbers, look.clockWeight, size.fixed(), look.text, Modifier.alignByBaseline())
                        if (!s.clock24) Label(format("a", now), look.font, look.labelWeight, (size * .2f).fixed(), look.muted, Modifier.padding(start = 8.dp).alignByBaseline())
                    }
                    // the battery moves to its own line, whole, when the date leaves no room for it
                    FlowRow(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(20.dp)) {
                        Label(DateUtils.formatDateTime(context, now, DateUtils.FORMAT_SHOW_WEEKDAY or DateUtils.FORMAT_SHOW_DATE or DateUtils.FORMAT_NO_YEAR), look.font, 400, 20.sp, look.data)
                        remember(now / 15_000) { batteryText(context) }?.let { Label(it, look.font, 400, 20.sp, look.muted) }
                    }
                }
            }
            Column(Modifier.width(side).padding(bottom = 4.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    val lamp = when (s.kind) { "waking" -> look.accent; "problem" -> look.warn; else -> look.muted }
                    Box(Modifier.padding(top = 7.dp).size(10.dp).background(Color(lamp), if (s.theme == "matrix" || s.theme == "signal") RoundedCornerShape(1.dp) else CircleShape))
                    Label(s.text.ifEmpty { "The PC is asleep, off or out of reach." }, look.font, look.labelWeight, 18.sp, look.text)
                }
                val since = when {
                    s.kind == "problem" -> null
                    s.lastOk == 0L -> "Keeps checking by itself"
                    else -> {
                        val t = format(if (s.clock24) "HH:mm" else "h:mm a", s.lastOk)
                        "Last connected ${if (DateUtils.isToday(s.lastOk)) t else format("EEE", s.lastOk) + " " + t} · keeps checking"
                    }
                }
                since?.let { Label(it, look.font, 400, 14.sp, look.muted, Modifier.padding(start = 22.dp, top = 6.dp)) }
                Row(Modifier.padding(top = 20.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    // the main action is the one most likely to help: waking the PC when it can be woken
                    if (s.canWake) Press("Wake the PC", look, s.theme, primary = true, enabled = s.kind != "waking", onClick = actions.wake)
                    Press("Try again", look, s.theme, primary = !s.canWake, onClick = actions.retry)
                }
                Press("Connection help", look, s.theme, quiet = true, modifier = Modifier.padding(top = 8.dp).offset(x = (-12).dp)) { help = true }
            }
        }

        if (help) {
            Box(Modifier.fillMaxSize().background(Color(0x99000000)).tap { help = false }, contentAlignment = Alignment.Center) {
                Column(Modifier.widthIn(max = 620.dp).padding(16.dp).background(Color(look.surface), RoundedCornerShape(look.corner)).tap { }.padding(24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Label("Connection help", look.font, 600, 19.sp, look.text)
                    Choice("Scan pairing code", "When Settings on the PC shows a QR code, for a new PC or a new Wi-Fi setup.", look, s.theme) { help = false; actions.scan() }
                    if (s.canUseWifi) Choice("Use Wi-Fi", "Go back to the Wi-Fi setup this phone already has.", look, s.theme) { help = false; actions.useWifi() }
                    else Choice("Use USB", "Go back to the cable. A Wi-Fi setup is kept for later.", look, s.theme) { help = false; actions.useUsb() }
                    Label("Over USB: USB debugging on, Phone Deck running on the PC. Over Wi-Fi: both on the same network.", look.font, 400, 14.sp, look.muted)
                    Press("Close", look, s.theme, modifier = Modifier.align(Alignment.End)) { help = false }
                }
            }
        }

        // overnight: black with a grey clock; a tap brings the screen back, and is used up doing it
        if (night) {
            Box(Modifier.fillMaxSize().background(Color.Black).tap { wakeUntil = System.currentTimeMillis() + 30_000 }, contentAlignment = Alignment.Center) {
                val shade = s.nightLevel.coerceIn(.15f, 1f)
                Label(time, look.numbers, look.clockWeight, min(height * .3f, 170.dp).fixed(), 0L, Modifier.offset(drift.first.dp, drift.second.dp), Color(shade, shade, shade))
            }
        }
    }
}

private fun max(a: Dp, b: Dp) = if (a > b) a else b

/** A clock sized to the screen must not also grow with the phone's font size setting. */
@Composable
private fun Dp.fixed(): TextUnit = with(LocalDensity.current) { this@fixed.toSp() }

@Composable
fun Label(text: String, font: FontFamily, weight: Int, size: TextUnit, color: Long, modifier: Modifier = Modifier, exact: Color? = null, oneLine: Boolean = false) {
    BasicText(
        text, modifier, TextStyle(color = exact ?: Color(color), fontFamily = font, fontWeight = FontWeight(weight), fontSize = size, fontFeatureSettings = "tnum"),
        overflow = TextOverflow.Ellipsis, maxLines = if (oneLine) 1 else Int.MAX_VALUE,
    )
}

/** A touch target with no ripple: the press is shown by the shape itself, where it matters. */
@Composable
private fun Modifier.tap(onClick: () -> Unit): Modifier = clickable(remember { MutableInteractionSource() }, indication = null, onClick = onClick)

@Composable
fun Press(label: String, look: Look, theme: String, modifier: Modifier = Modifier, primary: Boolean = false, quiet: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) .97f else 1f, label = "press")
    val shape = RoundedCornerShape(look.button)
    val outlined = theme == "matrix" && !primary && !quiet
    val fill = when { quiet || outlined -> Color.Transparent; primary -> Color(look.accentSolid); else -> Color(look.raised) }
    Box(
        modifier.scale(scale).alpha(if (enabled) 1f else .5f).heightIn(min = 48.dp).background(fill, shape)
            .then(if (outlined) Modifier.border(1.dp, Color(0x8CF2F2F2), shape) else Modifier)
            .clickable(source, indication = null, enabled = enabled, onClick = onClick)
            .padding(horizontal = if (quiet) 12.dp else 20.dp),
        contentAlignment = Alignment.Center,
    ) {
        Label(label, look.font, look.labelWeight, 16.sp, if (primary) look.onAccent else if (quiet) look.data else look.text)
    }
}

@Composable
private fun Choice(action: String, why: String, look: Look, theme: String, onClick: () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
        Press(action, look, theme, Modifier.width(200.dp), onClick = onClick)
        Label(why, look.font, 400, 14.sp, look.data, Modifier.weight(1f))
    }
}

/** What some styles paint behind everything. Still pictures, so they cost nothing between frames. */
private fun Modifier.sheen(theme: String): Modifier = drawBehind {
    fun glow(x: Float, y: Float, r: Float, color: Long) {
        val centre = Offset(size.width * x, size.height * y)
        drawCircle(Brush.radialGradient(listOf(Color(color), Color.Transparent), centre, size.width * r), size.width * r, centre)
    }
    when (theme) {
        "glass" -> { glow(.12f, .18f, .4f, 0x8C5E348C); glow(.88f, .12f, .38f, 0x8C1C4078); glow(.7f, .95f, .34f, 0x52AA5218) }
        "midnight" -> glow(.78f, .3f, .45f, 0x142DD4BF)
        "matrix" -> {
            val step = 14.dp.toPx()
            var y = step / 2
            while (y < size.height) {
                var x = step / 2
                while (x < size.width) { drawCircle(Color(0x14FFFFFF), 1.dp.toPx(), Offset(x, y)); x += step }
                y += step
            }
        }
    }
}
