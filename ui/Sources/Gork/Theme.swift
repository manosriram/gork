import SwiftUI

/// One theme's colours, as hex. Every theme keeps Sky's lightness steps and changes only the hue, so all read equally well
/// (ThemeTests checks each pair). link: the accent as text; in dark themes a lighter shade of it.
struct Palette: Identifiable {
    let id, name: String
    let dark: Bool
    let bg, sidebar, line, card, soft, panel, ink, muted, accent, selected, bubble, link: String

    /// Sky first in each mode: Gork's own blue, and what an unknown name falls back to.
    static let all = [
        Palette(id: "sky", name: "Sky", dark: false, bg: "#F6FAFF", sidebar: "#E0EEFD", line: "#CFDFF0", card: "#FFFFFF", soft: "#EBF3FC", panel: "#EFF6FE", ink: "#122033", muted: "#4E6078", accent: "#1F5FA8", selected: "#D9E8F9", bubble: "#C6DFFA", link: "#1F5FA8"),
        Palette(id: "linen", name: "Linen", dark: false, bg: "#FCF9F5", sidebar: "#F4EBDE", line: "#E6DBCC", card: "#FFFDFB", soft: "#F6F1E9", panel: "#F9F4EE", ink: "#281E0C", muted: "#6A5C48", accent: "#855030", selected: "#EFE5D6", bubble: "#EADAC2", link: "#855030"),
        Palette(id: "sage", name: "Sage", dark: false, bg: "#F7FBF7", sidebar: "#E4F0E4", line: "#D4E1D4", card: "#FCFEFC", soft: "#EDF4ED", panel: "#F1F7F1", ink: "#152416", muted: "#526452", accent: "#436A44", selected: "#DDEADD", bubble: "#CEE3CD", link: "#436A44"),
        Palette(id: "lavender", name: "Lavender", dark: false, bg: "#FAF9FE", sidebar: "#EDEAF9", line: "#DEDAEB", card: "#FEFEFE", soft: "#F2F1F9", panel: "#F5F4FC", ink: "#211C2E", muted: "#605B71", accent: "#624EA1", selected: "#E7E4F4", bubble: "#DDD8F2", link: "#624EA1"),
        Palette(id: "rose", name: "Rose", dark: false, bg: "#FDF8F9", sidebar: "#F7E8EB", line: "#E9D8DB", card: "#FFFDFE", soft: "#F8EFF1", panel: "#FBF3F4", ink: "#2B1A1E", muted: "#6E585C", accent: "#923D5F", selected: "#F2E1E4", bubble: "#EED4D9", link: "#923D5F"),
        Palette(id: "mist", name: "Mist", dark: false, bg: "#F8FAFB", sidebar: "#E8EDF0", line: "#D8DEE2", card: "#FFFFFF", soft: "#F0F2F4", panel: "#F3F5F7", ink: "#1B2025", muted: "#596065", accent: "#486376", selected: "#E2E7EB", bubble: "#D5DDE4", link: "#486376"),
        Palette(id: "sky", name: "Sky", dark: true, bg: "#10151C", sidebar: "#0B1017", line: "#253140", card: "#17202B", soft: "#1E2937", panel: "#131A23", ink: "#F0F5FB", muted: "#9AA9BC", accent: "#2A6FC2", selected: "#243347", bubble: "#1D3B5E", link: "#7DB8F7"),
        Palette(id: "midnight", name: "Midnight", dark: true, bg: "#12141E", sidebar: "#0D0F19", line: "#2B2E45", card: "#1B1E2F", soft: "#23263B", panel: "#161826", ink: "#F2F4FD", muted: "#A0A6C2", accent: "#5B63C4", selected: "#2B2F4D", bubble: "#2F3369", link: "#A0ACFE"),
        Palette(id: "forest", name: "Forest", dark: true, bg: "#101713", sidebar: "#0B120E", line: "#25342C", card: "#17221C", soft: "#1E2C24", panel: "#131C17", ink: "#F0F6F3", muted: "#9AADA2", accent: "#467E56", selected: "#23372C", bubble: "#1B432F", link: "#93C09E"),
        Palette(id: "plum", name: "Plum", dark: true, bg: "#181218", sidebar: "#130D13", line: "#382B38", card: "#251C25", soft: "#2F2430", panel: "#1E171E", ink: "#F8F3F8", muted: "#B1A2B2", accent: "#8C579C", selected: "#3C2C3D", bubble: "#4B2E4C", link: "#CDA0DB"),
        Palette(id: "cocoa", name: "Cocoa", dark: true, bg: "#191310", sidebar: "#140F0B", line: "#392D26", card: "#261D18", soft: "#30261F", panel: "#1F1814", ink: "#F8F3F1", muted: "#B3A49B", accent: "#9B5E3A", selected: "#3D2F25", bubble: "#4D3322", link: "#DCA688"),
        Palette(id: "graphite", name: "Graphite", dark: true, bg: "#141516", sidebar: "#0F1011", line: "#2F3032", card: "#1E1F21", soft: "#27282A", panel: "#19191B", ink: "#F4F4F5", muted: "#A6A7AA", accent: "#59728C", selected: "#313235", bubble: "#373A3E", link: "#A1B6CC"),
    ]
    static func choices(dark: Bool) -> [Palette] { all.filter { $0.dark == dark } }
    static func named(_ id: String, dark: Bool) -> Palette { let c = choices(dark: dark); return c.first { $0.id == id } ?? c[0] }
}

