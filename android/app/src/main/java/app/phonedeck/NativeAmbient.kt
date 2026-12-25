package app.phonedeck

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Paint
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import android.provider.Settings
import androidx.compose.runtime.*
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

/**
 * Signal's motion: blocks and dots moved in steps like a small screen, one picture per widget, about what it shows.
 * Time advances ten times a second and only the drawing reads it, so nothing is laid out again. Each picture is drawn
 * inside the room its widget has to spare (anchored bottom right) and draws nothing when that room is too small.
 */
internal fun Modifier.ambient(kind: String?, deck: Deck, level: Int? = null, charging: Boolean = false): Modifier = if (kind == null) this else composed {
    val tick by rememberTick(deck)
    clipToBounds().drawBehind {
        val u = 1.dp.toPx()
        val t = tick
        val part = (level ?: 50).coerceIn(0, 100) / 100f
        // Dot Matrix and Frosted Glass are all but colourless; the others draw in the tile's own accent
        val ink = Color(when (deck.theme) { "matrix" -> deck.look.data; "glass" -> deck.look.text; else -> deck.look.accent })
        finished(deck.theme, t) { when (kind) {
            "seconds" -> seconds(t, if (deck.signal) Color(0xFF5FAE91) else ink, u)
            "packets" -> packets(t, ink, u)
            "eq" -> equaliser(t / 10f, ink, level ?: 50)
            else -> {
                val side = minOf(size.width, size.height, 120 * u)
                if (side < 14 * u) return@finished
                val p = Pen(this, ink, side, Offset(size.width - side, size.height - side))
                when (kind) {
                    "chip" -> p.chip(t, part)
                    "cells" -> cells(t, ink, part, u)
                    "fan" -> p.fan(t, part)
                    "phone" -> p.phone(t, part, charging)
                    "battery" -> p.battery(t, part, charging)
                    "platter" -> p.platter(t, part)
                    "drives" -> p.drives(t)
                    "pulse" -> pulse(t, ink, u)
                    "wifi" -> p.wifi(t, part)
                    "race" -> p.race(t)
                    "pile" -> p.pile(t)
                    "pingpong" -> pingpong(t, ink, u)
                    "crates" -> p.crates(t)
                    "equalizer" -> p.equalizer(t)
                    "vinyl" -> p.vinyl(t)
                    "waves" -> p.waves(t)
                    "hush" -> p.hush(t)
                    "voice" -> p.voice(t)
                    "steam" -> p.steam(t)
                    "pad" -> p.pad(t)
                    "buddies" -> p.buddies(t)
                    "viewfinder" -> p.viewfinder(t)
                    "iris" -> p.iris(t, false)
                    "shut" -> p.iris(t, true)
                    "tomato" -> p.tomato(t)
                    "dial" -> p.dial(t)
                    "sweep" -> p.sweep(t)
                    "pencil" -> p.pencil(t)
                    "ticks" -> p.ticks(t)
                    "tally" -> p.tally(t)
                    "sunny" -> p.sunny(t)
                    "cloud" -> p.cloud(t)
                    "rain", "storm" -> p.rain(t, kind == "storm")
                    "snow" -> p.snow(t)
                    "fog" -> p.fog(t)
                    "week" -> p.week(t)
                    "air" -> p.air(t)
                    "bell" -> p.bell(t)
                    "globe" -> p.globe(t)
                    "type" -> p.type(t)
                    "coins" -> p.coins(t)
                    "candles" -> p.candles(t)
                    "mail" -> p.mail(t)
                    "inbox" -> p.inbox(t)
                    "ring" -> p.ring(t)
                    "hourglass" -> p.hourglass(t)
                    "mosque" -> p.mosque(t)
                }
            }
        } }
    }
}

/**
 * The same picture in each style's material. Signal draws it as it is; Graphite keeps it quiet; Glazed Tile cuts it into
 * small tiles with grout between; Dot Matrix shows it through a grid of LEDs; Midnight lets it fade up from the floor;
 * Frosted Glass frosts it and passes a glint across now and then.
 */
