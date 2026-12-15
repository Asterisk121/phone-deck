package app.phonedeck

import android.graphics.BitmapFactory
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import org.json.JSONArray
import org.json.JSONObject

/**
 * The phone as a second monitor (devices.tsx ScreenPage): the PC's second display, live, filling the whole screen.
 * With touch on in the PC's settings it drives the mouse there: tap = click, hold = right-click, drag = drag,
 * two fingers = scroll. Without it, a swipe turns the page as on any other.
 */
@Composable
internal fun NativeScreen(look: Look, deck: Deck, client: PcClient, touch: Boolean, ask: (String) -> Unit) {
    var frame by remember { mutableStateOf<ImageBitmap?>(null) }
    var down by remember { mutableStateOf(false) }
    val view = LocalView.current
    var shape by remember { mutableStateOf(IntSize.Zero) }
    LaunchedEffect(client) {
        // only the newest picture is kept while one is being decoded, so the phone never falls behind the PC
        val newest = Channel<ByteArray>(Channel.CONFLATED)
        launch(Dispatchers.Default) {
            for (jpeg in newest) BitmapFactory.decodeByteArray(jpeg, 0, jpeg.size)?.let { frame = it.asImageBitmap(); down = false }
        }
        while (true) {
            if (view.windowVisibility != View.VISIBLE) { delay(1000); continue }
            if (shape == IntSize.Zero) { delay(100); continue }
            val status = withContext(Dispatchers.IO) {
                // the PC gives its virtual display this shape, so there are no black bars
                client.frames(if (shape.width > shape.height) "api/screen/stream?fit=${shape.width}x${shape.height}" else "api/screen/stream", { isActive && view.windowVisibility == View.VISIBLE }) { newest.trySend(it) }
            }
            if (status != 200) { frame = null; down = true }
            delay(if (status == 200) 1500L else 6000L)
        }
    }
    val mouse = remember(client) { Channel<JSONObject>(Channel.UNLIMITED) }
    LaunchedEffect(client, touch) {
        if (touch) for (first in mouse) {
            // about 30 batches a second, a run of moves counting only as its last
            delay(30)
            val batch = mutableListOf(first)
            while (batch.size < 60) {
                val next = mouse.tryReceive().getOrNull() ?: break
                if (next.optString("t") == "move" && batch.last().optString("t") == "move") batch[batch.lastIndex] = next else batch += next
            }
            withContext(Dispatchers.IO) { client.post("api/screen/input", JSONObject().put("events", JSONArray(batch))) }
        }
    }
    val picture = frame
    Box(Modifier.fillMaxSize().onSizeChanged { shape = it }.background(Color.Black), contentAlignment = Alignment.Center) {
        if (picture != null) {
            val hands = if (!touch) Modifier else Modifier.pointerInput(picture.width, picture.height) {
                // where on the PC's display a finger is: the picture is centred, with bars where the shapes differ
                fun event(type: String, x: Float, y: Float): JSONObject {
                    val s = minOf(size.width.toFloat() / picture.width, size.height.toFloat() / picture.height)
                    val w = picture.width * s
                    val h = picture.height * s
                    return JSONObject().put("t", type)
                        .put("x", ((x - (size.width - w) / 2) / w).coerceIn(0f, 1f).toDouble())
                        .put("y", ((y - (size.height - h) / 2) / h).coerceIn(0f, 1f).toDouble())
                }
                fun push(e: JSONObject) { mouse.trySend(e) }
                fun click(x: Float, y: Float, button: String) { push(event("down", x, y).put("b", button)); push(event("up", x, y).put("b", button)) }
                awaitEachGesture {
                    val first = awaitFirstDown()
                    first.consume()
                    val start = first.position
                    var last = start
                    var mode = "wait"
                    var middle = start.y
                    push(event("move", start.x, start.y))
                    val until = System.currentTimeMillis() + 500
                    try {
                        while (true) {
                            val next = if (mode == "wait") withTimeoutOrNull((until - System.currentTimeMillis()).coerceAtLeast(1)) { awaitPointerEvent() } else awaitPointerEvent()
                            if (next == null) {
                                mode = "done"
                                view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
                                click(start.x, start.y, "right")
                                continue
                            }
                            next.changes.forEach { it.consume() }
                            val fingers = next.changes.filter { it.pressed }
                            if (fingers.isEmpty()) break
                            last = fingers.first().position
                            if (fingers.size > 1) {
                                val y = fingers.map { it.position.y }.average().toFloat()
                                if (mode != "scroll") {
                                    if (mode == "drag") push(event("up", last.x, last.y).put("b", "left"))
                                    mode = "scroll"
                                    middle = y
                                } else if (kotlin.math.abs(y - middle) >= 6.dp.toPx() / 2) {
                                    push(event("wheel", last.x, y).put("dy", ((y - middle) / density * 4).toInt()))
                                    middle = y
                                }
                            } else if (mode == "wait" && (last - start).getDistance() > 10.dp.toPx()) {
                                mode = "drag"
                                push(event("down", start.x, start.y).put("b", "left"))
                                push(event("move", last.x, last.y))
                            } else if (mode == "drag") push(event("move", last.x, last.y))
                        }
                        if (mode == "wait") click(last.x, last.y, "left")
                    } finally {
                        // never leaves the PC's button held down
                        if (mode == "drag") push(event("up", last.x, last.y).put("b", "left"))
                    }
                }
            }
            Image(picture, "The PC's second screen", Modifier.fillMaxSize().then(hands), contentScale = ContentScale.Fit)
        } else Label(
            if (down) "No picture from the PC. Check that screen sharing is on and the second display is connected." else "Connecting to the PC screen…",
            look.font, 400, 16.sp, 0xFFC9C9C9, Modifier.widthIn(max = 420.dp).padding(24.dp),
        )
        if (touch) Key(Modifier.align(Alignment.TopStart).padding(12.dp).size(48.dp).alpha(.55f), Color(0xFF141414), false, deck, "screen-leave", { ask("home") }) {
            Icon("back", 0xFFE6E6E6, "Back to Home", 18)
        }
    }
}
