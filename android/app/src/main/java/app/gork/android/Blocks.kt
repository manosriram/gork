package app.gork.android

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameMillis
import kotlinx.coroutines.delay
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.unit.Dp
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

// Block characters: small 3D models drawn live with flat shading, orthographic view and a fixed light.
// Same math as the Mac app's Blocks.swift; keep the two in step.

class V3(val x: Double, val y: Double, val z: Double) {
    operator fun plus(o: V3) = V3(x + o.x, y + o.y, z + o.z)
    operator fun minus(o: V3) = V3(x - o.x, y - o.y, z - o.z)
    operator fun times(s: Double) = V3(x * s, y * s, z * s)
    infix fun dot(o: V3) = x * o.x + y * o.y + z * o.z
    infix fun cross(o: V3) = V3(y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x)
    fun norm(): V3 { val l = sqrt(this dot this).takeIf { it > 0 } ?: 1.0; return V3(x / l, y / l, z / l) }
}

private typealias Face = List<V3>
private typealias UV = Pair<Double, Double>

object Blocks {
    class Mat(val hi: V3, val lo: V3, val eye: Color, val glow: Boolean = false)
    private fun rgb(h: String): V3 { val v = h.removePrefix("#").toLong(16); return V3(((v shr 16) and 255) / 255.0, ((v shr 8) and 255) / 255.0, (v and 255) / 255.0) }
    val mats = mapOf(
        "grey" to Mat(rgb("#f6f6f8"), rgb("#4c4c54"), hex("#1c1c20")),
        "obs" to Mat(rgb("#6a6a74"), rgb("#1c1c20"), Color.White, true),
        "bone" to Mat(rgb("#f8f4ed"), rgb("#7b7368"), hex("#3a332b")),
        "slate" to Mat(rgb("#eef2f8"), rgb("#414b5c"), hex("#161b24")),
        "sand" to Mat(rgb("#f8e6d7"), rgb("#6f4a36"), hex("#2e1d13")),
        "sage" to Mat(rgb("#edf2ea"), rgb("#4e5c46"), hex("#1b2218")),
        "sky" to Mat(rgb("#bcdcff"), rgb("#2c5c9c"), hex("#0e1c33")),
        "coral" to Mat(rgb("#ffc2b3"), rgb("#a5463a"), hex("#3a1510")),
        "mint" to Mat(rgb("#bdeed3"), rgb("#2c7653"), hex("#0e2a1c")),
        "butter" to Mat(rgb("#ffe7a3"), rgb("#9c7420"), hex("#3a2a08")),
        "lilac" to Mat(rgb("#d8ccff"), rgb("#5a489c"), hex("#1e1638")),
        "blush" to Mat(rgb("#ffd0e0"), rgb("#a3476b"), hex("#3a0f22")),
        "peach" to Mat(rgb("#ffd8b8"), rgb("#b0612a"), hex("#3a1c08")),
        "pist" to Mat(rgb("#e2f5b8"), rgb("#6a8a22"), hex("#222c08")),
        "aqua" to Mat(rgb("#bdf0f0"), rgb("#2a7f86"), hex("#0b2a2d")),
        "orchid" to Mat(rgb("#f3c9f2"), rgb("#8e3f8c"), hex("#2e0c2d")),
        "ink" to Mat(rgb("#3a3a42"), rgb("#101014"), Color.White, true),
        "red" to Mat(rgb("#ff8a8a"), rgb("#9a1a1a"), hex("#3a0808")),
        "choc" to Mat(rgb("#c08a68"), rgb("#4a2a18"), Color.White),
    )
    /** Colours a bot can wear, picked in its editor and saved as its tone. Each paints the whole cube. Same list as the Mac's. */
    val tints = listOf("Sky" to "sky", "Mint" to "mint", "Butter" to "butter", "Coral" to "coral", "Lilac" to "lilac", "Blush" to "blush")
        .map { (name, k) -> Triple(name, ownHex(mats.getValue(k)), mats.getValue(k)) }
    /** Pastels offered before; bots that wear one keep it. */
    private val oldTints = listOf("peach", "pist", "aqua", "orchid").map { ownHex(mats.getValue(it)) to mats.getValue(it) }
    fun tint(tone: String): Mat? = (tints.map { it.second to it.third } + oldTints).firstOrNull { it.first.equals(tone, ignoreCase = true) }?.second
    private fun ownHex(m: Mat) = "#%02X%02X%02X".format(Math.round(m.hi.x * 255), Math.round(m.hi.y * 255), Math.round(m.hi.z * 255))
    /** The dark, glowing characters stay dark: their white eyes would vanish on a pastel body. */
    fun tintable(ch: Char) = mats[ch.parts[ch.main].m]?.glow == false