private fun DrawScope.finished(theme: String, t: Int, art: DrawScope.() -> Unit) {
    if (theme == "signal") return art()
    val u = 1.dp.toPx()
    val bounds = Rect(Offset.Zero, size)
    val strength = when (theme) { "graphite" -> .8f; "glass" -> .68f; else -> 1f }
    drawIntoCanvas { canvas ->
        canvas.saveLayer(bounds, Paint().apply { alpha = strength })
        art()
        when (theme) {
            "glaze" -> {
                val pitch = 9 * u
                var x = size.width % pitch
                while (x < size.width) { drawLine(Color.Black, Offset(x, 0f), Offset(x, size.height), 1.5f * u, blendMode = BlendMode.Clear); x += pitch }
                var y = size.height % pitch
                while (y < size.height) { drawLine(Color.Black, Offset(0f, y), Offset(size.width, y), 1.5f * u, blendMode = BlendMode.Clear); y += pitch }
            }
            "matrix" -> {
                val pitch = 4 * u
                canvas.saveLayer(bounds, Paint().apply { blendMode = BlendMode.DstIn })
                val dots = PathEffect.dashPathEffect(floatArrayOf(.1f, pitch - .1f))
                var y = pitch / 2
                while (y < size.height) { drawLine(Color.Black, Offset(pitch / 2, y), Offset(size.width, y), 3 * u, StrokeCap.Round, dots); y += pitch }
                canvas.restore()
            }
            "midnight" -> drawRect(Brush.verticalGradient(listOf(Color.Black.copy(alpha = .25f), Color.Black)), blendMode = BlendMode.DstIn)
            "glass" -> {
                val at = (t % 40) / 40f * (size.width * 2) - size.width * .5f
                drawRect(Brush.linearGradient(listOf(Color.Transparent, Color.White, Color.Transparent), Offset(at - 30 * u, 0f), Offset(at + 30 * u, 30 * u)), blendMode = BlendMode.SrcAtop)
            }
        }
        canvas.restore()
    }
}

/** Draws in a square of the spare room, in fractions of its side. */
private class Pen(val scope: DrawScope, val ink: Color, val side: Float, val at: Offset) {
    fun point(x: Float, y: Float) = Offset(at.x + x * side, at.y + y * side)
    fun block(x: Float, y: Float, w: Float, h: Float, alpha: Float) = scope.drawRect(ink.copy(alpha = alpha), point(x, y), Size(w * side, h * side))
    fun frame(x: Float, y: Float, w: Float, h: Float, alpha: Float) = scope.drawRect(ink.copy(alpha = alpha), point(x, y), Size(w * side, h * side), style = Stroke(maxOf(1.5f, side * .02f)))

    /** a processor: signals run round its pins, faster the busier it is */
    fun chip(t: Int, load: Float) {
        frame(.22f, .22f, .56f, .56f, .6f)
        block(.36f, .36f, .28f, .28f, if (t / (if (load > .5f) 2 else 5) % 2 == 0) .65f else .3f)
        val on = (t * (.4f + load)).toInt() % 16
        for (i in 0 until 4) {
            val a = .29f + i * .12f
            block(a, .08f, .05f, .12f, if (on == i) .9f else .25f)
            block(.8f, a, .12f, .05f, if (on == 4 + i) .9f else .25f)
            block(.66f - i * .12f, .8f, .05f, .12f, if (on == 8 + i) .9f else .25f)
            block(.08f, .66f - i * .12f, .12f, .05f, if (on == 12 + i) .9f else .25f)
        }
    }

    /** a graphics card's fan, turning faster under load */
    fun fan(t: Int, load: Float) {
        val centre = point(.5f, .5f)
        scope.drawCircle(ink.copy(alpha = .35f), side * .46f, centre, style = Stroke(maxOf(1.5f, side * .025f)))
        scope.rotate(t * (9f + 30f * load) % 360f, centre) {
            for (blade in 0 until 5) rotate(blade * 72f, centre) {
                block(.53f, .36f, .12f, .11f, .6f)
                block(.62f, .27f, .13f, .11f, .45f)
                block(.66f, .18f, .09f, .09f, .3f)
            }
        }
        scope.drawCircle(ink.copy(alpha = .8f), side * .08f, centre)
    }

    /** a phone filling with charge */
    fun phone(t: Int, charge: Float, charging: Boolean) {
        frame(.46f, .04f, .5f, .92f, .6f)
        block(.64f, .08f, .14f, .03f, .6f)
        val lit = Math.ceil(charge * 7.0).toInt()
        val climbing = if (charging) t / 3 % 9 else -1
        for (i in 0 until 7) block(.52f, .8f - i * .1f, .38f, .07f, if (climbing == i) .9f else if (i < lit) .45f else .12f)
    }

    /** the PC's battery on its side; the last cell blinks while it runs down, a bolt of light fills it while charging */
    fun battery(t: Int, charge: Float, charging: Boolean) {
        frame(.02f, .34f, .9f, .44f, .6f)
        block(.93f, .48f, .06f, .16f, .6f)
        val lit = Math.ceil(charge * 6.0).toInt()
        for (i in 0 until 6) {
            val alpha = if (charging && i == t / 3 % 6) .95f else if (i >= lit) .12f else if (!charging && i == lit - 1 && t / 6 % 2 == 0) .2f else .55f
            block(.07f + i * .137f, .4f, .11f, .32f, alpha)
        }
    }

    /** a spinning disk, as much of it written as the drive is full, and its read arm stepping across */
    fun platter(t: Int, used: Float) {
        val centre = point(.46f, .52f)
        val ring = Stroke(side * .1f)
        val box = Size(side * .6f, side * .6f)
        val corner = Offset(centre.x - side * .3f, centre.y - side * .3f)
        scope.drawArc(ink.copy(alpha = .14f), 0f, 360f, false, corner, box, style = ring)
        scope.drawArc(ink.copy(alpha = .4f), -90f, 360f * used, false, corner, box, style = ring)
        for (i in 0 until 3) scope.drawArc(ink.copy(alpha = .9f), t * 24f % 360f + i * 120f, 14f, false, corner, box, style = ring)
        scope.drawCircle(ink.copy(alpha = .7f), side * .07f, centre)
        val reach = floatArrayOf(0f, .06f, .12f, .05f, .15f, .09f)[t / 4 % 6]
        scope.drawLine(ink.copy(alpha = .8f), point(.94f, .9f), point(.66f - reach, .68f - reach), side * .035f)
        block(.9f, .86f, .08f, .08f, .8f)
    }