/// The theme picked for the mode the Mac is in: one for light, one for dark (Settings, General). For the root of each window; the rest read \.theme.
@propertyWrapper
struct CurrentTheme: DynamicProperty {
    @Environment(\.colorScheme) private var scheme
    @AppStorage("lightTheme") private var light = "sky"
    @AppStorage("darkTheme") private var dark = "sky"
    var wrappedValue: Theme { let d = scheme == .dark; return Theme(.named(d ? dark : light, dark: d)) }
}

/// The colours the app draws with. Skills bring their own (SkillLook); in every theme yellow means "needs you"
/// and teal-green "on, running or done".
struct Theme {
    let bg, sidebar, line, card, soft, panel, ink, muted, accent, warn, selected, bubble: Color
    /// The accent as text. In dark mode it's a lighter shade: the button colour is too dim on a dark card.
    let link: Color
    let isDark: Bool

    init(_ p: Palette) {
        isDark = p.dark
        bg = Color(hex: p.bg); sidebar = Color(hex: p.sidebar); line = Color(hex: p.line); card = Color(hex: p.card)
        soft = Color(hex: p.soft); panel = Color(hex: p.panel); ink = Color(hex: p.ink); muted = Color(hex: p.muted)
        accent = Color(hex: p.accent); selected = Color(hex: p.selected); bubble = Color(hex: p.bubble); link = Color(hex: p.link)
        warn = Color(hex: Self.warnHex(p.dark))
    }
    static func warnHex(_ dark: Bool) -> String { dark ? "#2E2812" : "#FFF8E3" }

    /// Status colours, the same in both modes: running/connected/on, needs you (approvals, warnings), failed/destructive.
    static let ok = Color(hex: "#0E9384"), attention = Color(hex: "#E0A100"), danger = Color(hex: "#E03131")

    /// The status colours as text: each mode gets a shade that passes 4.5:1 on its grounds.
    static func textHex(_ dark: Bool) -> (ok: String, attention: String, danger: String) { dark ? ("#3CC9B8", "#F0BC3A", "#FF7A7A") : ("#0B6B5F", "#7F5700", "#C02626") }
    var okText: Color { Color(hex: Self.textHex(isDark).ok) }
    var attentionText: Color { Color(hex: Self.textHex(isDark).attention) }
    var dangerText: Color { Color(hex: Self.textHex(isDark).danger) }

    /// Text on top of the accent colour: white on every theme's accent passes 4.5:1.
    var onAccent: Color { .white }
}

