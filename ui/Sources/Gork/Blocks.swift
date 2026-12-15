import SwiftUI
import simd

/// Block characters: small 3D models (boxes, revolved and extruded shapes) drawn live with flat shading,
/// orthographic view and a fixed light, like the design canvas "Idle and working, in 3D".
/// Same math as Android's Blocks.kt; keep the two in step.
enum Blocks {
    typealias V = SIMD3<Double>
    typealias UV = SIMD2<Double>

    struct Mat { let hi: V; let lo: V; let eye: Color; var glow = false }
    static func rgb(_ h: String) -> V {
        let v = UInt64(h.dropFirst(), radix: 16) ?? 0
        return V(Double((v >> 16) & 255), Double((v >> 8) & 255), Double(v & 255)) / 255
    }
    static let mats: [String: Mat] = [
        "grey": Mat(hi: rgb("#f6f6f8"), lo: rgb("#4c4c54"), eye: Color(hex: "#1c1c20")),
        "obs": Mat(hi: rgb("#6a6a74"), lo: rgb("#1c1c20"), eye: .white, glow: true),
        "bone": Mat(hi: rgb("#f8f4ed"), lo: rgb("#7b7368"), eye: Color(hex: "#3a332b")),
        "slate": Mat(hi: rgb("#eef2f8"), lo: rgb("#414b5c"), eye: Color(hex: "#161b24")),
        "sand": Mat(hi: rgb("#f8e6d7"), lo: rgb("#6f4a36"), eye: Color(hex: "#2e1d13")),
        "sage": Mat(hi: rgb("#edf2ea"), lo: rgb("#4e5c46"), eye: Color(hex: "#1b2218")),
        "sky": Mat(hi: rgb("#bcdcff"), lo: rgb("#2c5c9c"), eye: Color(hex: "#0e1c33")),
        "coral": Mat(hi: rgb("#ffc2b3"), lo: rgb("#a5463a"), eye: Color(hex: "#3a1510")),
        "mint": Mat(hi: rgb("#bdeed3"), lo: rgb("#2c7653"), eye: Color(hex: "#0e2a1c")),
        "butter": Mat(hi: rgb("#ffe7a3"), lo: rgb("#9c7420"), eye: Color(hex: "#3a2a08")),
        "lilac": Mat(hi: rgb("#d8ccff"), lo: rgb("#5a489c"), eye: Color(hex: "#1e1638")),
        "blush": Mat(hi: rgb("#ffd0e0"), lo: rgb("#a3476b"), eye: Color(hex: "#3a0f22")),
        "peach": Mat(hi: rgb("#ffd8b8"), lo: rgb("#b0612a"), eye: Color(hex: "#3a1c08")),
        "pist": Mat(hi: rgb("#e2f5b8"), lo: rgb("#6a8a22"), eye: Color(hex: "#222c08")),
        "aqua": Mat(hi: rgb("#bdf0f0"), lo: rgb("#2a7f86"), eye: Color(hex: "#0b2a2d")),
        "orchid": Mat(hi: rgb("#f3c9f2"), lo: rgb("#8e3f8c"), eye: Color(hex: "#2e0c2d")),
        "ink": Mat(hi: rgb("#3a3a42"), lo: rgb("#101014"), eye: .white, glow: true),
        "red": Mat(hi: rgb("#ff8a8a"), lo: rgb("#9a1a1a"), eye: Color(hex: "#3a0808")),
        "choc": Mat(hi: rgb("#c08a68"), lo: rgb("#4a2a18"), eye: .white),
    ]
    /// Colours a bot can wear, picked in its editor and saved as its tone. Each paints the whole cube.
    static let tints: [(name: String, hex: String, mat: Mat)] = [("Sky", "sky"), ("Mint", "mint"), ("Butter", "butter"), ("Coral", "coral"), ("Lilac", "lilac"), ("Blush", "blush")]
        .map { name, k in (name, ownHex(mats[k]!), mats[k]!) }
    /// Pastels offered before; bots that wear one keep it.
    private static let oldTints = ["peach", "pist", "aqua", "orchid"].map { (ownHex(mats[$0]!), mats[$0]!) }
    static func tint(_ tone: String) -> Mat? {
        (tints.map { ($0.hex, $0.mat) } + oldTints).first { $0.0.caseInsensitiveCompare(tone) == .orderedSame }?.1
    }
    private static func ownHex(_ m: Mat) -> String {
        let v = m.hi * 255
        return String(format: "#%02X%02X%02X", Int(v.x.rounded()), Int(v.y.rounded()), Int(v.z.rounded()))
    }
    /// The dark, glowing characters stay dark: their white eyes would vanish on a pastel body.
    static func tintable(_ ch: Char) -> Bool { !(mats[ch.parts[ch.main].m]?.glow ?? true) }