    /** a stack of drives, their lamps flickering */
    fun drives(t: Int) {
        for (i in 0 until 3) {
            val y = .22f + i * .26f
            frame(.08f, y, .88f, .2f, .45f)
            block(.16f, y + .08f, .34f, .04f, .3f)
            for (lamp in 0 until 2) block(.7f + lamp * .11f, y + .07f, .06f, .06f, if ((t + i * 7 + lamp * 3) * 13 % 17 < 6) .95f else .18f)
        }
    }

    /** signal leaving an antenna, arc by arc, as far as the signal is strong */
    fun wifi(t: Int, strength: Float) {
        val foot = point(.5f, .86f)
        val reach = Math.ceil(strength * 3.0).toInt()
        scope.drawCircle(ink.copy(alpha = .9f), side * .06f, foot)
        for (i in 1..3) {
            val r = side * .23f * i
            val alpha = if (i > reach) .12f else if (t / 3 % 5 >= i) .8f else .22f
            scope.drawArc(ink.copy(alpha = alpha), 225f, 90f, false, Offset(foot.x - r, foot.y - r), Size(r * 2, r * 2), style = Stroke(side * .09f))
        }
    }

    /** runners changing places: the busiest programs */
    fun race(t: Int) {
        val runs = arrayOf(floatArrayOf(.9f, .5f, .7f), floatArrayOf(.65f, .85f, .45f), floatArrayOf(.5f, .6f, .95f), floatArrayOf(.8f, .4f, .6f))
        for (lane in 0 until 3) {
            val y = .3f + lane * .24f
            val length = runs[t / 5 % runs.size][lane]
            val cells = (length * 8).toInt()
            for (i in 0 until 8) block(.02f + i * .122f, y, .09f, .14f, if (i >= cells) .1f else if (i == cells - 1) .95f else .4f)
        }
    }

    /** blocks dropping onto a pile: what is holding the memory */
    fun pile(t: Int) {
        val placed = t / 4 % 11
        for (i in 0 until minOf(placed, 9)) block(.18f + i % 3 * .24f, .78f - i / 3 * .24f, .2f, .2f, .3f + i / 3 * .12f)
        if (placed < 9) {
            val land = .78f - placed / 3 * .24f
            block(.18f + placed % 3 * .24f, land * (t % 4 + 1) / 4f, .2f, .2f, .9f)
        }
    }

    private fun dot(x: Float, y: Float, r: Float, alpha: Float) = scope.drawCircle(ink.copy(alpha = alpha), r * side, point(x, y))
    private fun line(x1: Float, y1: Float, x2: Float, y2: Float, alpha: Float, thick: Float = .05f) = scope.drawLine(ink.copy(alpha = alpha), point(x1, y1), point(x2, y2), thick * side)
    private fun puff(x: Float, y: Float, alpha: Float) { block(x + .1f, y, .3f, .14f, alpha); block(x, y + .14f, .56f, .16f, alpha) }

    fun sunny(t: Int) {
        dot(.5f, .5f, .18f, .85f)
        for (i in 0 until 8) {
            val a = i * Math.PI / 4
            val c = kotlin.math.cos(a).toFloat()
            val s = kotlin.math.sin(a).toFloat()
            val reach = if ((t / 4 + i) % 2 == 0) .46f else .38f
            line(.5f + c * .27f, .5f + s * .27f, .5f + c * reach, .5f + s * reach, .7f)
        }
    }

    fun cloud(t: Int) {
        puff(.04f + t / 3 % 8 * .03f, .2f, .7f)
        puff(.42f - t / 4 % 8 * .025f, .56f, .4f)
    }

    fun rain(t: Int, thunder: Boolean) {
        puff(.22f, .08f, .7f)
        for (i in 0 until 5) block(.2f + i * .14f, .46f + (t + i * 3) % 7 * .07f, .04f, .09f, .7f)
        if (thunder && t % 30 < 3) { line(.56f, .4f, .42f, .66f, 1f); line(.42f, .66f, .56f, .66f, 1f); line(.56f, .66f, .4f, .96f, 1f) }
    }

    fun snow(t: Int) {
        puff(.22f, .08f, .7f)
        for (i in 0 until 6) block(.16f + i * .13f + ((t / 4 + i) % 2) * .03f, .46f + (t / 2 + i * 3) % 8 * .065f, .06f, .06f, .8f)
    }