/// Corner radius scale. Controls use sm/md, panels lg/xl, cards and sheets card/sheet.
enum Radius {
    static let sm: CGFloat = 8, md: CGFloat = 10, lg: CGFloat = 12, xl: CGFloat = 14, card: CGFloat = 16, sheet: CGFloat = 18
}

/// Type scale (points), one family (DM Sans) for everything: 24 page titles, 18 dialog and panel titles, 16 the boxes
/// you type to Gork in, 15 names and main text, 14 details, labels and headings. Nothing you read is smaller than 14.
enum TextSize {
    static let glyph: CGFloat = 9, micro: CGFloat = 10.5, caption: CGFloat = 14, meta: CGFloat = 14, label: CGFloat = 15,
               body: CGFloat = 15, lead: CGFloat = 15, subhead: CGFloat = 16, heading: CGFloat = 18, title: CGFloat = 24,
               display: CGFloat = 28, hero: CGFloat = 36
}

/// Spacing scale on a 4pt grid, and the standard control heights.
enum Space {
    static let xxs: CGFloat = 2, xs: CGFloat = 4, sm: CGFloat = 8, md: CGFloat = 12, lg: CGFloat = 16, xl: CGFloat = 20, xxl: CGFloat = 24, xxxl: CGFloat = 32
}
enum ControlHeight {
    static let small: CGFloat = 32, regular: CGFloat = 38, field: CGFloat = 40, large: CGFloat = 44
}

/// Motion: quick ease-outs for hover and press, a soft spring for things that appear.
enum Motion {
    static let hover = Animation.easeOut(duration: 0.15), press = Animation.easeOut(duration: 0.12)
    static let appear = Animation.spring(response: 0.28, dampingFraction: 0.86)
}

private struct ThemeKey: EnvironmentKey {
    static let defaultValue = Theme(.named("sky", dark: false))
}

extension EnvironmentValues {
    var theme: Theme {
        get { self[ThemeKey.self] }
        set { self[ThemeKey.self] = newValue }
    }
}

// MARK: - Buttons

/// Gives a control its hover state, eased in and out quickly.
struct Hovering<Content: View>: View {
    @State private var on = false
    @ViewBuilder let content: (Bool) -> Content
    var body: some View {
        content(on).onHover { h in withAnimation(Motion.hover) { on = h } }
    }
}

/// The heights callers ask for, as the Mac's own control sizes.
/// 26 to 32 is the Mac's regular button (13pt text, as the design draws them); only below that is it small.
private func controlSize(_ height: CGFloat) -> ControlSize { height >= 38 ? .large : height < 26 ? .small : .regular }

/// The Mac's own filled button (.borderedProminent) in the theme's accent; red for the confirming button of a destructive dialog.
struct PrimaryButton: PrimitiveButtonStyle {
    @Environment(\.theme) private var t
    var height: CGFloat = ControlHeight.regular
    var danger = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        // Disabled, the ink-tinted prominent style turns a dark block with unreadable text, so fall back to the plain one.
        Group {
            if enabled { Button(configuration).buttonStyle(.borderedProminent).tint(danger ? .red : t.accent) }
            else { Button(configuration).buttonStyle(.bordered) }
        }
        .controlSize(controlSize(height))
        .font(.ui(size: TextSize.meta, weight: .medium))
        .lineLimit(1)
        .pointerCursor()
    }
}

/// The Mac's own plain button (.bordered); red text for destructive ones.
struct SecondaryButton: PrimitiveButtonStyle {
    var height: CGFloat = ControlHeight.regular
    var danger = false

    func makeBody(configuration: Configuration) -> some View {
        Button(configuration)
            .buttonStyle(.bordered)
            .controlSize(controlSize(height))
            .foregroundStyle(danger ? AnyShapeStyle(.red) : AnyShapeStyle(.primary))
            .font(.ui(size: TextSize.meta, weight: .medium))
            .lineLimit(1)
            .pointerCursor()
    }
}

