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
    )
    /** Colours a bot can wear, picked in its editor and saved as its tone. Any other tone keeps the character's own colours. Same list as the Mac's. */
    val tints = listOf(
        Triple("Blush", "#FFD0E0", Mat(rgb("#ffd0e0"), rgb("#a3476b"), hex("#3a0f22"))),
        Triple("Peach", "#FFD8B8", Mat(rgb("#ffd8b8"), rgb("#b0612a"), hex("#3a1c08"))),
        Triple("Pistachio", "#E2F5B8", Mat(rgb("#e2f5b8"), rgb("#6a8a22"), hex("#222c08"))),
        Triple("Aqua", "#BDF0F0", Mat(rgb("#bdf0f0"), rgb("#2a7f86"), hex("#0b2a2d"))),
        Triple("Orchid", "#F3C9F2", Mat(rgb("#f3c9f2"), rgb("#8e3f8c"), hex("#2e0c2d"))),
    )
    fun tint(tone: String): Mat? = tints.firstOrNull { it.second.equals(tone, ignoreCase = true) }?.third
    /** The dark, glowing characters stay dark: their white eyes would vanish on a pastel body. */
    fun tintable(ch: Char) = mats[ch.parts[ch.main].m]?.glow == false
    /** A character's own body colour, as a tone ("Original" in the editor). */
    fun ownTone(ch: Char): String = mats.getValue(ch.parts[ch.main].m).hi.let { "#%02X%02X%02X".format(Math.round(it.x * 255), Math.round(it.y * 255), Math.round(it.z * 255)) }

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
    private fun revolve(profile: List<UV>, n: Int = 28): List<Face> {
        val rings = profile.map { (r, y) -> List(n) { i -> val a = i.toDouble() / n * 2 * PI; V3(r * sin(a), y, r * cos(a)) } }
        val F = mutableListOf<Face>()
        for (k in 0 until rings.size - 1) for (i in 0 until n) {
            val j = (i + 1) % n
            val f = mutableListOf<V3>()
            for (p in listOf(rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i])) {
                val last = f.lastOrNull()
                if (last == null || sqrt((p - last) dot (p - last)) > 1e-6) f.add(p)
            }
            if (f.size >= 3) F.add(f)
        }
        if (profile.last().first > 1e-3) F.add(rings.last())
        if (profile.first().first > 1e-3) F.add(rings.first().reversed())
        return F
    }
    private fun cyl(r: Double, h: Double, y0: Double = 0.0) = revolve(listOf(r to y0, r to y0 + h))
    private fun sphere(r: Double, cy: Double, k: Int = 12): List<Face> {
        val p = MutableList(k + 1) { i -> val a = -PI / 2 + i.toDouble() / k * PI; (r * cos(a)) to (cy + r * sin(a)) }
        p[0] = 0.0 to p[0].second; p[k] = 0.0 to p[k].second
        return revolve(p, 24)
    }
    private fun capsule(r: Double, h: Double, y0: Double = 0.0, k: Int = 7): List<Face> {
        val p = mutableListOf<UV>()
        for (i in 0..k) { val a = -PI / 2 + i.toDouble() / k * PI / 2; p.add((r * cos(a) + 1e-4) to (y0 + r + r * sin(a))) }
        for (i in 0..k) { val a = i.toDouble() / k * PI / 2; p.add((r * cos(a) + 1e-4) to (y0 + h - r + r * sin(a))) }
        p[0] = 0.0 to p[0].second; p[p.size - 1] = 0.0 to p[p.size - 1].second
        return revolve(p)
    }
    private fun extrude(poly: List<UV>, depth: Double, alongX: Boolean = false): List<Face> {
        val h = depth / 2
        fun P(a: Double, y: Double, s: Double) = if (alongX) V3(s, y, -a) else V3(a, y, s)
        val F = mutableListOf(poly.map { P(it.first, it.second, h) }, poly.map { P(it.first, it.second, -h) }.reversed())
        for (i in poly.indices) {
            val j = (i + 1) % poly.size
            F.add(listOf(P(poly[j].first, poly[j].second, h), P(poly[i].first, poly[i].second, h), P(poly[i].first, poly[i].second, -h), P(poly[j].first, poly[j].second, -h)))
        }
        return F
    }
    private fun List<Face>.moved(d: V3) = map { f -> f.map { it + d } }

    // ---- decal surfaces: (u, v) -> point, v grows downward ----
    class Surf(val at: (Double, Double) -> V3, val n: (Double, Double) -> V3)
    private const val FACE = 0.62
    private fun front(z: Double) = Surf({ u, v -> V3(u, -v, z) }, { _, _ -> V3(0.0, 0.0, 1.0) })
    private fun top(y: Double) = Surf({ u, v -> V3(u, y, v) }, { _, _ -> V3(0.0, 1.0, 0.0) })
    private fun cylY(r: Double) = Surf({ u, v -> val a = u / r + FACE; V3(r * sin(a), -v, r * cos(a)) }, { u, _ -> val a = u / r + FACE; V3(sin(a), 0.0, cos(a)) })
    private fun sph(R: Double, cy: Double) = Surf(
        { u, v -> val a = u / R + FACE; val lat = (-v - cy) / R; V3(R * cos(lat) * sin(a), cy + R * sin(lat), R * cos(lat) * cos(a)) },
        { u, v -> val a = u / R + FACE; val lat = (-v - cy) / R; V3(cos(lat) * sin(a), sin(lat), cos(lat) * cos(a)) })
    private fun cylX(r: Double, cy: Double) = Surf({ u, v -> val a = (-v - cy) / r; V3(u, cy + r * sin(a), r * cos(a)) }, { _, v -> val a = (-v - cy) / r; V3(0.0, sin(a), cos(a)) })
    private fun cone(r0: Double, h: Double) = Surf(
        { u, v -> val y = -v; val r = r0 * (1 - y / h); val a = u / 0.45 + FACE; V3(r * sin(a), y, r * cos(a)) },
        { u, _ -> val a = u / 0.45 + FACE; V3(sin(a), 0.45, cos(a)).norm() })

    // ---- eye shapes in (u, v) ----
    private fun ellipse(cx: Double, cy: Double, rx: Double, ry: Double, n: Int = 16) = List(n) { i -> val a = i.toDouble() / n * 2 * PI; (cx + rx * cos(a)) to (cy + ry * sin(a)) }
    private fun rrect(cx: Double, cy: Double, w: Double, h: Double, r0: Double, n: Int = 5): List<UV> {
        val r = minOf(r0, w / 2, h / 2)
        val cs = listOf(Triple(cx + w / 2 - r, cy - h / 2 + r, -PI / 2), Triple(cx + w / 2 - r, cy + h / 2 - r, 0.0), Triple(cx - w / 2 + r, cy + h / 2 - r, PI / 2), Triple(cx - w / 2 + r, cy - h / 2 + r, PI))
        return cs.flatMap { (x, y, a0) -> (0..n).map { i -> val a = a0 + i.toDouble() / n * PI / 2; (x + r * cos(a)) to (y + r * sin(a)) } }
    }
    private fun arc(cx: Double, cy: Double, w: Double, up: Boolean, n: Int = 10) = (0..n).map { i -> val t = i.toDouble() / n * 2 - 1; (cx + t * w) to (cy + (if (up) -1 else 1) * (1 - t * t) * w * 0.8) }
    private fun tri(cx: Double, cy: Double, s: Double) = listOf(cx to cy - s / 2, (cx + s * 0.55) to (cy + s / 2), (cx - s * 0.55) to (cy + s / 2))
    private fun almond(cx: Double, cy: Double, w: Double, h: Double, n: Int = 10): List<UV> {
        val P = (0..n).map { i -> val t = i.toDouble() / n * 2 - 1; (cx + t * w) to (cy - (1 - t * t) * h) }.toMutableList()
        for (i in n - 1 downTo 1) { val t = i.toDouble() / n * 2 - 1; P.add((cx + t * w) to (cy + (1 - t * t) * h)) }
        return P
    }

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

    private fun eyes(kind: String, s: Surf, cy: Double, gap: Double, size: Double, m: Mat, look: UV = 0.0 to 0.0): List<Decal> {
        val col = m.eye; val glow = m.glow; val out = mutableListOf<Decal>()
        for (x in listOf(-gap / 2, gap / 2)) when (kind) {
            "squircle" -> {
                out.add(Decal(s, rrect(x, cy, size * 0.8, size, size * 0.3), col, glow = glow, blink = cy, eye = true))
                if (!glow) out.add(Decal(s, ellipse(x + size * 0.16 + look.first, cy - size * 0.2 + look.second, size * 0.11, size * 0.11, 8), Color.White, blink = cy))
            }
            "pill" -> out.add(Decal(s, rrect(x, cy, size * 0.42, size, size * 0.21), col, glow = glow, blink = cy, eye = true))
            "round", "dot" -> {
                out.add(Decal(s, ellipse(x, cy, if (kind == "dot") size / 2 else size * 0.42, size / 2), col, glow = glow, blink = cy, eye = true))
                if (!glow) out.add(Decal(s, ellipse(x + size * 0.14, cy - size * 0.16, size * 0.13, size * 0.13, 8), Color.White, blink = cy))
            }
            "happy" -> out.add(Decal(s, arc(x, cy + size * 0.15, size * 0.5, true), stroke = col, width = size * 0.24, glow = glow, blink = cy, eye = true))
            "sleepy" -> out.add(Decal(s, arc(x, cy - size * 0.1, size * 0.5, false), stroke = col, width = size * 0.22, glow = glow, blink = cy, eye = true))
            "tri" -> out.add(Decal(s, tri(x, cy, size), col, glow = glow, blink = cy, eye = true))
            "almond" -> {
                out.add(Decal(s, almond(x, cy, size * 0.6, size * 0.42), col, blink = cy, eye = true))
                out.add(Decal(s, ellipse(x, cy, size * 0.07, size * 0.3, 8), hex("#e9d27a"), blink = cy))
            }
        }
        return out
    }
    private fun blush(s: Surf, cy: Double, gap: Double, r: Double) = listOf(-gap / 2, gap / 2).map { Decal(s, ellipse(it, cy, r, r * 0.55), Color(1f, 0.55f, 0.55f, 0.3f), soft = true) }

    val chars: List<Char> by lazy {
        fun m(k: String) = mats.getValue(k)
        val glowWhite = Mat(V3(0.0, 0.0, 0.0), V3(0.0, 0.0, 0.0), Color.White, true)
        val ear = revolve(listOf(0.17 to 0.0, 0.001 to 0.34), 4)
        val loaf = capsule(0.42, 1.7, -0.85).map { f -> f.map { p -> V3(-p.y, p.x + 0.42, p.z) } }
        val C = mutableListOf<Char>()
        fun def(name: String, note: String, parts: List<Part>, decals: List<Decal>, main: Int = 0) = C.add(Char("block_" + name.lowercase(), name, note, parts, decals, main))
        val dark = hex("#1c1c20")
        def("Cube", "Square eyes for a square body.", listOf(Part(box(1.0, 1.0, 1.0), "sky")), eyes("squircle", front(0.5), -0.6, 0.34, 0.24, m("sky"), 0.02 to -0.01))
        def("Pillar", "Tall and quiet. One slit, near the top.", listOf(Part(box(0.6, 1.85, 0.6), "obs")), listOf(Decal(front(0.3), rrect(0.0, -1.48, 0.36, 0.08, 0.04), Color.White, glow = true, blink = -1.48)))
        def("Slab", "Low, wide, half asleep.", listOf(Part(box(1.3, 0.55, 1.3), "bone")), eyes("sleepy", front(0.65), -0.33, 0.46, 0.16, m("bone")) + blush(front(0.65), -0.2, 0.62, 0.09))
        def("Can", "Round eyes that wrap the curve.", listOf(Part(cyl(0.52, 1.05), "lilac")), eyes("round", cylY(0.52), -0.64, 0.34, 0.22, m("lilac")))
        def("Stack", "Head on a body. Looks up at you.", listOf(Part(box(1.15, 0.6, 1.15), "grey"), Part(box(0.68, 0.62, 0.68, 0.6), "sand")), eyes("dot", front(0.34), -0.95, 0.24, 0.12, m("sand"), 0.01 to -0.02), main = 1)
        def("Obsidian", "Black cube, glowing eyes.", listOf(Part(box(1.0, 1.0, 1.0), "obs")), eyes("pill", front(0.5), -0.6, 0.32, 0.3, m("obs")))
        def("Beacon", "Antenna up, always listening.", listOf(Part(box(0.95, 0.95, 0.95), "slate"), Part(cyl(0.03, 0.42, 0.95), "slate"), Part(sphere(0.1, 1.43), "obs", glow = true)), eyes("dot", front(0.475), -0.58, 0.3, 0.13, m("slate")))
        def("Capsule", "A pill with a visor. Focused.", listOf(Part(capsule(0.46, 1.75), "coral")), listOf(
            Decal(cylY(0.46), rrect(0.0, -1.15, 0.7, 0.3, 0.15), dark),
            Decal(cylY(0.46), rrect(-0.12, -1.15, 0.13, 0.08, 0.04), Color.White, glow = true, blink = -1.15),
            Decal(cylY(0.46), rrect(0.12, -1.15, 0.13, 0.08, 0.04), Color.White, glow = true, blink = -1.15)))
        def("Totem", "Two drums. The top one thinks.", listOf(Part(cyl(0.55, 0.6), "lilac"), Part(cyl(0.4, 0.55, 0.6), "lilac")), eyes("round", cylY(0.4), -0.9, 0.26, 0.17, m("lilac")), main = 1)
        def("Tent", "A prism. Its eyes point too.", listOf(Part(extrude(listOf(-0.65 to 0.0, 0.65 to 0.0, 0.0 to 1.1), 1.25), "sand")), eyes("tri", front(0.625), -0.32, 0.36, 0.17, m("sand")))
        def("Lens", "Looks up. One wide eye.", listOf(Part(cyl(0.62, 0.4), "obs")), listOf(
            Decal(top(0.401), ellipse(0.0, 0.0, 0.36, 0.36, 28), hex("#050506")),
            Decal(top(0.402), ellipse(0.0, 0.0, 0.12, 0.12, 20), Color.White, glow = true, blink = 0.0)))
        def("Cat", "Ears up, slit eyes.", listOf(Part(box(0.95, 0.95, 0.95), "butter"), Part(ear.moved(V3(-0.3, 0.95, 0.05)), "butter"), Part(ear.moved(V3(0.3, 0.95, 0.05)), "butter")), eyes("almond", front(0.475), -0.55, 0.36, 0.2, m("butter")))
        def("Walker", "A box that walks.", listOf(Part(box(0.85, 0.8, 0.85, 0.42), "mint"), Part(box(0.14, 0.45, 0.14, o = V3(-0.2, 0.0, 0.1)), "mint"), Part(box(0.14, 0.45, 0.14, o = V3(0.2, 0.0, 0.1)), "mint")), eyes("squircle", front(0.425), -0.85, 0.3, 0.2, m("mint"), 0.03 to 0.0))
        def("Jar", "Wide jar, lid on. Content.", listOf(Part(cyl(0.62, 0.72), "mint"), Part(cyl(0.5, 0.08, 0.72), "mint"), Part(sphere(0.09, 0.84), "mint")), eyes("happy", cylY(0.62), -0.42, 0.36, 0.14, m("mint")) + blush(cylY(0.62), -0.27, 0.52, 0.08))
        def("Tall", "Tall and a bit serious.", listOf(Part(box(0.72, 1.55, 0.72), "butter")), eyes("dot", front(0.36), -1.12, 0.26, 0.12, m("butter")) + listOf(
            Decal(front(0.36), listOf(-0.2 to -1.27, -0.07 to -1.3), stroke = hex("#3a332b"), width = 0.04),
            Decal(front(0.36), listOf(0.07 to -1.3, 0.2 to -1.27), stroke = hex("#3a332b"), width = 0.04)))
        def("Moon", "Dark sphere, smiling eyes.", listOf(Part(sphere(0.62, 0.62), "obs")), eyes("happy", sph(0.62, 0.62), -0.8, 0.34, 0.14, m("obs")))
        def("Cone", "Pointy hat, pointy eyes.", listOf(Part(revolve(listOf(0.58 to 0.0, 0.001 to 1.3)), "sand"), Part(sphere(0.09, 1.34), "bone")), eyes("tri", cone(0.58, 1.3), -0.42, 0.26, 0.15, m("sand")))
        def("Bell", "Dome on a rim. Surprised.", listOf(Part(revolve(listOf(0.001 to 0.0, 0.62 to 0.0, 0.62 to 0.07, 0.45 to 0.1, 0.45 to 0.55, 0.4 to 0.82, 0.28 to 1.0, 0.12 to 1.08, 0.001 to 1.1)), "coral")),
            eyes("round", cylY(0.45), -0.55, 0.26, 0.15, m("slate")) + Decal(cylY(0.45), ellipse(0.0, -0.33, 0.04, 0.05, 10), hex("#161b24")))
        def("Pilot", "Helmet visor, eyes behind glass.", listOf(Part(box(1.0, 1.0, 1.0), "grey")), listOf(Decal(front(0.5), rrect(0.0, -0.58, 0.82, 0.38, 0.14), dark)) + eyes("squircle", front(0.501), -0.58, 0.3, 0.13, glowWhite))
        def("Screen", "Its face is a screen.", listOf(Part(box(1.05, 0.95, 1.05), "sky")), listOf(
            Decal(front(0.525), rrect(0.0, -0.5, 0.86, 0.68, 0.08), hex("#141418")),
            Decal(front(0.526), rrect(-0.18, -0.58, 0.1, 0.18, 0.0), Color.White, glow = true, blink = -0.58),
            Decal(front(0.526), rrect(0.18, -0.58, 0.1, 0.18, 0.0), Color.White, glow = true, blink = -0.58),
            Decal(front(0.526), rrect(0.0, -0.32, 0.24, 0.06, 0.0), Color.White, glow = true)))
        def("Ramp", "A wedge. Leans in.", listOf(Part(extrude(listOf(-0.6 to 0.0, 0.6 to 0.0, 0.6 to 1.15, -0.6 to 0.5), 1.1, alongX = true), "sage")), eyes("round", front(0.6), -0.3, 0.34, 0.14, m("sage")))
        def("Loaf", "Long and comfy. Small eyes.", listOf(Part(loaf, "sand")), eyes("dot", cylX(0.42, 0.42), -0.5, 0.3, 0.1, m("sand")) + Decal(cylX(0.42, 0.42), arc(0.0, -0.38, 0.06, false, 6), stroke = hex("#2e1d13"), width = 0.025))
        C
    }

    fun char(id: String) = chars.firstOrNull { it.id == id } ?: chars[0]
    const val GORK = "block_screen"
    fun isBlock(character: String) = character.startsWith("block_")
    /** The character a bot wears: its own pick, or (for bots made before blocks) one chosen from its old look. Same pick as the Mac. */
    fun resolve(character: String, tone: String): String {
        if (isBlock(character)) return character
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
                body.add(Item(pts.sumOf { it.z } / pts.size, pts.map { Offset(it.x.toFloat(), it.y.toFloat()) }, if (part.glow) Color.White else shade(m, n), null, 0f, part.glow, part.m == "obs"))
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