    fun fog(t: Int) {
        for (i in 0 until 5) block(.06f + (if (i % 2 == 0) t / 3 % 6 else 5 - t / 3 % 6) * .03f, .2f + i * .15f, .72f, .06f, .55f - i * .06f)
    }

    /** seven days lighting one after another */
    fun week(t: Int) {
        for (i in 0 until 7) block(.02f + i * .14f, .4f, .11f, .3f, if (t / 4 % 7 == i) .9f else .2f)
    }

    /** motes drifting up in the air */
    fun air(t: Int) {
        for (i in 0 until 14) {
            val y = 1f - ((t / 2 + i * 11) % 20) / 20f
            block((i * 29 % 90) / 100f + ((t / 6 + i) % 2) * .04f, y * .9f, .06f, .06f, .25f + y * .6f)
        }
    }

    /** a bell that rings now and then */
    fun bell(t: Int) {
        val swing = if (t % 30 < 12) floatArrayOf(0f, 12f, 0f, -12f)[t % 4] else 0f
        scope.rotate(swing, point(.5f, .12f)) {
            block(.46f, .1f, .08f, .08f, .8f)
            block(.34f, .2f, .32f, .12f, .7f)
            block(.28f, .32f, .44f, .34f, .7f)
            block(.18f, .66f, .64f, .1f, .85f)
            block(.43f, .8f, .14f, .1f, .9f)
        }
    }

    /** a globe turning: its meridians pass across */
    fun globe(t: Int) {
        val c = point(.5f, .5f)
        val r = side * .44f
        val pen = Stroke(side * .025f)
        scope.drawCircle(ink.copy(alpha = .7f), r, c, style = pen)
        line(.06f, .5f, .94f, .5f, .35f, .025f)
        for (i in 0 until 3) {
            val w = r * 2 * kotlin.math.abs(kotlin.math.cos((t / 24.0 + i / 3.0) * Math.PI)).toFloat()
            scope.drawOval(ink.copy(alpha = .45f), Offset(c.x - w / 2, c.y - r), Size(w, r * 2), style = pen)
        }
    }

    /** headlines being typed */
    fun type(t: Int) {
        val long = intArrayOf(9, 7, 8, 5)
        var typed = t % (long.sum() + 10)
        for (row in 0 until 4) {
            val n = typed.coerceIn(0, long[row])
            for (i in 0 until n) block(.04f + i * .1f, .2f + row * .19f, .08f, .09f, .55f)
            if (typed in 0 until long[row] && t / 3 % 2 == 0) block(.04f + n * .1f, .2f + row * .19f, .08f, .09f, 1f)
            typed -= long[row]
        }
    }

    /** a coin flipping over a stack */
    fun coins(t: Int) {
        for (i in 0 until 4) block(.24f, .84f - i * .1f, .52f, .07f, .35f + i * .08f)
        val w = .4f * kotlin.math.abs(kotlin.math.cos(t / 12.0 * Math.PI)).toFloat() + .04f
        val y = .22f - .1f * kotlin.math.abs(kotlin.math.sin(t / 12.0 * Math.PI)).toFloat()
        scope.drawOval(ink.copy(alpha = .9f), point(.5f - w / 2, y), Size(w * side, .24f * side))
    }

    /** price candles marching left */
    fun candles(t: Int) {
        val body = floatArrayOf(.3f, .22f, .4f, .18f, .34f, .26f, .46f, .2f)
        val high = floatArrayOf(.4f, .46f, .28f, .42f, .24f, .34f, .2f, .38f)
        for (i in 0 until 6) {
            val n = (i + t / 6) % body.size
            val x = .04f + i * .16f
            block(x + .045f, high[n] - .1f, .02f, body[n] + .2f, .5f)
            block(x, high[n], .11f, body[n], if (n % 3 == 1) .3f else .8f)
        }
    }

    /** an envelope arriving */
    fun mail(t: Int) {
        val x = .3f - maxOf(0, 8 - t % 36) * .06f
        frame(x, .32f, .6f, .4f, .85f)
        line(x, .33f, x + .3f, .55f, .7f, .03f)
        line(x + .3f, .55f, x + .6f, .33f, .7f, .03f)
        for (i in 0 until 3) block(x - .1f - i * .08f, .42f + i % 2 * .16f, .05f, .03f, if (t % 36 < 8) .5f else 0f)
    }

    /** values dropping into a tray */
    fun inbox(t: Int) {
        block(.1f, .86f, .8f, .06f, .8f); block(.1f, .64f, .06f, .22f, .8f); block(.84f, .64f, .06f, .22f, .8f)
        for (i in 0 until 3) {
            val step = (t / 2 + i * 4) % 12
            if (step < 9) block(.28f + i * .16f, .06f + step * .08f, .12f, .12f, .4f + step * .06f)
        }
    }

    /** a dial of ticks filling round */
    fun ring(t: Int) {
        for (i in 0 until 24) {
            val a = (i / 24.0 - .25) * 2 * Math.PI
            dot(.5f + .4f * kotlin.math.cos(a).toFloat(), .5f + .4f * kotlin.math.sin(a).toFloat(), .035f, if (i <= t / 2 % 24) .8f else .18f)
        }
    }