/// Muted glyph on nothing; a soft fill appears on hover.
struct IconButton: ButtonStyle {
    @Environment(\.theme) private var t
    @Environment(\.isEnabled) private var enabled
    var size: CGFloat = ControlHeight.small

    func makeBody(configuration: Configuration) -> some View {
        Hovering { hover in
            configuration.label
                .font(.ui(size: TextSize.body, weight: .medium))
                .frame(width: size, height: size)
                .background(configuration.isPressed ? t.selected : hover && enabled ? t.soft : .clear, in: RoundedRectangle(cornerRadius: 6))
                .foregroundStyle(hover && enabled ? t.ink : t.muted)
                .opacity(enabled ? 1 : 0.4)
                .contentShape(Rectangle())
                .pointerCursor()
        }
    }
}

/// A pill chip (skills, examples, suggestions): white with a hairline; chosen, a pale accent with accent text and border.
struct ChipButton: ButtonStyle {
    @Environment(\.theme) private var t
    var on = false
    var height: CGFloat = 28

    func makeBody(configuration: Configuration) -> some View {
        Hovering { hover in
            configuration.label
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
                .font(.ui(size: TextSize.meta, weight: .medium))
                .padding(.horizontal, height < 28 ? 10 : 12)
                .frame(height: height)
                .background(on ? t.accent.opacity(t.isDark ? 0.22 : 0.1) : configuration.isPressed || hover ? t.soft : t.card, in: Capsule())
                .overlay(Capsule().strokeBorder(on ? t.accent : t.line))
                .foregroundStyle(on ? t.link : t.ink)
                .contentShape(Capsule())
                .pointerCursor()
        }
    }
}

// MARK: - Controls

/// Pill switch: teal-green track when on, hairline track when off; the knob slides.
struct SwitchStyle: ToggleStyle {
    @Environment(\.theme) private var t
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        // Only the track: every switch sits next to its own text, and drawing the label too printed it twice.
        // Callers name it with accessibilityLabel.
        Button { configuration.isOn.toggle() } label: {
            Capsule()
                .fill(configuration.isOn ? Theme.ok : t.selected)
                .overlay(Capsule().strokeBorder(configuration.isOn ? .clear : t.line))
                .frame(width: 30, height: 18)
                .overlay(alignment: configuration.isOn ? .trailing : .leading) {
                    Circle().fill(configuration.isOn ? t.onAccent : t.isDark ? t.muted : t.card)
                        .shadow(color: .black.opacity(0.18), radius: 1.5, y: 1)
                        .padding(2)
                }
                .animation(Motion.appear, value: configuration.isOn)
                .opacity(enabled ? 1 : 0.45)
                .contentShape(Capsule())
                .pointerCursor()
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(.isToggle)
        .accessibilityValue(configuration.isOn ? "On" : "Off")
    }
}

/// A whole number with − and + either side, in place of the stock Stepper.
struct NumberStepper: View {
    @Environment(\.theme) private var t
    @Binding var value: Int
    let range: ClosedRange<Int>

    var body: some View {
        HStack(spacing: 0) {
            step("minus", -1)
            Text("\(value)").font(.ui(size: TextSize.body, weight: .semibold)).monospacedDigit().frame(minWidth: 28)
            step("plus", 1)
        }
        .padding(.horizontal, Space.xxs)
        .frame(height: ControlHeight.small)
        .background(t.card, in: Capsule())
        .overlay(Capsule().strokeBorder(t.line))
        .accessibilityElement(children: .ignore)
        .accessibilityValue("\(value)")
        .accessibilityAdjustableAction { $0 == .increment ? bump(1) : bump(-1) }
    }

    private func step(_ icon: String, _ by: Int) -> some View {
        Button { bump(by) } label: { Image(systemName: icon).font(.ui(size: TextSize.caption, weight: .bold)) }
            .buttonStyle(IconButton(size: 28))
            .disabled(!range.contains(value + by))
    }
    private func bump(_ by: Int) { value = min(max(value + by, range.lowerBound), range.upperBound) }
}