    static let light = simd_normalize(V(-0.45, 0.75, 0.85))
    static func shade(_ m: Mat, _ n: V) -> Color {
        let i = min(1, max(0, simd_dot(n, light)))
        let c = m.lo + (m.hi - m.lo) * (0.1 + 0.9 * pow(i, 0.75))
        return Color(red: c.x, green: c.y, blue: c.z)
    }

    // MARK: meshes (faces wound outward)

    static func box(_ w: Double, _ h: Double, _ d: Double, y0: Double = 0, at o: V = .zero) -> [[V]] {
        let x = w / 2, z = d / 2, y1 = y0 + h
        let f: [[V]] = [
            [V(-x, y1, -z), V(-x, y1, z), V(x, y1, z), V(x, y1, -z)],
            [V(-x, y0, z), V(-x, y0, -z), V(x, y0, -z), V(x, y0, z)],
            [V(-x, y0, z), V(x, y0, z), V(x, y1, z), V(-x, y1, z)],
            [V(x, y0, -z), V(-x, y0, -z), V(-x, y1, -z), V(x, y1, -z)],
            [V(x, y0, z), V(x, y0, -z), V(x, y1, -z), V(x, y1, z)],
            [V(-x, y0, -z), V(-x, y0, z), V(-x, y1, z), V(-x, y1, -z)],
        ]
        return f.map { $0.map { $0 + o } }
    }
    /// A square-based pyramid standing at `o` (ears, hats, crown points).
    static func pyramid(_ s: Double, _ h: Double, at o: V) -> [[V]] {
        let x = s / 2, b = [V(-x, 0, x), V(x, 0, x), V(x, 0, -x), V(-x, 0, -x)].map { $0 + o }, t = o + V(0, h, 0)
        return (0..<4).map { [b[$0], b[($0 + 1) % 4], t] }
    }

    // MARK: decal surfaces: (u, v) -> point, v grows downward

    struct Surf { let at: (Double, Double) -> V; let n: (Double, Double) -> V }
    static func front(_ z: Double) -> Surf { Surf(at: { V($0, -$1, z) }, n: { _, _ in V(0, 0, 1) }) }
    static func top(_ y: Double) -> Surf { Surf(at: { V($0, y, $1) }, n: { _, _ in V(0, 1, 0) }) }

    struct Decal {
        let s: Surf; let pts: [UV]
        var fill: Color? = nil; var stroke: Color? = nil; var width = 0.0
        var glow = false; var blink: Double? = nil; var soft = false
        /// Drawn in the body's eye colour, so it follows a tint.
        var eye = false
    }
    struct Part {
        let F: [[V]]; let m: String; var glow = false
        let N: [V]
        init(F: [[V]], m: String, glow: Bool = false) {
            self.F = F; self.m = m; self.glow = glow
            N = F.map { simd_normalize(simd_cross($0[1] - $0[0], $0[2] - $0[0])) }
        }
    }
    struct Char {
        let id, name, note: String; let parts: [Part]; let decals: [Decal]; var main = 0
        /// Its outline at rest, in view units (y down, ground at 0), so every character can be fitted to its frame.
        let box: (minX: Double, maxX: Double, minY: Double, maxY: Double)
        init(id: String, name: String, note: String, parts: [Part], decals: [Decal], main: Int = 0) {
            self.id = id; self.name = name; self.note = note; self.parts = parts; self.decals = decals; self.main = main
            let pts = parts.flatMap { $0.F.flatMap { $0 } }.map { Blocks.project($0, O()) }
            box = (pts.map(\.x).min()!, pts.map(\.x).max()!, pts.map(\.y).min()!, pts.map(\.y).max()!)
        }
    }