    /** sand running through an hourglass, which then turns over */
    fun hourglass(t: Int) {
        val step = t % 48
        val flip = if (step >= 42) (step - 41) * 30f else 0f
        val gone = minOf(step, 40) / 40f
        scope.rotate(flip, point(.5f, .5f)) {
            block(.22f, .06f, .56f, .05f, .8f); block(.22f, .89f, .56f, .05f, .8f)
            for (i in 0 until 4) {
                val w = .48f - i * .12f
                if (i / 4f >= gone - .2f) block(.5f - w / 2, .13f + i * .09f, w, .08f, .6f)
                if ((3 - i) / 4f < gone) block(.5f - w / 2, .8f - i * .09f, w, .08f, .6f)
            }
            if (step < 40 && t % 2 == 0) block(.48f, .5f, .04f, .22f, .9f)
        }
    }

    /** a dome and minaret, with stars coming out */
    fun mosque(t: Int) {
        block(.18f, .7f, .5f, .26f, .55f)
        scope.drawArc(ink.copy(alpha = .55f), 180f, 180f, true, point(.18f, .46f), Size(.5f * side, .48f * side))
        block(.76f, .36f, .1f, .6f, .55f); block(.73f, .46f, .16f, .05f, .7f); block(.79f, .24f, .04f, .12f, .8f)
        block(.41f, .36f, .04f, .1f, .8f)
        for (i in 0 until 5) block(floatArrayOf(.06f, .26f, .56f, .66f, .94f)[i], floatArrayOf(.3f, .1f, .18f, .04f, .16f)[i], .05f, .05f, if ((t / 6 + i * 2) % 5 < 2) .9f else .2f)
    }

    /** a tomato, ticking: its leaves nod */
    fun tomato(t: Int) {
        dot(.5f, .6f, .32f, .7f)
        val nod = if (t / 5 % 2 == 0) .0f else .04f
        block(.47f, .18f, .06f, .14f, .9f); block(.32f, .24f + nod, .16f, .06f, .8f); block(.52f, .28f - nod, .16f, .06f, .8f)
        val a = (t / 3 % 20) / 20.0 * 2 * Math.PI
        line(.5f, .6f, .5f + .22f * kotlin.math.sin(a).toFloat(), .6f - .22f * kotlin.math.cos(a).toFloat(), 1f, .04f)
    }

    /** a kitchen timer's dial turning back, one click at a time */
    fun dial(t: Int) {
        val turn = -(t / 4 % 12) * 30f
        scope.rotate(turn, point(.5f, .54f)) {
            for (i in 0 until 12) {
                val a = i * Math.PI / 6
                dot(.5f + .36f * kotlin.math.sin(a).toFloat(), .54f - .36f * kotlin.math.cos(a).toFloat(), if (i == 0) .06f else .028f, if (i == 0) 1f else .5f)
            }
            line(.5f, .54f, .5f, .32f, .9f)
        }
        block(.46f, .02f, .08f, .08f, .9f)
    }

    /** a stopwatch's hand sweeping */
    fun sweep(t: Int) {
        scope.drawCircle(ink.copy(alpha = .6f), side * .38f, point(.5f, .56f), style = Stroke(side * .04f))
        block(.43f, .06f, .14f, .07f, .8f); block(.47f, .12f, .06f, .08f, .8f)
        val a = (t % 30) / 30.0 * 2 * Math.PI
        line(.5f, .56f, .5f + .29f * kotlin.math.sin(a).toFloat(), .56f - .29f * kotlin.math.cos(a).toFloat(), 1f, .04f)
        dot(.5f, .56f, .05f, 1f)
    }

    /** a pencil writing a line */
    fun pencil(t: Int) {
        val x = .06f + (t % 40) / 40f * .62f
        var at = .06f
        while (at < x) { block(at, .82f - (if (((at * 100).toInt() / 7) % 2 == 0) .04f else 0f), .06f, .05f, .55f); at += .07f }
        line(x + .04f, .76f, x + .26f, .42f, .9f, .09f)
        line(x, .83f, x + .04f, .76f, 1f, .04f)
    }

    /** boxes being ticked one after another */
    fun ticks(t: Int) {
        val upTo = t / 8 % 5
        for (i in 0 until 3) {
            val y = .14f + i * .27f
            frame(.16f, y, .18f, .18f, .6f)
            if (i < upTo) { line(.19f, y + .09f, .24f, y + .14f, 1f); line(.24f, y + .14f, .33f, y + .02f, 1f) }
            block(.44f, y + .07f, .42f - i * .08f, .05f, if (i < upTo) .25f else .6f)
        }
    }

    /** tally marks adding up to five */
    fun tally(t: Int) {
        val n = t / 5 % 7
        for (i in 0 until 4) block(.2f + i * .16f, .28f, .07f, .46f, if (i < n) .85f else .16f)
        if (n >= 5) line(.12f, .68f, .82f, .34f, 1f, .06f) else line(.12f, .68f, .82f, .34f, .14f, .06f)
    }