/// Indeterminate spinner: a muted arc turning, in place of ProgressView.
/// Uses a GPU-composited rotation animation rather than TimelineView(.animation), avoiding 60–120Hz SwiftUI body redraws.
struct Spinner: View {
    @Environment(\.theme) private var t
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var size: CGFloat = 14
    @State private var spinning = false

    var body: some View {
        Circle()
            .trim(from: 0, to: 0.72)
            .stroke(t.muted, style: StrokeStyle(lineWidth: max(1.5, size / 9), lineCap: .round))
            .rotationEffect(.degrees(spinning ? 360 : 0))
            .animation(reduceMotion ? nil : .linear(duration: 0.9).repeatForever(autoreverses: false), value: spinning)
            .onAppear { if !reduceMotion { spinning = true } }
            .onDisappear { spinning = false }
            .frame(width: size, height: size)
            .accessibilityLabel("Loading")
    }
}

// MARK: - Dialogs

/// Confirmation drawn in the app's own style: an icon, the question, what happens, then Cancel and the action.
/// Esc cancels and Return confirms.
struct ConfirmDialog: View {
    @Environment(\.theme) private var t
    @Environment(\.dismiss) private var dismiss
    let title: String
    let message: String
    let action: String
    let destructive: Bool
    let perform: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: Space.lg) {
            Image(systemName: destructive ? "exclamationmark.triangle.fill" : "questionmark.circle.fill")
                .font(.ui(size: TextSize.subhead, weight: .semibold))
                .foregroundStyle(destructive ? Theme.danger : t.ink)
                .frame(width: 36, height: 36)
                .background((destructive ? Theme.danger : t.ink).opacity(0.1), in: RoundedRectangle(cornerRadius: Radius.md))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: Space.xs + 2) {
                Text(title).font(.ui(size: TextSize.subhead, weight: .semibold)).foregroundStyle(t.ink)
                Text(message).font(.ui(size: TextSize.label)).foregroundStyle(t.muted).fixedSize(horizontal: false, vertical: true)
            }
            HStack(spacing: Space.sm + 2) {
                Spacer()
                Button("Cancel") { dismiss() }
                    .buttonStyle(SecondaryButton(height: ControlHeight.small + 2))
                    .keyboardShortcut(.cancelAction)
                Button(action) { perform(); dismiss() }
                    .buttonStyle(PrimaryButton(height: ControlHeight.small + 2, danger: destructive))
                    .keyboardShortcut(.defaultAction)
            }
            .padding(.top, Space.xs)
        }
        .padding(Space.xxl)
        .frame(width: 380)
        .presentationBackground(t.card)
    }
}

extension View {
    /// Asks before acting on `item`, in a ConfirmDialog sheet. The sheet closes, setting `item` to nil, either way.
    func confirm<T>(_ item: Binding<T?>, title: @escaping (T) -> String, message: @escaping (T) -> String,
                    action: String, destructive: Bool = true, perform: @escaping (T) -> Void) -> some View {
        modifier(Confirm(item: item, title: title, message: message, action: action, destructive: destructive, perform: perform))
    }

    /// The same, for a plain on/off flag.
    func confirm(_ isPresented: Binding<Bool>, title: String, message: String, action: String,
                 destructive: Bool = true, perform: @escaping () -> Void) -> some View {
        confirm(Binding<Bool?>(get: { isPresented.wrappedValue ? true : nil }, set: { isPresented.wrappedValue = $0 ?? false }),
                title: { _ in title }, message: { _ in message }, action: action, destructive: destructive) { _ in perform() }
    }
}

private struct Confirm<T>: ViewModifier {
    @Environment(\.theme) private var t
    @Binding var item: T?
    let title: (T) -> String, message: (T) -> String
    let action: String, destructive: Bool
    let perform: (T) -> Void
    /// The last item shown, so the sheet keeps its text while it animates away after `item` goes nil.
    @State private var shown: T?

