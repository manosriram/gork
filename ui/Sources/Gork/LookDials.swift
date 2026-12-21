import SwiftUI

/// Picks a bot's look with three dials round its face: brackets on the left, eyes on the right, colour underneath.
/// Tap a choice, use the arrows, or drag a dial round: it turns to bring the pick to its dot.
/// Same layout as Android's LookDials.kt; keep the two in step.
struct LookDials: View {
    var shape: String
    var mood: String
    var tone: String
    var pickShape: (String) -> Void
    var pickFace: (String) -> Void
    var pickTone: (String) -> Void
    @Environment(\.theme) private var t
    @Environment(\.colorScheme) private var scheme
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Which dial a drag turns, where it started, and how far round it has gone, in degrees.
    @State private var drag: (dial: Dial, start: Int, last: Double, turned: Double)?

    enum Dial { case shape, eyes, colour }

    /// Wide enough for the shape and eyes steppers to stand beside the rings, level with their dials.
    static let width: CGFloat = 460, height: CGFloat = 340
    private static let centre = CGPoint(x: 230, y: 150)
    /// Shape and eyes share the inner ring, one on each side; colours sit on the outer one, underneath.
    private static let inner: CGFloat = 104, outer: CGFloat = 142
    private static let innerStep = 26.0, colourStep = 14.0

    private var shapes: [(String, String)] { Clay.shapes.map { ($0.0, BracketFace.bracketName($0.0)) } }
    private var shapeAt: Int { shapes.firstIndex { $0.0 == shape } ?? 0 }
    private var faceAt: Int { Clay.faces.firstIndex { $0.0 == mood } ?? 0 }
    private var toneAt: Int { Clay.tones.firstIndex { $0.hex.caseInsensitiveCompare(Clay.tone(tone).hex) == .orderedSame } ?? 0 }
    private var ink: Color { BracketFace.color(Clay.tone(tone), dark: scheme == .dark) }