    /** bars of a level meter rising and falling */
    fun equalizer(t: Int) {
        for (i in 0 until 5) {
            val h = .16f + .56f * kotlin.math.abs(kotlin.math.sin(t * .28f + i * 1.7f))
            block(.12f + i * .16f, .86f - h, .1f, h, .5f + i % 2 * .35f)
        }
    }

    /** a record turning */
    fun vinyl(t: Int) {
        scope.drawCircle(ink.copy(alpha = .55f), side * .4f, point(.5f, .5f), style = Stroke(side * .08f))
        scope.drawCircle(ink.copy(alpha = .3f), side * .25f, point(.5f, .5f), style = Stroke(side * .03f))
        dot(.5f, .5f, .09f, 1f)
        val a = (t % 36) / 36.0 * 2 * Math.PI
        dot(.5f + .4f * kotlin.math.cos(a).toFloat(), .5f + .4f * kotlin.math.sin(a).toFloat(), .05f, 1f)
    }

    /** sound leaving a speaker, one ring after another */
    fun waves(t: Int) {
        block(.12f, .4f, .1f, .2f, .9f); block(.22f, .32f, .08f, .36f, .9f)
        for (i in 0 until 3) {
            val r = .18f + i * .16f
            scope.drawArc(ink.copy(alpha = if (t / 5 % 4 > i) .9f else .2f), -45f, 90f, false, point(.3f - r, .5f - r), Size(side * r * 2, side * r * 2), style = Stroke(side * .05f))
        }
    }

    /** quiet: marks falling still, one by one */
    fun hush(t: Int) {
        val still = t / 5 % 7
        for (i in 0 until 5) {
            val h = if (i < still) .06f else .2f + .3f * kotlin.math.abs(kotlin.math.sin(t * .5f + i))
            block(.14f + i * .16f, .5f - h / 2, .09f, h, .9f)
        }
    }

    /** a voice going out both ways from a microphone */
    fun voice(t: Int) {
        dot(.5f, .5f, .08f, 1f)
        for (side2 in listOf(-1f, 1f)) for (i in 1..3) {
            val h = .1f + .34f * kotlin.math.abs(kotlin.math.sin(t * .6f - i * .9f))
            block(.5f + side2 * i * .13f - .03f, .5f - h / 2, .06f, h, 1f - i * .2f)
        }
    }

    /** a lens opening and narrowing; shut, it only has its line across */
    fun iris(t: Int, shut: Boolean) {
        scope.drawCircle(ink.copy(alpha = if (shut) .3f else .7f), side * .36f, point(.5f, .5f), style = Stroke(side * .05f))
        if (shut) { dot(.5f, .5f, .06f, .4f); line(.2f, .8f, .8f, .2f, .5f + .4f * (t / 8 % 2), .06f); return }
        val open = .1f + .12f * kotlin.math.abs(kotlin.math.sin(t * .18f))
        dot(.5f, .5f, open, .9f)
        dot(.57f, .42f, .035f, .3f)
    }

    /** a piston on its wheel, as Steam's mark has */
    fun steam(t: Int) {
        val a = (t % 30) / 30.0 * 2 * Math.PI
        val x = .66f; val y = .38f
        scope.drawCircle(ink.copy(alpha = .7f), side * .18f, point(x, y), style = Stroke(side * .05f))
        val px = x + .1f * kotlin.math.cos(a).toFloat(); val py = y + .1f * kotlin.math.sin(a).toFloat()
        dot(px, py, .05f, 1f); dot(.24f, .72f, .1f, .8f); line(.24f, .72f, px, py, .8f, .06f)
    }

    /** a game pad's buttons lighting in turn */
    fun pad(t: Int) {
        scope.drawRoundRect(ink.copy(alpha = .5f), point(.08f, .28f), Size(side * .84f, side * .44f), CornerRadius(side * .2f), style = Stroke(side * .04f))
        block(.22f, .47f, .2f, .06f, .8f); block(.29f, .4f, .06f, .2f, .8f)
        listOf(.7f to .4f, .78f to .5f, .7f to .6f, .62f to .5f).forEachIndexed { i, (x, y) -> dot(x, y, .045f, if (t / 4 % 4 == i) 1f else .35f) }
    }

    /** friends turning up one after another */
    fun buddies(t: Int) {
        val here = t / 6 % 5
        for (i in 0 until 3) {
            val x = .22f + i * .28f
            val alpha = if (i < here) .9f else .18f
            dot(x, .4f, .09f, alpha); block(x - .11f, .54f, .22f, .16f, alpha)
        }
    }

    /** a viewfinder's corners closing in while it looks for the picture */
    fun viewfinder(t: Int) {
        val g = .1f + .08f * kotlin.math.abs(kotlin.math.sin(t * .2f))
        for ((x, y) in listOf(g to g, 1 - g to g, g to 1 - g, 1 - g to 1 - g)) {
            line(x, y, x + if (x < .5f) .16f else -.16f, y, .9f); line(x, y, x, y + if (y < .5f) .16f else -.16f, .9f)
        }
        dot(.5f, .5f, .04f, if (t / 5 % 2 == 0) 1f else .3f)
    }