    func body(content: Content) -> some View {
        content
            .onChange(of: item != nil) { if let item { shown = item } }
            .sheet(isPresented: Binding(get: { item != nil }, set: { if !$0 { item = nil } })) {
                if let v = item ?? shown {
                    ConfirmDialog(title: title(v), message: message(v), action: action, destructive: destructive) { perform(v) }
                        .environment(\.theme, t)
                }
            }
    }
}

// MARK: - Small pieces

struct Tag: View {
    @Environment(\.theme) private var t
    let text: String
    var body: some View {
        Text(text)
            .font(.ui(size: TextSize.meta, weight: .medium))
            .lineLimit(1).fixedSize() // a tag is one word or two: never broken mid-word
            .padding(.horizontal, 7).frame(height: 20)
            .background(t.soft, in: RoundedRectangle(cornerRadius: 4))
            .foregroundStyle(t.muted)
    }
}

/// Text field drawn like the designs: card background, hairline border.
struct FieldBox<C: View>: View {
    @Environment(\.theme) private var t
    @ViewBuilder let content: C
    var body: some View {
        content
            .textFieldStyle(.plain)
            .font(.ui(size: TextSize.body))
            .foregroundStyle(t.ink)
            .padding(.horizontal, 12)
            .frame(minHeight: ControlHeight.field)
            .background(t.card, in: RoundedRectangle(cornerRadius: Radius.md))
            .overlay(RoundedRectangle(cornerRadius: Radius.md).strokeBorder(t.line))
    }
}

/// A text field as the design draws them: 30pt, card ground, hairline, 6pt corners.
struct BoxedField: ViewModifier {
    @Environment(\.theme) private var t
    var height: CGFloat = 30
    func body(content: Content) -> some View {
        content
            .textFieldStyle(.plain)
            .foregroundStyle(t.ink)
            .padding(.horizontal, 10)
            .frame(height: height)
            .background(t.card, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(t.line))
    }
}

extension View {
    func boxed(height: CGFloat = 30) -> some View { modifier(BoxedField(height: height)) }

    func card(_ t: Theme, radius: CGFloat = Radius.card, padding: CGFloat = 20) -> some View {
        self.padding(padding)
            .background(t.card, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).strokeBorder(t.line))
    }
}

/// A dropdown that looks like FieldBox. `options` are (value, label); the selected label is shown.
struct Dropdown: View {
    @Environment(\.theme) private var t
    let options: [(String, String)]
    let selected: String
    var placeholder = "Choose…"
    let onPick: (String) -> Void

    var body: some View {
        Menu {
            ForEach(options, id: \.0) { value, label in
                Button { onPick(value) } label: {
                    if value == selected { Label(label, systemImage: "checkmark") } else { Text(label) }
                }
            }
        } label: {
            HStack {
                Text(options.first { $0.0 == selected }?.1 ?? placeholder)
                    .lineLimit(1).truncationMode(.tail)
                    .foregroundStyle(options.contains { $0.0 == selected } ? t.ink : t.muted)
                Spacer()
                // The Mac pop-up button's blue chevrons, so it reads as a menu at a glance.
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(.white)
                    .frame(width: 18, height: 18).background(t.accent, in: RoundedRectangle(cornerRadius: 4)).accessibilityHidden(true)
            }
            .font(.ui(size: TextSize.label))
            .padding(.leading, 10).padding(.trailing, 6)
            .frame(height: 30)
            .background(t.card, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(t.line))
            .shadow(color: .black.opacity(t.isDark ? 0 : 0.05), radius: 0.5, y: 1)
            .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain).pointerCursor()
        .menuIndicator(.hidden)
    }
}

extension View {
    /// Makes a view a real button, so the keyboard and VoiceOver reach it. Not for views with buttons of their own inside.
    func tappable(_ action: @escaping () -> Void) -> some View {
        Button(action: action) { self }.buttonStyle(.plain)
    }

    /// Pointing-hand cursor while hovering (tabs, table rows and other clickable things).
    func pointerCursor() -> some View {
        pointerStyle(.link)
    }
}