    private val light = V3(-0.45, 0.75, 0.85).norm()
    private fun shade(m: Mat, n: V3): Color {
        val i = (n dot light).coerceIn(0.0, 1.0)
        val c = m.lo + (m.hi - m.lo) * (0.1 + 0.9 * i.pow(0.75))
        return Color(c.x.toFloat(), c.y.toFloat(), c.z.toFloat())
    }

    // ---- meshes (faces wound outward) ----
    private fun box(w: Double, h: Double, d: Double, y0: Double = 0.0, o: V3 = V3(0.0, 0.0, 0.0)): List<Face> {
        val x = w / 2; val z = d / 2; val y1 = y0 + h
        fun P(a: Double, b: Double, c: Double) = V3(a, b, c) + o
        return listOf(
            listOf(P(-x, y1, -z), P(-x, y1, z), P(x, y1, z), P(x, y1, -z)),
            listOf(P(-x, y0, z), P(-x, y0, -z), P(x, y0, -z), P(x, y0, z)),
            listOf(P(-x, y0, z), P(x, y0, z), P(x, y1, z), P(-x, y1, z)),
            listOf(P(x, y0, -z), P(-x, y0, -z), P(-x, y1, -z), P(x, y1, -z)),
            listOf(P(x, y0, z), P(x, y0, -z), P(x, y1, -z), P(x, y1, z)),
            listOf(P(-x, y0, -z), P(-x, y0, z), P(-x, y1, z), P(-x, y1, -z)),
        )
    }
    /** A square-based pyramid standing at `o` (ears, hats, crown points). */
    private fun pyramid(s: Double, h: Double, o: V3): List<Face> {
        val x = s / 2; val b = listOf(V3(-x, 0.0, x), V3(x, 0.0, x), V3(x, 0.0, -x), V3(-x, 0.0, -x)).map { it + o }; val t = o + V3(0.0, h, 0.0)
        return (0 until 4).map { listOf(b[it], b[(it + 1) % 4], t) }
    }

    // ---- decal surfaces: (u, v) -> point, v grows downward ----
    class Surf(val at: (Double, Double) -> V3, val n: (Double, Double) -> V3)
    private fun front(z: Double) = Surf({ u, v -> V3(u, -v, z) }, { _, _ -> V3(0.0, 0.0, 1.0) })
    private fun top(y: Double) = Surf({ u, v -> V3(u, y, v) }, { _, _ -> V3(0.0, 1.0, 0.0) })

    /** eye: drawn in the body's eye colour, so it follows a tint. */
    class Decal(val s: Surf, val pts: List<UV>, val fill: Color? = null, val stroke: Color? = null, val width: Double = 0.0,
                val glow: Boolean = false, val blink: Double? = null, val soft: Boolean = false, val eye: Boolean = false)
    class Part(val F: List<Face>, val m: String, val glow: Boolean = false) {
        val N: List<V3> = F.map { ((it[1] - it[0]) cross (it[2] - it[0])).norm() }
    }
    class Char(val id: String, val name: String, val note: String, val parts: List<Part>, val decals: List<Decal>, val main: Int = 0) {
        /** Its outline at rest, in view units (y down, ground at 0), so every character can be fitted to its frame. */
        val box: DoubleArray by lazy {
            val pts = parts.flatMap { it.F.flatten() }.map { project(it, O()) }
            doubleArrayOf(pts.minOf { it.x }, pts.maxOf { it.x }, pts.minOf { it.y }, pts.maxOf { it.y })
        }
    }