    /** a crane setting containers down */
    fun crates(t: Int) {
        val step = t / 2 % 24
        val box = (step / 8).coerceAtMost(2)
        val x = .06f + box * .32f
        val y = .22f + minOf(step % 8, 5) * .1f
        block(0f, .1f, 1f, .03f, .5f)
        block(x + .13f, .13f, .02f, y - .13f, .5f)
        for (i in 0 until 3) {
            if (i < box) { frame(.06f + i * .32f, .72f, .28f, .22f, .6f); for (r in 1..2) block(.06f + i * .32f + r * .09f, .75f, .02f, .16f, .35f) }
        }
        frame(x, y, .28f, .22f, .95f)
        for (r in 1..2) block(x + r * .09f, y + .03f, .02f, .16f, .6f)
    }
}

/** memory cells being written and cleared, as many in use as the memory is full */
private fun DrawScope.cells(t: Int, ink: Color, used: Float, u: Float) {
    val pitch = (if (size.width < 30 * u) 6 else 10) * u
    val across = (size.width / pitch).toInt()
    val down = (minOf(size.height, 50 * u) / pitch).toInt()
    for (c in 0 until across) for (r in 0 until down) {
        val n = c * down + r
        val full = (n * 37 % 100) / 100f < used
        val writing = (n * 53 + t / 2 * 17) % 71 == 0
        drawRect(ink.copy(alpha = if (writing) .95f else if (full) .38f else .1f), Offset(size.width - (across - c) * pitch + 2 * u, size.height - (down - r) * pitch + 2 * u), Size(pitch - 3 * u, pitch - 3 * u))
    }
}

/** a heartbeat running along: the PC has been up this long */
private fun DrawScope.pulse(t: Int, ink: Color, u: Float) {
    val shape = intArrayOf(0, 0, 0, 0, 1, 0, -1, 5, -3, 0, 0, 2, 0, 0, 0, 0)
    val pitch = 5 * u
    val across = (size.width / pitch).toInt()
    val mid = size.height * .65f
    val rise = minOf(size.height * .6f, 40 * u) / 5f
    val head = t * 2 % (across + 12)
    for (i in 0 until across) {
        val age = head - i
        val alpha = if (age in 0..24) 1f - age / 30f else .12f
        val v = shape[i % shape.size]
        val before = shape[(i + shape.size - 1) % shape.size]
        drawRect(ink.copy(alpha = alpha), Offset(i * pitch, mid - maxOf(v, before) * rise), Size(3 * u, (kotlin.math.abs(v - before) * rise) + 3 * u))
    }
}

/** a ping going out to a host and its answer coming back */
private fun DrawScope.pingpong(t: Int, ink: Color, u: Float) {
    val wide = minOf(size.width, 160 * u)
    val left = size.width - wide
    val y = size.height - 14 * u
    drawRect(ink.copy(alpha = .7f), Offset(left, y - 6 * u), Size(12 * u, 12 * u))
    drawRect(ink.copy(alpha = if (t % 24 in 11..14) 1f else .35f), Offset(size.width - 12 * u, y - 6 * u), Size(12 * u, 12 * u), style = if (t % 24 in 11..14) androidx.compose.ui.graphics.drawscope.Fill else Stroke(1.5f * u))
    val track = wide - 36 * u
    var x = 0f
    while (x < track) { drawRect(ink.copy(alpha = .18f), Offset(left + 18 * u + x, y - u), Size(3 * u, 2 * u)); x += 9 * u }
    val step = t % 24
    val way = if (step < 12) step / 11f else (23 - step) / 11f
    drawRect(ink, Offset(left + 16 * u + way * (track - 4 * u), y - 3.5f * u), Size(7 * u, 7 * u))
}

/** sixty blocks along the foot of the clock, one filled for each second of the minute */
private fun DrawScope.seconds(t: Int, ink: Color, u: Float) {
    val now = (System.currentTimeMillis() / 1000 % 60).toInt()
    val pitch = (size.width - 24 * u) / 60
    for (i in 0 until 60) drawRect(ink.copy(alpha = if (i == now) (if (t / 5 % 2 == 0) 1f else .55f) else if (i < now) .6f else .14f), Offset(12 * u + i * pitch, size.height - 7 * u), Size(pitch * .6f, 3 * u))
}

/** data coming down one lane and going up the other */
private fun DrawScope.packets(t: Int, ink: Color, u: Float) {
    val period = 34 * u
    for (lane in 0..1) {
        val shift = (t % 8) / 8f * period * (if (lane == 0) -1 else 1)
        var x = -period + shift
        while (x < size.width + period) {
            drawRect(ink.copy(alpha = if (lane == 0) .55f else .3f), Offset(x, size.height - (if (lane == 0) 18 else 9) * u), Size(8 * u, 5 * u))
            drawRect(ink.copy(alpha = if (lane == 0) .25f else .14f), Offset(x + (if (lane == 0) 10 else -6) * u, size.height - (if (lane == 0) 18 else 9) * u), Size(4 * u, 5 * u))
            x += period
        }
    }
}