/// App type: DM Sans for all text, IBM Plex Mono for code.
/// The fonts ship in Gork.app/Contents/Resources/Fonts (ATSApplicationFontsPath); a bare `swift run` falls back to the system font.
extension Font {
    static func ui(size: CGFloat, weight: Weight = .regular) -> Font {
        .custom("DM Sans", fixedSize: size).weight(weight)
    }
    /// A title: DM Sans semibold.
    static func display(size: CGFloat) -> Font {
        .custom("DM Sans", fixedSize: size).weight(.semibold)
    }
    static func code(size: CGFloat, weight: Weight = .regular) -> Font {
        .custom("IBM Plex Mono", fixedSize: size).weight(weight)
    }
}

/// A thin scroll thumb drawn over the edge, for scroll views that hide the system scroller (which could take a
/// gutter when "always show scroll bars" is on). Shows while scrolling or hovered, then fades. Drag it to scroll.
struct ThinScrollbar: ViewModifier {
    @Environment(\.theme) private var t
    @State private var geo: ScrollGeometry?
    @State private var position = ScrollPosition()
    @State private var active = false
    @State private var hover = false
    @State private var onThumb = false
    @State private var dragFrom: CGFloat? // the content offset when a drag began

    func body(content: Content) -> some View {
        content
            .scrollIndicators(.never)
            .scrollPosition($position)
            .onScrollGeometryChange(for: ScrollGeometry.self) { $0 } action: { _, g in geo = g }
            .onScrollPhaseChange { _, phase in withAnimation(.easeOut(duration: phase == .idle ? 0.6 : 0.15)) { active = phase != .idle } }
            .onHover { h in withAnimation(.easeOut(duration: 0.2)) { hover = h } }
            .overlay(alignment: .topTrailing) {
                if let g = geo, g.contentSize.height > g.containerSize.height + 1 {
                    let box = g.containerSize.height, total = g.contentSize.height
                    let h = max(28, box * box / total)
                    let top = -g.contentInsets.top
                    let travel = max(0, total - box)
                    let at = min(max(0, g.contentOffset.y - top), travel)
                    let dragging = dragFrom != nil
                    Capsule().fill(t.muted.opacity(dragging || onThumb ? 0.75 : active ? 0.55 : 0.3))
                        .frame(width: dragging || onThumb ? 7 : 5, height: h)
                        .frame(width: 14, height: h, alignment: .trailing) // a wider strip to grab than to see
                        .contentShape(Rectangle())
                        .offset(x: -3, y: travel > 0 ? at / travel * (box - h) : 0)
                        .opacity(active || hover || dragging ? 1 : 0)
                        .onHover { h in withAnimation(.easeOut(duration: 0.15)) { onThumb = h } }
                        .gesture(
                            DragGesture(minimumDistance: 0)
                                .onChanged { v in
                                    let from = dragFrom ?? g.contentOffset.y
                                    dragFrom = from
                                    // The thumb moves box - h for the content's whole travel.
                                    let y = from + v.translation.height * (box - h > 0 ? travel / (box - h) : 0)
                                    position.scrollTo(y: min(max(top, y), top + travel))
                                }
                                .onEnded { _ in dragFrom = nil }
                        )
                }
            }
    }
}

extension View {
    func thinScrollbar() -> some View { modifier(ThinScrollbar()) }
}

/// An ⓘ that explains something. Its note shows quickly on hover; a system tooltip takes over a second.
/// A bubble drawn in place, so rows below it need a lower zIndex than the row holding it.
struct InfoTip: View {
    @Environment(\.theme) private var t
    let text: String
    @State private var hovering = false
    @State private var shown = false

    init(_ text: String) { self.text = text }