    /** Every character is a cube, read from BlockCubes.kt (made by assets/cubes.py, shared with the Mac). */
    val chars: List<Char> by lazy {
        CUBE_DATA.map { row ->
            val j = JSONObject(row)
            val parts = j.getJSONArray("parts").let { a -> (0 until a.length()).map { i ->
                val p = a.getJSONArray(i); val k = p.length()
                val at = V3(p.getDouble(k - 5), p.getDouble(k - 4), p.getDouble(k - 3))
                val F = if (p.getString(0) == "box") box(p.getDouble(1), p.getDouble(2), p.getDouble(3), p.getDouble(4), at) else pyramid(p.getDouble(1), p.getDouble(2), at)
                Part(F, p.getString(k - 2), p.getInt(k - 1) == 1)
            } }
            val decals = j.getJSONArray("decals").let { a -> (0 until a.length()).map { i ->
                val d = a.getJSONObject(i); val p = d.getJSONArray("p"); val at = d.getDouble("at")
                Decal(if (d.getString("s") == "t") top(at) else front(at), (0 until p.length() step 2).map { p.getDouble(it) to p.getDouble(it + 1) },
                    d.optString("f").takeIf { it.isNotEmpty() }?.let { hex(it).copy(alpha = d.optDouble("a", 1.0).toFloat()) },
                    d.optString("k").takeIf { it.isNotEmpty() }?.let { hex(it) }, d.optDouble("w", 0.0),
                    d.has("g"), if (d.has("b")) d.getDouble("b") else null, d.has("a"), d.has("e"))
            } }
            Char(j.getString("id"), j.getString("name"), j.getString("note"), parts, decals)
        }
    }

    fun char(id: String) = chars.firstOrNull { it.id == id } ?: chars[0]
    const val GORK = "block_screen"
    fun isBlock(character: String) = character.startsWith("block_")
    /** Avatars no other bot wears, Gork's left out. Once every one is taken, all of them. */
    fun free(taken: Set<String>): List<String> {
        val all = chars.map { it.id }.filter { it != GORK }; val open = all.filter { it !in taken }
        return open.ifEmpty { all }
    }
    /** The same name always suggests the same avatar and colour. Same as the Mac. */
    fun nameSeed(s: String): Int { var h = 7L; for (c in s.lowercase().codePoints().toArray()) h = (h * 31 + c) and 0x7FFFFFFF; return h.toInt() }
    /** The character a bot wears: its own pick, or (for bots made before blocks) one chosen from its old look. Same pick as the Mac. */
    fun resolve(character: String, tone: String): String {
        if (chars.any { it.id == character }) return character
        if (character == "aura_gork") return GORK
        var seed = 7L
        for (c in (tone + character).codePoints().toArray()) seed = (seed * 31 + c) and 0xFFFFFFFFL
        val pool = chars.filter { it.id != GORK }
        return pool[(seed % pool.size).toInt()].id
    }
    fun seedOf(s: String): Int { var h = 0; for (c in s.codePoints().toArray()) h = (h * 31 + c) and 0xFFFF; return h }