/** How many times the button around an icon has been touched. */
internal val LocalPresses = compositionLocalOf { 0 }

/** A button's icon does what the button does, once, when it is touched, and is otherwise still. */
internal fun Modifier.gesture(kind: String, deck: Deck): Modifier = composed {
    val presses = LocalPresses.current
    var step by remember { mutableIntStateOf(-1) }
    LaunchedEffect(presses) {
        if (presses > 0) for (i in 0..7) { step = i; delay(60) }
        step = -1
    }
    graphicsLayer {
        val i = step
        if (i < 0) return@graphicsLayer
        when (kind) {
            "restart" -> rotationZ = -45f * (i + 1)
            "shutdown" -> alpha = if (i % 4 < 2) .3f else 1f
            "sleep" -> rotationZ = floatArrayOf(-12f, -20f, -12f, 0f, 12f, 20f, 12f, 0f)[i]
            "lock" -> translationY = floatArrayOf(-3f, -5f, -3f, 2f, 0f, 0f, 0f, 0f)[i] * density
            else -> translationY = floatArrayOf(-4f, -7f, -7f, -4f, 0f, -2f, 0f, 0f)[i] * density
        }
    }
}

/** The charging bolt, dim for a moment every few seconds. */
internal fun Modifier.charge(deck: Deck): Modifier = composed {
    val tick by rememberTick(deck)
    graphicsLayer { alpha = if (tick % 30 in 0..2 || tick % 30 in 6..8) .3f else 1f }
}

/** Counts steps while this page shows: ten a second in Signal and Dot Matrix, slower in the calmer styles. 0 off screen and with Android's animations off. */
@Composable
internal fun rememberTick(deck: Deck): IntState {
    val tick = remember { mutableIntStateOf(0) }
    val context = LocalContext.current
    val moving = deck.turn >= 0
    val step = if (deck.signal || deck.theme == "matrix") 100L else 170L
    LaunchedEffect(moving) {
        val off = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        while (moving && !off) { delay(step); tick.intValue++ }
    }
    return tick
}

/** The title's square: on for 0.8 s, dim for 0.8 s. */
internal fun Modifier.live(deck: Deck): Modifier = composed {
    val tick by rememberTick(deck)
    drawBehind {
        val u = 1.dp.toPx()
        drawRect(Color(deck.look.accent).copy(alpha = if (tick / 8 % 2 == 0) 1f else .2f), Offset(size.width + 5 * u, size.height / 2 - 2.5f * u), Size(5 * u, 5 * u))
    }
}

/** What [printed] last drew: two recordings used in turn, so the old text is still there while the new one covers it. */
private class Printing { var asked: String? = null; var drawn: String? = null; var front = 0 }

/** New text prints over the old from the top, in five steps; the space is never blank and what didn't change stays still. */
internal fun Modifier.printed(text: String, deck: Deck): Modifier = if (!deck.signal && deck.theme != "matrix") this else composed {
    val layers = arrayOf(rememberGraphicsLayer(), rememberGraphicsLayer())
    val was = remember { Printing() }
    // starts at 0 in the same frame as the new text, so that text never shows before its turn
    val step = remember(text) { mutableIntStateOf(if (was.asked == null) 5 else 0).also { was.asked = text } }
    LaunchedEffect(step) { while (step.intValue < 5) { step.intValue++; delay(64) } }
    drawWithContent {
        if (was.drawn != text) { was.front = 1 - was.front; was.drawn = text }
        val fresh = layers[was.front]
        fresh.record { this@drawWithContent.drawContent() }
        val line = size.height * step.intValue / 5f
        if (step.intValue < 5) clipRect(right = Float.MAX_VALUE, top = line) { drawLayer(layers[1 - was.front]) }
        clipRect(right = if (step.intValue < 5) Float.MAX_VALUE else size.width, bottom = line) { drawLayer(fresh) }
    }
}

/** Blocks jumping across the spare room, taller the louder the volume. */
private fun DrawScope.equaliser(t: Float, ink: Color, volume: Int) {
    val u = 1.dp.toPx()
    val pitch = 11 * u
    val step = (if (size.height < 48 * u) 4 else 9) * u // finer blocks where there is little room
    val rows = ((size.height - 4 * u) / step).toInt()
    if (rows < 2) return
    val levels = floatArrayOf(.3f, .8f, .5f, 1f, .65f, .4f, .9f)
    val columns = (size.width / pitch).toInt()
    for (c in 0 until if (size.height < 48 * u) minOf(7, columns) else columns) {
        val high = 1 + Math.round((rows - 1) * levels[((t * 1.2f).toInt() + c * 3) % levels.size] * (.5f + volume / 200f))
        for (r in 0 until high) drawRect(ink.copy(alpha = .28f), Offset(c * pitch, size.height - 2 * u - (r + 1) * step), Size(7 * u, step * .65f))
    }
}