    // MARK: the characters

    /// Every character is a cube, read from BlockCubes.swift (made by assets/cubes.py, shared with Android).
    static let chars: [Char] = cubeData.map { row in
        let j = try! JSONSerialization.jsonObject(with: Data(row.utf8)) as! [String: Any]
        let parts = (j["parts"] as! [[Any]]).map { p -> Part in
            let n = p.compactMap { ($0 as? NSNumber)?.doubleValue }, at = V(n[n.count - 4], n[n.count - 3], n[n.count - 2])
            let F = p[0] as! String == "box" ? box(n[0], n[1], n[2], y0: n[3], at: at) : pyramid(n[0], n[1], at: at)
            return Part(F: F, m: p[p.count - 2] as! String, glow: n.last! == 1)
        }
        let decals = (j["decals"] as! [[String: Any]]).map { d -> Decal in
            let at = (d["at"] as! NSNumber).doubleValue, p = (d["p"] as! [NSNumber]).map(\.doubleValue)
            let alpha = (d["a"] as? NSNumber)?.doubleValue ?? 1
            return Decal(s: d["s"] as! String == "t" ? top(at) : front(at), pts: stride(from: 0, to: p.count, by: 2).map { UV(p[$0], p[$0 + 1]) },
                         fill: (d["f"] as? String).map { Color(hex: $0).opacity(alpha) }, stroke: (d["k"] as? String).map { Color(hex: $0) },
                         width: (d["w"] as? NSNumber)?.doubleValue ?? 0, glow: d["g"] != nil, blink: (d["b"] as? NSNumber)?.doubleValue,
                         soft: d["a"] != nil, eye: d["e"] != nil)
        }
        return Char(id: j["id"] as! String, name: j["name"] as! String, note: j["note"] as! String, parts: parts, decals: decals)
    }

    static func char(_ id: String) -> Char { chars.first { $0.id == id } ?? chars[0] }
    /// Gork's own character.
    static let gork = "block_screen"
    static func isBlock(_ character: String) -> Bool { character.hasPrefix("block_") }
    /// Avatars no other bot wears, Gork's left out. Once every one is taken, all of them.
    static func free(taken: Set<String>) -> [String] {
        let all = chars.map(\.id).filter { $0 != gork }, open = all.filter { !taken.contains($0) }
        return open.isEmpty ? all : open
    }
    /// The same name always suggests the same avatar and colour.
    static func nameSeed(_ s: String) -> Int {
        s.lowercased().unicodeScalars.reduce(7) { ($0 &* 31 &+ Int($1.value)) & 0x7FFFFFFF }
    }
    /// The character a bot wears: its own pick, or (for bots made before blocks) one chosen from its old look.
    static func resolve(_ character: String, tone: String) -> String {
        if chars.contains(where: { $0.id == character }) { return character }
        if character == "aura_gork" { return gork }
        let seed = (tone + character).unicodeScalars.reduce(UInt32(7)) { $0 &* 31 &+ $1.value }
        let pool = chars.filter { $0.id != gork }
        return pool[Int(seed % UInt32(pool.count))].id
    }

    // MARK: view and motion

    static let pitch = 0.52, yaw0 = -0.62
    struct O { var yaw = 0.0, sx = 1.0, sy = 1.0, lift = 0.0, tilt = 0.0, scale = 1.0, dx = 0.0, dy = 0.0 }