    // ---- view and motion ----
    private const val PITCH = 0.52
    private const val YAW0 = -0.62
    class O(var yaw: Double = 0.0, var sx: Double = 1.0, var sy: Double = 1.0, var lift: Double = 0.0, var tilt: Double = 0.0, var scale: Double = 1.0, var dx: Double = 0.0, var dy: Double = 0.0)
    private fun rotY(p: V3, a: Double) = V3(p.x * cos(a) + p.z * sin(a), p.y, -p.x * sin(a) + p.z * cos(a))
    private fun rotX(p: V3, a: Double) = V3(p.x, p.y * cos(a) - p.z * sin(a), p.y * sin(a) + p.z * cos(a))
    private fun rotZ(p: V3, a: Double) = V3(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a), p.z)
    fun project(p: V3, o: O): V3 {
        var q = rotY(rotZ(V3(p.x * o.sx, p.y * o.sy, p.z * o.sx), o.tilt), YAW0 + o.yaw)
        q = rotX(V3(q.x, q.y + o.lift, q.z), PITCH)
        return V3(q.x * o.scale + o.dx, -q.y * o.scale + o.dy, q.z)
    }
    private fun viewN(n: V3, o: O) = rotX(rotY(rotZ(V3(n.x / o.sx, n.y / o.sy, n.z / o.sx), o.tilt), YAW0 + o.yaw), PITCH).norm()

    private class Pose(val o: O = O(), var k: Double = 1.0, var split: Double = 0.0, var blink: Double = 1.0, var typing: Double = 0.0)
    private fun seg(t: Double, a: Double, b: Double) = ((t - a) / (b - a)).coerceIn(0.0, 1.0)
    private fun ease(t: Double) = t.coerceIn(0.0, 1.0).let { it * it * (3 - 2 * it) }
    private fun easeOut(t: Double) = 1 - (1 - t.coerceIn(0.0, 1.0)).pow(3)
    private fun easeIn(t: Double) = t.coerceIn(0.0, 1.0).pow(3)
    private const val WORK = 4.4
    private const val IDLE = 9.0

    /** The next blink of an idle avatar at or after time `t` (seconds): when its lids start and stop moving. Between
     *  blinks the rest pose doesn't change, so a still avatar is drawn once and animates only for these ~0.2 s.
     *  Same windows as Blocks.swift's nextBlink. */
    fun nextBlink(t: Double, seed: Int): Pair<Double, Double> {
        val u = (t + (seed % 97) * 1.13) % IDLE
        val base = t - u
        val windows = mutableListOf<DoubleArray>()
        for (b in listOf(1.4, 6.2, 6.45)) {
            val w = doubleArrayOf(b - 0.09 - 0.02, b + 0.09 + 0.02)
            val last = windows.lastOrNull()
            if (last != null && w[0] <= last[1] + 0.1) last[1] = w[1] else windows.add(w)
        }
        val w = windows.firstOrNull { it[1] > u } ?: doubleArrayOf(windows[0][0] + IDLE, windows[0][1] + IDLE)
        return Pair(base + maxOf(w[0], u), base + w[1])
    }

    private fun pose(working: Boolean, t: Double, seed: Int): Pose {
        val p = Pose()
        if (!working) {
            val u = (t + (seed % 97) * 1.13) % IDLE // idle: the rest pose, blinking
            for (b in listOf(1.4, 6.2, 6.45)) { val x = abs(u - b); if (x < 0.09) p.blink = min(p.blink, 0.1 + x / 0.09 * 0.9) }
            return p
        }
        val u = (t + (seed % 97) * 0.21) % WORK
        if (u < 0.35) { val c = sin(PI * seg(u, 0.0, 0.35)); p.o.sy = 1 - 0.13 * c; p.o.sx = 1 + 0.07 * c }
        if (u >= 0.35 && u < 1.15) { val up = seg(u, 0.35, 1.15); p.o.lift = 0.55 * sin(PI * up * 0.75); p.o.yaw = 2 * PI * easeIn(up); p.k = 1 + (0.42 - 1) * easeIn(up); p.o.sy *= 1 + 0.08 * sin(PI * up) }
        if (u >= 1.15 && u < 3.45) {
            p.split = if (u < 1.5) easeOut(seg(u, 1.15, 1.5)) else if (u < 3.1) 1.0 else 1 - ease(seg(u, 3.1, 3.45))
            p.k = 0.42; p.o.lift = 0.4 * (1 - p.split); p.o.yaw = (u - 1.15) * 2.2
        }
        if (u >= 3.45 && u < 4.1) { val d = seg(u, 3.45, 4.1); p.o.lift = 0.4 * (1 - easeIn(d)); p.o.yaw = 2 * PI * easeOut(d); p.k = 0.42 + (1 - 0.42) * easeOut(d) }
        if (u >= 4.1) { val l = seg(u, 4.1, 4.4); val sq = 0.16 * exp(-5 * l) * cos(PI * 3 * l); p.o.sy *= 1 - sq; p.o.sx *= 1 + sq * 0.6 }
        p.typing = u - 1.5
        return p
    }

    private class Item(val z: Double, val pts: List<Offset>, val fill: Color?, val stroke: Color?, val width: Float, val glow: Boolean, val edge: Boolean)

    /** tint repaints every part in the body's material, and the eyes. */
    private fun collect(list: MutableList<Item>, ch: Char, o: O, blink: Double, tint: Mat?) {
        val body = mutableListOf<Item>()
        val main = ch.parts[ch.main].m
        for (part in ch.parts) {
            val m = if (tint != null && part.m == main) tint else mats.getValue(part.m)
            for ((fi, f) in part.F.withIndex()) {
                val n = viewN(part.N[fi], o)
                if (n.z <= 0.0001) continue
                val pts = f.map { project(it, o) }
                body.add(Item(pts.sumOf { it.z } / pts.size, pts.map { Offset(it.x.toFloat(), it.y.toFloat()) }, if (part.glow) Color.White else shade(m, n), null, 0f, part.glow, mats[part.m]?.glow == true))
            }
        }
        list.addAll(body.sortedBy { it.z })
        for (d in ch.decals) {
            val cu = d.pts.sumOf { it.first } / d.pts.size; val cv = d.pts.sumOf { it.second } / d.pts.size
            if (viewN(d.s.n(cu, cv), o).z <= 0.05) continue
            val pts = d.pts.map { (u, v0) -> val v = d.blink?.let { it + (v0 - it) * blink } ?: v0; val p = project(d.s.at(u, v), o); Offset(p.x.toFloat(), p.y.toFloat()) }
            val eye = if (d.eye) tint?.eye else null
            list.add(Item(Double.POSITIVE_INFINITY, pts, d.fill?.let { eye ?: it }, d.stroke?.let { eye ?: it }, (d.width * o.scale).toFloat(), d.glow, false))
        }
    }

    /** Draws `ch` filling the DrawScope (a square); the character stands on a ground line near the bottom. */
    fun DrawScope.drawBlock(ch: Char, working: Boolean, t: Double, seed: Int, tint: Mat? = null) {
        val tinted = if (tintable(ch)) tint else null
        val size = this.size.width.toDouble()
        val p = pose(working, t, seed)
        // Fit: as large as the shape allows (tall ones leave room to hop), centred in the square.
        val b = ch.box
        val S = minOf(size * 0.5, size * 0.74 / (b[3] - b[2]), size * 0.86 / (b[1] - b[0]))
        val cx = size / 2 - S * (b[0] + b[1]) / 2; val gy = size * 0.5 - S * (b[2] + b[3]) / 2 + size * 0.02
        fun shadow(dx: Double, w: Double, lift: Double) {
            val l = min(1.0, lift / 0.5); val rx = (w * S * (1 - 0.35 * l)).toFloat(); val ry = (S * 0.11).toFloat()
            val c = Offset((cx + dx).toFloat(), (gy + size * 0.02).toFloat())
            scale(1f, ry / rx, c) { drawCircle(Brush.radialGradient(listOf(Color.Black.copy(alpha = (0.55 * (1 - 0.4 * l)).toFloat()), Color.Transparent), c, rx * 1.25f), rx * 1.25f, c) }
        }
        if (p.split > 0) {
            // Typing: three flat dots in the character's material, bouncing in turn.
            val m = tinted ?: mats.getValue(ch.parts[ch.main].m)
            val hi = Color(m.hi.x.toFloat(), m.hi.y.toFloat(), m.hi.z.toFloat()); val lo = Color(m.lo.x.toFloat(), m.lo.y.toFloat(), m.lo.z.toFloat())
            // Sized and centred by the frame, not the character: a compact character's scale would push the outer dots (and glow) past the edge.
            val D = min(S, size * 0.38); val mid = size / 2
            val spread = 0.95 * D * p.split; val r = D * (0.24 - 0.06 * p.split)
            for (j in 0 until 3) {
                val ph = p.typing * 2 * PI * 1.5 - j * 0.9
                val hop = if (p.split >= 1) max(0.0, sin(ph)) else 0.0; val sq = if (p.split >= 1) 0.14 * max(0.0, -sin(ph)) else 0.0
                val x = mid + (j - 1) * spread; val rx = r * (1 + sq * 0.6); val ry = r * (1 - sq)
                val y = gy - ry - (p.o.lift + hop * 0.3) * D
                shadow(mid - cx + (j - 1) * spread, r / S * 1.1, p.o.lift + hop * 0.3)
                val tl = Offset((x - rx).toFloat(), (y - ry).toFloat()); val sz = androidx.compose.ui.geometry.Size((2 * rx).toFloat(), (2 * ry).toFloat())
                if (m.glow) {
                    drawCircle(Brush.radialGradient(listOf(Color.White.copy(alpha = 0.35f), Color.Transparent), Offset(x.toFloat(), y.toFloat()), (rx * 1.5).toFloat()), (rx * 1.5).toFloat(), Offset(x.toFloat(), y.toFloat()))
                    drawOval(Color.White, tl, sz)
                } else drawOval(Brush.radialGradient(listOf(hi, lo), Offset((x - rx * 0.35).toFloat(), (y - ry * 0.45).toFloat()), (rx * 1.9).toFloat()), tl, sz)
            }
            return
        }
        val list = mutableListOf<Item>()
        val o = p.o.apply { sx *= p.k; sy *= p.k; scale = S; dx = cx; dy = gy }
        shadow(0.0, 0.62 * p.k, o.lift)
        collect(list, ch, o, p.blink, tinted)
        val glowW = max(1.0, size * 0.022).toFloat()
        for (it in list) {
            val path = Path().apply { it.pts.forEachIndexed { i, q -> if (i == 0) moveTo(q.x, q.y) else lineTo(q.x, q.y) } }
            if (it.stroke != null) {
                if (it.glow) for ((w, a) in listOf(4f to 0.07f, 2f to 0.14f)) drawPath(path, Color.White.copy(alpha = a), style = Stroke(it.width + glowW * w, cap = StrokeCap.Round, join = StrokeJoin.Round))
                drawPath(path, it.stroke, style = Stroke(max(0.8f, it.width), cap = StrokeCap.Round, join = StrokeJoin.Round))
            } else if (it.fill != null) {
                path.close()
                if (it.glow) for ((w, a) in listOf(4f to 0.07f, 2f to 0.14f)) drawPath(path, Color.White.copy(alpha = a), style = Stroke(glowW * w, join = StrokeJoin.Round))
                drawPath(path, it.fill)
                if (it.z.isFinite()) drawPath(path, it.fill, style = Stroke(0.6f, join = StrokeJoin.Round))
                if (it.edge) drawPath(path, Color.White.copy(alpha = 0.16f), style = Stroke(0.9f))
            }
        }
    }
}