    var body: some View {
        let c = Self.centre
        ZStack {
            // A soft wash of the bot's colour behind its head, and the two rings the dials run on.
            Circle().fill(Color(hex: Clay.tone(tone).hex).opacity(0.14)).frame(width: 150, height: 150).position(c)
            Circle().strokeBorder(t.line, style: StrokeStyle(lineWidth: 1.5, dash: [4, 4])).frame(width: Self.inner * 2, height: Self.inner * 2).position(c)
            Circle().strokeBorder(t.line, lineWidth: 1.5).frame(width: Self.outer * 2, height: Self.outer * 2).position(c)
            notch(CGPoint(x: c.x - Self.inner - 32, y: c.y))
            notch(CGPoint(x: c.x + Self.inner + 32, y: c.y))
            notch(CGPoint(x: c.x, y: c.y + Self.outer + 19))

            BracketAvatar(tone: Clay.tone(tone), shape: shape, mood: mood, size: 96).position(c)

            dial(shapes.count, at: shapeAt, centre: 180, step: Self.innerStep, radius: Self.inner, span: 2) { i, on in
                chip(BracketFace.bracketText(shapes[i].0), on: on).help(shapes[i].1 + " brackets")
                    .onTapGesture { pickShape(shapes[i].0) }
                    .accessibilityLabel(shapes[i].1 + " brackets")
            }
            dial(Clay.faces.count, at: faceAt, centre: 0, step: Self.innerStep, radius: Self.inner, span: 2) { i, on in
                let (l, r) = BracketFace.eyes(Clay.faces[i].0)
                chip("\(l) \(r)", on: on).help(Clay.faces[i].1 + " eyes")
                    .onTapGesture { pickFace(Clay.faces[i].0) }
                    .accessibilityLabel(Clay.faces[i].1 + " eyes")
            }
            dial(Clay.tones.count, at: toneAt, centre: 90, step: Self.colourStep, radius: Self.outer, span: 3) { i, on in
                Circle().fill(Color(hex: Clay.tones[i].hex))
                    .overlay(Circle().strokeBorder(t.line))
                    .frame(width: 22, height: 22)
                    .padding(3)
                    .overlay(Circle().strokeBorder(on ? t.ink : .clear, lineWidth: 1.5))
                    .contentShape(Circle())
                    .help(Clay.tones[i].name)
                    .onTapGesture { pickTone(Clay.tones[i].hex) }
                    .accessibilityLabel(Clay.tones[i].name)
            }

            // Up brings the choice above the dot to it: on the left dial that's the next one, on the right the previous.
            stepper("Shape", shapes[shapeAt].1, x: 40) { step(.shape, by: $0 ? 1 : -1) }
            stepper("Eyes", Clay.faces[faceAt].1, x: Self.width - 40) { step(.eyes, by: $0 ? -1 : 1) }
            Text(Clay.tones[toneAt].name).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
                .position(x: c.x, y: Self.height - 10)
        }
        .frame(width: Self.width, height: Self.height)
        .contentShape(Rectangle())
        .gesture(turning)
        .animation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.68), value: shapeAt)
        .animation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.68), value: faceAt)
        .animation(reduceMotion ? nil : .spring(response: 0.38, dampingFraction: 0.68), value: toneAt)
    }

    /// The items of one dial, each turned round the centre to its place. The pick sits at the dial's centre angle,
    /// the rest step away from it the short way round and fade; those past the span hide.
    private func dial<V: View>(_ n: Int, at sel: Int, centre: Double, step: Double, radius: CGFloat, span: Int,
                               @ViewBuilder item: @escaping (Int, Bool) -> V) -> some View {
        ForEach(0..<n, id: \.self) { i in
            let d = Self.offset(i, from: sel, of: n), a = centre + Double(d) * step, show = abs(d) <= span
            item(i, d == 0)
                .scaleEffect(d == 0 ? 1.15 : 1)
                .opacity(show ? (d == 0 ? 1 : max(0.3, 1 - Double(abs(d)) * 0.25)) : 0)
                .allowsHitTesting(show)
                .rotationEffect(.degrees(-a))
                .offset(x: radius)
                .rotationEffect(.degrees(a))
                .position(Self.centre)
        }
    }

    /// How many places item i sits from the pick, the short way round: negative on one side, positive on the other.
    static func offset(_ i: Int, from sel: Int, of n: Int) -> Int {
        let d = ((i - sel) % n + n) % n
        return d > n / 2 ? d - n : d
    }

    private func chip(_ text: String, on: Bool) -> some View {
        Text(text).font(.system(size: 14, weight: .heavy, design: .monospaced)).foregroundStyle(ink)
            .frame(minWidth: 42, minHeight: 28).padding(.horizontal, 4)
            .background(t.panel, in: RoundedRectangle(cornerRadius: 9))
            .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(on ? t.ink : t.line, lineWidth: on ? 1.5 : 1))
            .contentShape(RoundedRectangle(cornerRadius: 9))
            .pointerCursor()
    }

    private func notch(_ p: CGPoint) -> some View { Circle().fill(t.ink).frame(width: 5, height: 5).position(p) }

    /// go(true) for up, go(false) for down.
    private func stepper(_ title: String, _ value: String, x: CGFloat, _ go: @escaping (Bool) -> Void) -> some View {
        VStack(spacing: 4) {
            Text(title).font(.ui(size: TextSize.caption, weight: .medium)).foregroundStyle(t.muted)
            arrow("chevron.up", "Previous " + title.lowercased()) { go(true) }
            Text(value).font(.ui(size: TextSize.meta, weight: .semibold)).lineLimit(1).frame(width: 64)
            arrow("chevron.down", "Next " + title.lowercased()) { go(false) }
        }
        .position(x: x, y: Self.centre.y)
    }

    private func arrow(_ icon: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Hovering { hover in
                Image(systemName: icon).font(.system(size: 11, weight: .semibold)).foregroundStyle(t.muted).frame(width: 22, height: 22)
                    .background(hover ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
                    .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain).pointerCursor().help(label).accessibilityLabel(label)
    }

    private func step(_ dial: Dial, by k: Int) { set(dial, (index(dial) + k + count(dial)) % count(dial)) }
    private func index(_ dial: Dial) -> Int { switch dial { case .shape: shapeAt; case .eyes: faceAt; case .colour: toneAt } }
    private func count(_ dial: Dial) -> Int { switch dial { case .shape: shapes.count; case .eyes: Clay.faces.count; case .colour: Clay.tones.count } }
    private func set(_ dial: Dial, _ i: Int) {
        switch dial {
        case .shape: pickShape(shapes[i].0)
        case .eyes: pickFace(Clay.faces[i].0)
        case .colour: pickTone(Clay.tones[i].hex)
        }
    }

    /// Dragging: press on a ring, then the dial follows the pointer round, one choice per step of angle.
    /// Items sit at centre + offset × step, so turning the dial by +step brings the previous one to the dot.
    private var turning: some Gesture {
        DragGesture(minimumDistance: 4)
            .onChanged { v in
                let c = Self.centre
                let angle = { (p: CGPoint) -> Double in Double(atan2(p.y - c.y, p.x - c.x)) * 180 / .pi } // Double, not CGFloat: older Swift will not convert inside the drag tuple
                if drag == nil {
                    let p = v.startLocation, r = hypot(p.x - c.x, p.y - c.y)
                    let dial: Dial
                    if abs(r - Self.outer) < 24 { dial = .colour }
                    else if abs(r - Self.inner) < 30 { dial = p.x < c.x ? .shape : .eyes }
                    else { return }
                    drag = (dial, index(dial), angle(p), 0)
                }
                guard var g = drag else { return }
                var d = angle(v.location) - g.last
                if d > 180 { d -= 360 } else if d < -180 { d += 360 }
                g.last += d; g.turned += d
                drag = g
                let n = count(g.dial), step = g.dial == .colour ? Self.colourStep : Self.innerStep
                let i = ((g.start - Int((g.turned / step).rounded())) % n + n) % n
                if i != index(g.dial) { set(g.dial, i) }
            }
            .onEnded { _ in drag = nil }
    }
}