    static func rotY(_ p: V, _ a: Double) -> V { V(p.x * cos(a) + p.z * sin(a), p.y, -p.x * sin(a) + p.z * cos(a)) }
    static func rotX(_ p: V, _ a: Double) -> V { V(p.x, p.y * cos(a) - p.z * sin(a), p.y * sin(a) + p.z * cos(a)) }
    static func rotZ(_ p: V, _ a: Double) -> V { V(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a), p.z) }

    static func project(_ p: V, _ o: O) -> V {
        var q = rotY(rotZ(V(p.x * o.sx, p.y * o.sy, p.z * o.sx), o.tilt), yaw0 + o.yaw)
        q.y += o.lift
        q = rotX(q, pitch)
        return V(q.x * o.scale + o.dx, -q.y * o.scale + o.dy, q.z)
    }
    static func viewN(_ n: V, _ o: O) -> V { simd_normalize(rotX(rotY(rotZ(V(n.x / o.sx, n.y / o.sy, n.z / o.sx), o.tilt), yaw0 + o.yaw), pitch)) }

    struct Pose { var o = O(); var k = 1.0; var split = 0.0; var blink = 1.0; var typing = 0.0 }
    static func seg(_ t: Double, _ a: Double, _ b: Double) -> Double { min(1, max(0, (t - a) / (b - a))) }
    static func ease(_ t: Double) -> Double { let t = min(1, max(0, t)); return t * t * (3 - 2 * t) }
    static func easeOut(_ t: Double) -> Double { let t = min(1, max(0, t)); return 1 - pow(1 - t, 3) }
    static func easeIn(_ t: Double) -> Double { let t = min(1, max(0, t)); return t * t * t }

    static let workLoop = 4.4, idleLoop = 9.0
    /// When in the idle loop each blink is at its deepest, and how long either side of it the lids move.
    static let blinks = [1.4, 6.2, 6.45], blinkHalf = 0.09
    static func idleOffset(_ seed: Int) -> Double { Double(seed % 97) * 1.13 }

    /// The next blink of an idle avatar at or after time `t`: when its lids start and stop moving. Between blinks the
    /// rest pose doesn't change, so a still avatar is drawn once and animates only for these ~0.2 s.
    static func nextBlink(after t: Double, seed: Int) -> (start: Double, end: Double, shut: [Double]) {
        let u = (t + idleOffset(seed)).truncatingRemainder(dividingBy: idleLoop), base = t - u
        // Merge blinks whose windows overlap or nearly touch (6.2 and 6.45 are a double blink).
        var windows: [(Double, Double)] = []
        for b in blinks {
            let w = (b - blinkHalf - 0.02, b + blinkHalf + 0.02)
            if let last = windows.last, w.0 <= last.1 + 0.1 { windows[windows.count - 1].1 = w.1 } else { windows.append(w) }
        }
        let w = windows.first { $0.1 > u } ?? (windows[0].0 + idleLoop, windows[0].1 + idleLoop)
        // The moments the eyes are fully shut in this window (two for a double blink), in the same clock as t.
        let shut = (blinks + blinks.map { $0 + idleLoop }).filter { $0 >= w.0 && $0 <= w.1 }.map { base + $0 }
        return (base + max(w.0, u), base + w.1, shut)
    }
    /// Idle: blink, look around, breathe, hop (or spin, every other loop). Working: spin up, split into three
    /// typing copies of the main part, merge back, land.
    /// Idle is the rest pose with blinks. blinkOnly keeps that even while working (the sidebar).
    static func pose(working: Bool, t: Double, seed: Int, blinkOnly: Bool = false) -> Pose {
        var p = Pose()
        let off = idleOffset(seed)
        if !working || blinkOnly {
            let u = (t + off).truncatingRemainder(dividingBy: idleLoop)
            for b in blinks { let x = abs(u - b); if x < blinkHalf { p.blink = min(p.blink, 0.1 + x / blinkHalf * 0.9) } }
            return p
        }
        let u = max(0, t).truncatingRemainder(dividingBy: workLoop) // t: time since work began, so it always opens with the spin-up
        if u < 0.35 { let c = sin(.pi * seg(u, 0, 0.35)); p.o.sy = 1 - 0.13 * c; p.o.sx = 1 + 0.07 * c }
        if u >= 0.35 && u < 1.15 {
            let up = seg(u, 0.35, 1.15)
            p.o.lift = 0.55 * sin(.pi * up * 0.75); p.o.yaw = 2 * .pi * easeIn(up); p.k = 1 + (0.42 - 1) * easeIn(up); p.o.sy *= 1 + 0.08 * sin(.pi * up)
        }
        if u >= 1.15 && u < 3.45 {
            p.split = u < 1.5 ? easeOut(seg(u, 1.15, 1.5)) : u < 3.1 ? 1 : 1 - ease(seg(u, 3.1, 3.45))
            p.k = 0.42; p.o.lift = 0.4 * (1 - p.split); p.o.yaw = (u - 1.15) * 2.2
        }
        if u >= 3.45 && u < 4.1 {
            let d = seg(u, 3.45, 4.1)
            p.o.lift = 0.4 * (1 - easeIn(d)); p.o.yaw = 2 * .pi * easeOut(d); p.k = 0.42 + (1 - 0.42) * easeOut(d)
        }
        if u >= 4.1 { let l = seg(u, 4.1, 4.4), sq = 0.16 * exp(-5 * l) * cos(.pi * 3 * l); p.o.sy *= 1 - sq; p.o.sx *= 1 + sq * 0.6 }
        p.typing = u - 1.5
        return p
    }

    struct Item { var z: Double; var pts: [CGPoint]; var fill: Color?; var stroke: Color?; var width: CGFloat; var glow: Bool; var soft: Bool; var edge: Bool }

    /// `tint` repaints every part in the body's material, and the eyes.
    private static func collect(_ list: inout [Item], _ ch: Char, _ o: O, blink: Double, tint: Mat?) {
        let body = ch.parts[ch.main].m
        for part in ch.parts {
            let m = tint != nil && part.m == body ? tint! : mats[part.m]!
            for (f, n0) in zip(part.F, part.N) {
                let n = viewN(n0, o)
                if n.z <= 0.0001 { continue }
                let pts = f.map { project($0, o) }
                list.append(Item(z: pts.reduce(0) { $0 + $1.z } / Double(pts.count), pts: pts.map { CGPoint(x: $0.x, y: $0.y) },
                                 fill: part.glow ? .white : shade(m, n), stroke: nil, width: 0, glow: part.glow, soft: false, edge: mats[part.m]?.glow ?? false))
            }
        }
        list.sort { $0.z < $1.z }
        for d in ch.decals {
            let c = d.pts.reduce(UV.zero, +) / Double(d.pts.count)
            if viewN(d.s.n(c.x, c.y), o).z <= 0.05 { continue }
            let pts = d.pts.map { q -> CGPoint in
                let v = d.blink.map { $0 + (q.y - $0) * blink } ?? q.y
                let p = project(d.s.at(q.x, v), o)
                return CGPoint(x: p.x, y: p.y)
            }
            let eye = d.eye ? tint?.eye : nil
            list.append(Item(z: .infinity, pts: pts, fill: d.fill.map { eye ?? $0 }, stroke: d.stroke.map { eye ?? $0 }, width: d.width * o.scale, glow: d.glow, soft: d.soft, edge: false))
        }
    }

    /// Draws `ch` into a size×size square (the character stands on a ground line near the bottom).
    static func draw(_ ctx: GraphicsContext, size: CGFloat, ch: Char, working: Bool, t: Double, seed: Int, blinkOnly: Bool = false, tint: Mat? = nil) {
        let tint = tintable(ch) ? tint : nil
        let p = pose(working: working, t: t, seed: seed, blinkOnly: blinkOnly)
        // Fit: as large as the shape allows (tall ones leave room to hop), centred in the square.
        let b = ch.box, sz = Double(size)
        let S = min(sz * 0.5, sz * 0.74 / (b.maxY - b.minY), sz * 0.86 / (b.maxX - b.minX))
        let cx = sz / 2 - S * (b.minX + b.maxX) / 2, gy = sz * 0.5 - S * (b.minY + b.maxY) / 2 + sz * 0.02
        // Soft contact shadow: a radial fade, squashed flat (cheaper than a blur filter).
        func shadow(_ dx: Double, _ w: Double, _ lift: Double) {
            let l = min(1, lift / 0.5), rx = w * S * (1 - 0.35 * l) * 1.25, ry = S * 0.11 * 1.25
            let c0 = CGPoint(x: cx + dx, y: gy + Double(size) * 0.02)
            var c = ctx
            c.translateBy(x: c0.x, y: c0.y); c.scaleBy(x: 1, y: ry / rx)
            c.fill(Path(ellipseIn: CGRect(x: -rx, y: -rx, width: 2 * rx, height: 2 * rx)),
                   with: .radialGradient(Gradient(colors: [.black.opacity(0.55 * (1 - 0.4 * l)), .clear]), center: .zero, startRadius: 0, endRadius: rx))
        }
        if p.split > 0 {
            // Typing: three flat dots in the character's material, bouncing in turn.
            let m = tint ?? mats[ch.parts[ch.main].m]!
            let hi = Color(red: m.hi.x, green: m.hi.y, blue: m.hi.z), lo = Color(red: m.lo.x, green: m.lo.y, blue: m.lo.z)
            // Sized and centred by the frame, not the character: a compact character's scale would push the outer dots (and glow) past the edge.
            let D = min(S, sz * 0.38), mid = sz / 2
            let spread = 0.95 * D * p.split, r = D * (0.24 - 0.06 * p.split)
            for j in 0..<3 {
                let ph = p.typing * 2 * .pi * 1.5 - Double(j) * 0.9
                let hop = p.split >= 1 ? max(0, sin(ph)) : 0, sq = p.split >= 1 ? 0.14 * max(0, -sin(ph)) : 0
                let x = mid + Double(j - 1) * spread, rx = r * (1 + sq * 0.6), ry = r * (1 - sq)
                let y = gy - ry - (p.o.lift + hop * 0.3) * D
                shadow(mid - cx + Double(j - 1) * spread, r / S * 1.1, p.o.lift + hop * 0.3)
                let dot = Path(ellipseIn: CGRect(x: x - rx, y: y - ry, width: 2 * rx, height: 2 * ry))
                if m.glow {
                    ctx.fill(Path(ellipseIn: CGRect(x: x - rx * 1.5, y: y - ry * 1.5, width: 3 * rx, height: 3 * ry)),
                             with: .radialGradient(Gradient(colors: [.white.opacity(0.35), .clear]), center: CGPoint(x: x, y: y), startRadius: rx * 0.6, endRadius: rx * 1.5))
                    ctx.fill(dot, with: .color(.white))
                } else {
                    ctx.fill(dot, with: .radialGradient(Gradient(colors: [hi, lo]), center: CGPoint(x: x - rx * 0.35, y: y - ry * 0.45), startRadius: 0, endRadius: rx * 1.9))
                }
            }
            return
        }
        var list: [Item] = []
        var o = p.o
        o.sx *= p.k; o.sy *= p.k; o.scale = S; o.dx = cx; o.dy = gy
        shadow(0, 0.62 * p.k, o.lift)
        collect(&list, ch, o, blink: p.blink, tint: tint)
        let glowW = max(1, size * 0.022)
        for it in list {
            var path = Path()
            path.addLines(it.pts)
            if let s = it.stroke {
                if it.glow { for (w, a) in [(4.0, 0.07), (2.0, 0.14)] { ctx.stroke(path, with: .color(.white.opacity(a)), style: StrokeStyle(lineWidth: it.width + glowW * w, lineCap: .round, lineJoin: .round)) } }
                ctx.stroke(path, with: .color(s), style: StrokeStyle(lineWidth: max(0.8, it.width), lineCap: .round, lineJoin: .round))
            } else if let f = it.fill {
                path.closeSubpath()
                if it.glow { for (w, a) in [(4.0, 0.07), (2.0, 0.14)] { ctx.stroke(path, with: .color(.white.opacity(a)), style: StrokeStyle(lineWidth: glowW * w, lineJoin: .round)) } }
                ctx.fill(path, with: .color(it.soft ? f.opacity(0.85) : f))
                if it.z.isFinite { ctx.stroke(path, with: .color(f), lineWidth: 0.5) } // hide hairline seams
                if it.edge { ctx.stroke(path, with: .color(.white.opacity(0.16)), lineWidth: 0.75) }
            }
        }
    }
}