    var body: some View {
        Image(systemName: "info.circle")
            .foregroundStyle(shown ? t.ink : t.muted)
            .onHover { inside in
                hovering = inside
                if inside {
                    Task { try? await Task.sleep(for: .milliseconds(150)); if hovering { shown = true } }
                } else {
                    shown = false
                }
            }
            .overlay(alignment: .top) {
                if shown {
                    Text(text)
                        .font(.ui(size: TextSize.meta, weight: .regular))
                        .foregroundStyle(t.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(width: 240, alignment: .leading)
                        .padding(10)
                        .background(t.card, in: RoundedRectangle(cornerRadius: 8))
                        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(t.line))
                        .shadow(color: .black.opacity(0.18), radius: 10, y: 4)
                        .fixedSize()
                        .offset(y: 22)
                        .allowsHitTesting(false)
                        .transition(.opacity)
                }
            }
            .animation(.easeOut(duration: 0.1), value: shown)
            .accessibilityLabel(text)
    }
}

/// The same faces as Font.ui and Font.code, for AppKit text.
extension NSFont {
    static func ui(size: CGFloat, weight: NSFont.Weight = .regular) -> NSFont {
        let d = NSFontDescriptor(fontAttributes: [
            .family: "DM Sans",
            .traits: [NSFontDescriptor.TraitKey.weight: weight],
        ])
        return NSFont(descriptor: d, size: size) ?? .systemFont(ofSize: size, weight: weight)
    }
    static func code(size: CGFloat) -> NSFont {
        NSFont(descriptor: NSFontDescriptor(fontAttributes: [.family: "IBM Plex Mono"]), size: size) ?? .monospacedSystemFont(ofSize: size, weight: .regular)
    }
}

extension View {
    /// A scrollbar beside a text field that has grown to its line limit, shown while it's typed in and there's more text than fits.
    func fieldScrollbar(_ focused: Bool) -> some View { modifier(FieldScrollbar(focused: focused)) }
}

/// SwiftUI's TextField scrolls past its line limit but shows no bar, and in a ScrollView the cursor isn't followed.
/// So this reads the scroll position from the AppKit editor behind the focused field, attaching observers only while focused.
// shortcut: shows the position only, it can't be dragged; wrap an NSTextView in an NSScrollView if that's wanted.
private struct FieldScrollbar: ViewModifier {
    @Environment(\.theme) private var t
    let focused: Bool
    @State private var bar: Bar? // nil: everything fits
    struct Bar: Equatable { var top: CGFloat, size: CGFloat } // fractions of the text's height

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .trailing) {
                if focused {
                    FieldScrollbarOverlay(bar: $bar)
                }
            }
            .onChange(of: focused) { if !focused { bar = nil } }
    }
}

private struct FieldScrollbarOverlay: View {
    @Environment(\.theme) private var t
    @Binding var bar: FieldScrollbar.Bar?

    var body: some View {
        Group {
            if let bar {
                GeometryReader { g in
                    Capsule().fill(t.muted.opacity(0.6))
                        .frame(width: 4, height: g.size.height * bar.size)
                        .offset(y: g.size.height * bar.top)
                }
                .frame(width: 4).offset(x: 5) // in the gap before the button
            } else {
                Color.clear.frame(width: 0, height: 0)
            }
        }
        .allowsHitTesting(false).accessibilityHidden(true)
        .onReceive(NotificationCenter.default.publisher(for: NSView.boundsDidChangeNotification)) { update($0) }
        .onReceive(NotificationCenter.default.publisher(for: NSView.frameDidChangeNotification)) { update($0) }
    }

    private func update(_ n: Notification) {
        guard let v = n.object as? NSView, let clip = v as? NSClipView ?? v.superview as? NSClipView,
              let editor = clip.documentView as? NSTextView, editor.isFieldEditor, editor.window?.firstResponder === editor else { return }
        let all = editor.frame.height, seen = clip.documentVisibleRect.intersection(editor.frame)
        let new = all > seen.height + 1 ? FieldScrollbar.Bar(top: (seen.minY - editor.frame.minY) / all, size: seen.height / all) : nil
        // Later: this arrives during layout, when state can't change.
        if new != bar { DispatchQueue.main.async { bar = new } }
    }
}