/** A block character, alive: blinks while idle, or works (spins into three typing dots and back).
 *  Small avatars stay still unless working. */
@Composable
fun BlockAvatar(id: String, size: Dp, working: Boolean = false, seed: Int = 0, animated: Boolean = true, modifier: Modifier = Modifier, tint: Blocks.Mat? = null) {
    val ch = Blocks.char(id)
    // Idle avatars draw once and animate only through each blink; working ones run their loop every frame.
    val idle = animated && !working && size.value >= 30f
    var blinkAt by remember { mutableStateOf<Double?>(null) } // the clock during a blink; null between blinks
    LaunchedEffect(idle, seed) {
        blinkAt = null
        if (!idle) return@LaunchedEffect
        while (true) {
            val now = System.currentTimeMillis() / 1000.0
            val (start, end) = Blocks.nextBlink(now, seed)
            delay(((start - now) * 1000).toLong())
            while (System.currentTimeMillis() / 1000.0 < end) withFrameMillis { blinkAt = System.currentTimeMillis() / 1000.0 }
            blinkAt = null
        }
    }
    // Working: one long linear clock (a multiple of both loops), so the motion never jumps when it restarts.
    val work = if (animated && working) rememberInfiniteTransition(label = "block").animateFloat(0f, 396f, infiniteRepeatable(tween(396_000, easing = LinearEasing), RepeatMode.Restart), label = "t").value.toDouble() else null
    val t = work ?: blinkAt
    // Between blinks, avatars stand in the rest pose (seed 0), facing the same way as the logo.
    Canvas(modifier.size(size)) { with(Blocks) { drawBlock(ch, working, t ?: 0.3, if (t != null) seed else 0, tint) } }
}