/// A block character, alive: blinks while idle, or works (spins into three typing dots and back).
/// Small avatars stay still unless working.
struct BlockAvatar: View {
    let id: String
    var size: CGFloat
    var working = false
    var seed = 0
    var animated = true
    /// Only blink, even while working: no working spin.
    var blinkOnly = false
    /// The bot's colour, if it picked one (Blocks.tints).
    var tint: Blocks.Mat? = nil
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// When the current working spell began: the work loop is timed from it, not from the wall clock.
    @State private var since = Date()
    /// Mid-blink: the moment to draw. Stepped by the idle loop in `.task`, so idle avatars run no timeline at all
    /// (a running timeline makes SwiftUI redraw the whole window every display frame).
    @State private var blinkT: Double? = nil

    var body: some View {
        let ch = Blocks.char(id)
        let spinning = animated && !reduceMotion && working && !blinkOnly
        let idleLoop = animated && !reduceMotion && !spinning && (size >= 30 || blinkOnly)
        // Working: 30 frames a second. Otherwise the rest pose (facing the same way as everywhere else), or a blink frame.
        TimelineView(.animation(minimumInterval: 1 / 30, paused: !spinning)) { tl in
            canvas(ch, t: spinning ? tl.date.timeIntervalSince(since) : blinkT ?? 0.3, seed: spinning || blinkT != nil ? nil : 0)
                .id(working) // a new canvas per state, so starting or stopping crossfades instead of snapping mid-pose
        }
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: working)
        .onChange(of: working) { _, on in if on { since = Date() } }
        // Idle: sleep until the next blink, step through it a frame at a time, and repeat.
        .task(id: idleLoop) {
            guard idleLoop else { blinkT = nil; return }
            // Each blink is two redraws (shut, open), not a frame-by-frame close: every redraw re-lays out the window.
            while !Task.isCancelled {
                let now = Date().timeIntervalSinceReferenceDate, b = Blocks.nextBlink(after: now, seed: seed)
                for c in b.shut {
                    try? await Task.sleep(for: .seconds(max(0, c - Blocks.blinkHalf / 2 - Date().timeIntervalSinceReferenceDate)))
                    if Task.isCancelled { break }
                    blinkT = c
                    try? await Task.sleep(for: .seconds(Blocks.blinkHalf * 1.3))
                    blinkT = nil
                }
                try? await Task.sleep(for: .seconds(max(0.05, b.end - Date().timeIntervalSinceReferenceDate)))
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private func canvas(_ ch: Blocks.Char, t: Double, seed: Int? = nil) -> some View {
        let seed = seed ?? self.seed
        return Canvas { ctx, s in Blocks.draw(ctx, size: s.width, ch: ch, working: working, t: t, seed: seed, blinkOnly: blinkOnly, tint: tint) }
    }
}
