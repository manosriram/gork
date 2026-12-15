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
    ]
    /// Colours a bot can wear, picked in its editor and saved as its tone. Any other tone keeps the character's own colours.
    static let tints: [(name: String, hex: String, mat: Mat)] = [
        ("Blush", "#FFD0E0", Mat(hi: rgb("#ffd0e0"), lo: rgb("#a3476b"), eye: Color(hex: "#3a0f22"))),
        ("Peach", "#FFD8B8", Mat(hi: rgb("#ffd8b8"), lo: rgb("#b0612a"), eye: Color(hex: "#3a1c08"))),
        ("Pistachio", "#E2F5B8", Mat(hi: rgb("#e2f5b8"), lo: rgb("#6a8a22"), eye: Color(hex: "#222c08"))),
        ("Aqua", "#BDF0F0", Mat(hi: rgb("#bdf0f0"), lo: rgb("#2a7f86"), eye: Color(hex: "#0b2a2d"))),
        ("Orchid", "#F3C9F2", Mat(hi: rgb("#f3c9f2"), lo: rgb("#8e3f8c"), eye: Color(hex: "#2e0c2d"))),
    ]
    static func tint(_ tone: String) -> Mat? { tints.first { $0.hex.caseInsensitiveCompare(tone) == .orderedSame }?.mat }
    /// The dark, glowing characters stay dark: their white eyes would vanish on a pastel body.
    static func tintable(_ ch: Char) -> Bool { !(mats[ch.parts[ch.main].m]?.glow ?? true) }
    /// A character's own body colour, as a tone ("Original" in the editor).
    static func ownTone(_ ch: Char) -> String {
        let v = mats[ch.parts[ch.main].m]!.hi * 255
        return String(format: "#%02X%02X%02X", Int(v.x.rounded()), Int(v.y.rounded()), Int(v.z.rounded()))
    }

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
    /// Revolve a (radius, y) profile, bottom to top, around the y axis.
    static func revolve(_ profile: [(Double, Double)], _ n: Int = 28) -> [[V]] {
        let rings = profile.map { r, y in (0..<n).map { i -> V in let a = Double(i) / Double(n) * 2 * .pi; return V(r * sin(a), y, r * cos(a)) } }
        var F: [[V]] = []
        for k in 0..<(rings.count - 1) {
            for i in 0..<n {
                let j = (i + 1) % n
                var f: [V] = []
                for p in [rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]] where f.last.map({ simd_distance($0, p) > 1e-6 }) ?? true { f.append(p) }
                if f.count >= 3 { F.append(f) }
            }
        }
        if profile.last!.0 > 1e-3 { F.append(rings.last!) }
        if profile.first!.0 > 1e-3 { F.append(rings.first!.reversed()) }
        return F
    }
    static func cyl(_ r: Double, _ h: Double, y0: Double = 0) -> [[V]] { revolve([(r, y0), (r, y0 + h)]) }
    static func sphere(_ r: Double, cy: Double, _ k: Int = 12) -> [[V]] {
        var p = (0...k).map { i -> (Double, Double) in let a = -Double.pi / 2 + Double(i) / Double(k) * .pi; return (r * cos(a), cy + r * sin(a)) }
        p[0].0 = 0; p[k].0 = 0
        return revolve(p, 24)
    }
    static func capsule(_ r: Double, _ h: Double, y0: Double = 0, _ k: Int = 7) -> [[V]] {
        var p: [(Double, Double)] = []
        for i in 0...k { let a = -Double.pi / 2 + Double(i) / Double(k) * .pi / 2; p.append((r * cos(a) + 1e-4, y0 + r + r * sin(a))) }
        for i in 0...k { let a = Double(i) / Double(k) * .pi / 2; p.append((r * cos(a) + 1e-4, y0 + h - r + r * sin(a))) }
        p[0].0 = 0; p[p.count - 1].0 = 0
        return revolve(p)
    }
    /// Extrude a counter-clockwise (a, y) polygon along z, or along x.
    static func extrude(_ poly: [(Double, Double)], _ depth: Double, alongX: Bool = false) -> [[V]] {
        let h = depth / 2
        func P(_ a: Double, _ y: Double, _ s: Double) -> V { alongX ? V(s, y, -a) : V(a, y, s) }
        var F: [[V]] = [poly.map { P($0.0, $0.1, h) }, poly.map { P($0.0, $0.1, -h) }.reversed()]
        for i in poly.indices {
            let j = (i + 1) % poly.count
            F.append([P(poly[j].0, poly[j].1, h), P(poly[i].0, poly[i].1, h), P(poly[i].0, poly[i].1, -h), P(poly[j].0, poly[j].1, -h)])
        }
        return F
    }

    // MARK: decal surfaces: (u, v) -> point, v grows downward

    struct Surf { let at: (Double, Double) -> V; let n: (Double, Double) -> V }
    /// Curved surfaces turn their decals this far, so the face looks at the camera at rest.
    static let face = 0.62
    static func front(_ z: Double) -> Surf { Surf(at: { V($0, -$1, z) }, n: { _, _ in V(0, 0, 1) }) }
    static func top(_ y: Double) -> Surf { Surf(at: { V($0, y, $1) }, n: { _, _ in V(0, 1, 0) }) }
    static func cylY(_ r: Double) -> Surf {
        Surf(at: { u, v in let a = u / r + face; return V(r * sin(a), -v, r * cos(a)) }, n: { u, _ in let a = u / r + face; return V(sin(a), 0, cos(a)) })
    }
    static func sph(_ R: Double, cy: Double) -> Surf {
        Surf(at: { u, v in let a = u / R + face, lat = (-v - cy) / R; return V(R * cos(lat) * sin(a), cy + R * sin(lat), R * cos(lat) * cos(a)) },
             n: { u, v in let a = u / R + face, lat = (-v - cy) / R; return V(cos(lat) * sin(a), sin(lat), cos(lat) * cos(a)) })
    }
    static func cylX(_ r: Double, cy: Double) -> Surf {
        Surf(at: { u, v in let a = (-v - cy) / r; return V(u, cy + r * sin(a), r * cos(a)) }, n: { _, v in let a = (-v - cy) / r; return V(0, sin(a), cos(a)) })
    }
    static func cone(_ r0: Double, _ h: Double) -> Surf {
        Surf(at: { u, v in let y = -v, r = r0 * (1 - y / h), a = u / 0.45 + face; return V(r * sin(a), y, r * cos(a)) },
             n: { u, _ in let a = u / 0.45 + face; return simd_normalize(V(sin(a), 0.45, cos(a))) })
    }

    // MARK: eye shapes in (u, v)

    static func ellipse(_ cx: Double, _ cy: Double, _ rx: Double, _ ry: Double, _ n: Int = 16) -> [UV] {
        (0..<n).map { i in let a = Double(i) / Double(n) * 2 * .pi; return UV(cx + rx * cos(a), cy + ry * sin(a)) }
    }
    static func rrect(_ cx: Double, _ cy: Double, _ w: Double, _ h: Double, _ r0: Double, _ n: Int = 5) -> [UV] {
        let r = min(r0, w / 2, h / 2)
        let cs: [(Double, Double, Double)] = [(cx + w / 2 - r, cy - h / 2 + r, -.pi / 2), (cx + w / 2 - r, cy + h / 2 - r, 0), (cx - w / 2 + r, cy + h / 2 - r, .pi / 2), (cx - w / 2 + r, cy - h / 2 + r, .pi)]
        return cs.flatMap { x, y, a0 in (0...n).map { i in let a = a0 + Double(i) / Double(n) * .pi / 2; return UV(x + r * cos(a), y + r * sin(a)) } }
    }
    static func arc(_ cx: Double, _ cy: Double, _ w: Double, up: Bool, _ n: Int = 10) -> [UV] {
        (0...n).map { i in let t = Double(i) / Double(n) * 2 - 1; return UV(cx + t * w, cy + (up ? -1 : 1) * (1 - t * t) * w * 0.8) }
    }
    static func tri(_ cx: Double, _ cy: Double, _ s: Double) -> [UV] { [UV(cx, cy - s / 2), UV(cx + s * 0.55, cy + s / 2), UV(cx - s * 0.55, cy + s / 2)] }
    static func almond(_ cx: Double, _ cy: Double, _ w: Double, _ h: Double, _ n: Int = 10) -> [UV] {
        var P: [UV] = (0...n).map { i in let t = Double(i) / Double(n) * 2 - 1; return UV(cx + t * w, cy - (1 - t * t) * h) }
        for i in stride(from: n - 1, to: 0, by: -1) { let t = Double(i) / Double(n) * 2 - 1; P.append(UV(cx + t * w, cy + (1 - t * t) * h)) }
        return P
    }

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

    static func eyes(_ kind: String, _ s: Surf, _ cy: Double, _ gap: Double, _ size: Double, _ m: Mat, look: UV = .zero) -> [Decal] {
        let col = m.eye, glow = m.glow
        var out: [Decal] = []
        for x in [-gap / 2, gap / 2] {
            switch kind {
            case "squircle":
                out.append(Decal(s: s, pts: rrect(x, cy, size * 0.8, size, size * 0.3), fill: col, glow: glow, blink: cy, eye: true))
                if !glow { out.append(Decal(s: s, pts: ellipse(x + size * 0.16 + look.x, cy - size * 0.2 + look.y, size * 0.11, size * 0.11, 8), fill: .white, blink: cy)) }
            case "pill":
                out.append(Decal(s: s, pts: rrect(x, cy, size * 0.42, size, size * 0.21), fill: col, glow: glow, blink: cy, eye: true))
            case "round", "dot":
                out.append(Decal(s: s, pts: ellipse(x, cy, kind == "dot" ? size / 2 : size * 0.42, size / 2), fill: col, glow: glow, blink: cy, eye: true))
                if !glow { out.append(Decal(s: s, pts: ellipse(x + size * 0.14, cy - size * 0.16, size * 0.13, size * 0.13, 8), fill: .white, blink: cy)) }
            case "happy":
                out.append(Decal(s: s, pts: arc(x, cy + size * 0.15, size * 0.5, up: true), stroke: col, width: size * 0.24, glow: glow, blink: cy, eye: true))
            case "sleepy":
                out.append(Decal(s: s, pts: arc(x, cy - size * 0.1, size * 0.5, up: false), stroke: col, width: size * 0.22, glow: glow, blink: cy, eye: true))
            case "tri":
                out.append(Decal(s: s, pts: tri(x, cy, size), fill: col, glow: glow, blink: cy, eye: true))
            case "almond":
                out.append(Decal(s: s, pts: almond(x, cy, size * 0.6, size * 0.42), fill: col, blink: cy, eye: true))
                out.append(Decal(s: s, pts: ellipse(x, cy, size * 0.07, size * 0.3, 8), fill: Color(hex: "#e9d27a"), blink: cy))
            default: break
            }
        }
        return out
    }
    static func blush(_ s: Surf, _ cy: Double, _ gap: Double, _ r: Double) -> [Decal] {
        [-gap / 2, gap / 2].map { Decal(s: s, pts: ellipse($0, cy, r, r * 0.55), fill: Color(red: 1, green: 0.55, blue: 0.55).opacity(0.35), soft: true) }
    }

    // MARK: the characters

    static let chars: [Char] = {
        let M = mats
        func m(_ k: String) -> Mat { M[k]! }
        let glowWhite = Mat(hi: .zero, lo: .zero, eye: .white, glow: true)
        let ear = revolve([(0.17, 0), (0.001, 0.34)], 4)
        func moved(_ F: [[V]], _ d: V) -> [[V]] { F.map { $0.map { $0 + d } } }
        let loaf = capsule(0.42, 1.7, y0: -0.85).map { $0.map { p in V(-p.y, p.x + 0.42, p.z) } }
        var C: [Char] = []
        func def(_ name: String, _ note: String, _ parts: [Part], _ decals: [Decal], main: Int = 0) {
            C.append(Char(id: "block_" + name.lowercased(), name: name, note: note, parts: parts, decals: decals, main: main))
        }
        def("Cube", "Square eyes for a square body.", [Part(F: box(1, 1, 1), m: "sky")], eyes("squircle", front(0.5), -0.6, 0.34, 0.24, m("sky"), look: UV(0.02, -0.01)))
        def("Pillar", "Tall and quiet. One slit, near the top.", [Part(F: box(0.6, 1.85, 0.6), m: "obs")], [Decal(s: front(0.3), pts: rrect(0, -1.48, 0.36, 0.08, 0.04), fill: .white, glow: true, blink: -1.48)])
        def("Slab", "Low, wide, half asleep.", [Part(F: box(1.3, 0.55, 1.3), m: "bone")], eyes("sleepy", front(0.65), -0.33, 0.46, 0.16, m("bone")) + blush(front(0.65), -0.2, 0.62, 0.09))
        def("Can", "Round eyes that wrap the curve.", [Part(F: cyl(0.52, 1.05), m: "lilac")], eyes("round", cylY(0.52), -0.64, 0.34, 0.22, m("lilac")))
        def("Stack", "Head on a body. Looks up at you.", [Part(F: box(1.15, 0.6, 1.15), m: "grey"), Part(F: box(0.68, 0.62, 0.68, y0: 0.6), m: "sand")], eyes("dot", front(0.34), -0.95, 0.24, 0.12, m("sand"), look: UV(0.01, -0.02)), main: 1)
        def("Obsidian", "Black cube, glowing eyes.", [Part(F: box(1, 1, 1), m: "obs")], eyes("pill", front(0.5), -0.6, 0.32, 0.3, m("obs")))
        def("Beacon", "Antenna up, always listening.", [Part(F: box(0.95, 0.95, 0.95), m: "slate"), Part(F: cyl(0.03, 0.42, y0: 0.95), m: "slate"), Part(F: sphere(0.1, cy: 1.43), m: "obs", glow: true)], eyes("dot", front(0.475), -0.58, 0.3, 0.13, m("slate")))
        def("Capsule", "A pill with a visor. Focused.", [Part(F: capsule(0.46, 1.75), m: "coral")], [
            Decal(s: cylY(0.46), pts: rrect(0, -1.15, 0.7, 0.3, 0.15), fill: Color(hex: "#1c1c20")),
            Decal(s: cylY(0.46), pts: rrect(-0.12, -1.15, 0.13, 0.08, 0.04), fill: .white, glow: true, blink: -1.15),
            Decal(s: cylY(0.46), pts: rrect(0.12, -1.15, 0.13, 0.08, 0.04), fill: .white, glow: true, blink: -1.15),
        ])
        def("Totem", "Two drums. The top one thinks.", [Part(F: cyl(0.55, 0.6), m: "lilac"), Part(F: cyl(0.4, 0.55, y0: 0.6), m: "lilac")], eyes("round", cylY(0.4), -0.9, 0.26, 0.17, m("lilac")), main: 1)
        def("Tent", "A prism. Its eyes point too.", [Part(F: extrude([(-0.65, 0), (0.65, 0), (0, 1.1)], 1.25), m: "sand")], eyes("tri", front(0.625), -0.32, 0.36, 0.17, m("sand")))
        def("Lens", "Looks up. One wide eye.", [Part(F: cyl(0.62, 0.4), m: "obs")], [
            Decal(s: top(0.401), pts: ellipse(0, 0, 0.36, 0.36, 28), fill: Color(hex: "#050506")),
            Decal(s: top(0.402), pts: ellipse(0, 0, 0.12, 0.12, 20), fill: .white, glow: true, blink: 0),
        ])
        def("Cat", "Ears up, slit eyes.", [Part(F: box(0.95, 0.95, 0.95), m: "butter"), Part(F: moved(ear, V(-0.3, 0.95, 0.05)), m: "butter"), Part(F: moved(ear, V(0.3, 0.95, 0.05)), m: "butter")], eyes("almond", front(0.475), -0.55, 0.36, 0.2, m("butter")))
        def("Walker", "A box that walks.", [Part(F: box(0.85, 0.8, 0.85, y0: 0.42), m: "mint"), Part(F: box(0.14, 0.45, 0.14, at: V(-0.2, 0, 0.1)), m: "mint"), Part(F: box(0.14, 0.45, 0.14, at: V(0.2, 0, 0.1)), m: "mint")], eyes("squircle", front(0.425), -0.85, 0.3, 0.2, m("mint"), look: UV(0.03, 0)))
        def("Jar", "Wide jar, lid on. Content.", [Part(F: cyl(0.62, 0.72), m: "mint"), Part(F: cyl(0.5, 0.08, y0: 0.72), m: "mint"), Part(F: sphere(0.09, cy: 0.84), m: "mint")], eyes("happy", cylY(0.62), -0.42, 0.36, 0.14, m("mint")) + blush(cylY(0.62), -0.27, 0.52, 0.08))
        def("Tall", "Tall and a bit serious.", [Part(F: box(0.72, 1.55, 0.72), m: "butter")], eyes("dot", front(0.36), -1.12, 0.26, 0.12, m("butter")) + [
            Decal(s: front(0.36), pts: [UV(-0.2, -1.27), UV(-0.07, -1.3)], stroke: Color(hex: "#3a332b"), width: 0.04),
            Decal(s: front(0.36), pts: [UV(0.07, -1.3), UV(0.2, -1.27)], stroke: Color(hex: "#3a332b"), width: 0.04),
        ])
        def("Moon", "Dark sphere, smiling eyes.", [Part(F: sphere(0.62, cy: 0.62), m: "obs")], eyes("happy", sph(0.62, cy: 0.62), -0.8, 0.34, 0.14, m("obs")))
        def("Cone", "Pointy hat, pointy eyes.", [Part(F: revolve([(0.58, 0), (0.001, 1.3)]), m: "sand"), Part(F: sphere(0.09, cy: 1.34), m: "bone")], eyes("tri", cone(0.58, 1.3), -0.42, 0.26, 0.15, m("sand")))
        def("Bell", "Dome on a rim. Surprised.", [Part(F: revolve([(0.001, 0), (0.62, 0), (0.62, 0.07), (0.45, 0.1), (0.45, 0.55), (0.4, 0.82), (0.28, 1.0), (0.12, 1.08), (0.001, 1.1)]), m: "coral")],
            eyes("round", cylY(0.45), -0.55, 0.26, 0.15, m("slate")) + [Decal(s: cylY(0.45), pts: ellipse(0, -0.33, 0.04, 0.05, 10), fill: Color(hex: "#161b24"))])
        def("Pilot", "Helmet visor, eyes behind glass.", [Part(F: box(1, 1, 1), m: "grey")], [Decal(s: front(0.5), pts: rrect(0, -0.58, 0.82, 0.38, 0.14), fill: Color(hex: "#1c1c20"))] + eyes("squircle", front(0.501), -0.58, 0.3, 0.13, glowWhite))
        def("Screen", "Its face is a screen.", [Part(F: box(1.05, 0.95, 1.05), m: "sky")], [
            Decal(s: front(0.525), pts: rrect(0, -0.5, 0.86, 0.68, 0.08), fill: Color(hex: "#141418")),
            Decal(s: front(0.526), pts: rrect(-0.18, -0.58, 0.1, 0.18, 0), fill: .white, glow: true, blink: -0.58),
            Decal(s: front(0.526), pts: rrect(0.18, -0.58, 0.1, 0.18, 0), fill: .white, glow: true, blink: -0.58),
            Decal(s: front(0.526), pts: rrect(0, -0.32, 0.24, 0.06, 0), fill: .white, glow: true),
        ])
        def("Ramp", "A wedge. Leans in.", [Part(F: extrude([(-0.6, 0), (0.6, 0), (0.6, 1.15), (-0.6, 0.5)], 1.1, alongX: true), m: "sage")], eyes("round", front(0.6), -0.3, 0.34, 0.14, m("sage")))
        def("Loaf", "Long and comfy. Small eyes.", [Part(F: loaf, m: "sand")], eyes("dot", cylX(0.42, cy: 0.42), -0.5, 0.3, 0.1, m("sand")) + [Decal(s: cylX(0.42, cy: 0.42), pts: arc(0, -0.38, 0.06, up: false, 6), stroke: Color(hex: "#2e1d13"), width: 0.025)])
        return C
    }()

    static func char(_ id: String) -> Char { chars.first { $0.id == id } ?? chars[0] }
    /// Gork's own character.
    static let gork = "block_screen"
    static func isBlock(_ character: String) -> Bool { character.hasPrefix("block_") }
    /// The character a bot wears: its own pick, or (for bots made before blocks) one chosen from its old look.
    static func resolve(_ character: String, tone: String) -> String {
        if isBlock(character) { return character }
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
    static func nextBlink(after t: Double, seed: Int) -> (start: Double, end: Double) {
        let u = (t + idleOffset(seed)).truncatingRemainder(dividingBy: idleLoop), base = t - u
        // Merge blinks whose windows overlap or nearly touch (6.2 and 6.45 are a double blink).
        var windows: [(Double, Double)] = []
        for b in blinks {
            let w = (b - blinkHalf - 0.02, b + blinkHalf + 0.02)
            if let last = windows.last, w.0 <= last.1 + 0.1 { windows[windows.count - 1].1 = w.1 } else { windows.append(w) }
        }
        let w = windows.first { $0.1 > u } ?? (windows[0].0 + idleLoop, windows[0].1 + idleLoop)
        return (base + max(w.0, u), base + w.1)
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
                                 fill: part.glow ? .white : shade(m, n), stroke: nil, width: 0, glow: part.glow, soft: false, edge: part.m == "obs"))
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
            while !Task.isCancelled {
                let now = Date().timeIntervalSinceReferenceDate, b = Blocks.nextBlink(after: now, seed: seed)
                try? await Task.sleep(for: .seconds(b.start - now))
                while !Task.isCancelled, case let t = Date().timeIntervalSinceReferenceDate, t < b.end {
                    blinkT = t
                    try? await Task.sleep(for: .seconds(1.0 / 12))
                }
                blinkT = nil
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
