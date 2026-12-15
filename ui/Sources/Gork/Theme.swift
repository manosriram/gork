import SwiftUI

/// Graphite: near-black (or cool off-white) grounds, hairline borders, monochrome buttons.
/// Colour comes from the bots' block characters, not the chrome.
struct Theme {
    let bg, sidebar, line, card, soft, panel, ink, muted, accent, warn, selected: Color
    let isDark: Bool

    init(dark: Bool) {
        isDark = dark
        if dark {
            bg = Color(hex: "#111113"); sidebar = Color(hex: "#0C0C0E"); line = Color(hex: "#26262B"); card = Color(hex: "#18181B")
            soft = Color(hex: "#202024"); panel = Color(hex: "#141417"); ink = Color(hex: "#F4F4F5"); muted = Color(hex: "#9C9CA4")
            warn = Color(hex: "#2B2618"); selected = Color(hex: "#26262B"); accent = Color(hex: "#F4F4F5")
        } else {
            bg = Color(hex: "#F7F7F8"); sidebar = Color(hex: "#EEEEF0"); line = Color(hex: "#E1E1E5"); card = .white
            soft = Color(hex: "#F0F0F2"); panel = Color(hex: "#F3F3F5"); ink = Color(hex: "#141416"); muted = Color(hex: "#6C6C74")
            warn = Color(hex: "#FFF6E5"); selected = Color(hex: "#E6E6EA"); accent = Color(hex: "#141416")
        }
    }

    /// Status colours, the same in both modes: running/connected, needs you (approvals, warnings), failed/destructive.
    static let ok = Color(hex: "#2F9E44"), attention = Color(hex: "#D08A2E"), danger = Color(hex: "#E03131")

    /// Text on top of the accent color.
    var onAccent: Color { isDark ? Color(hex: "#111113") : .white }
    /// The page ground: a soft vertical fall-off rather than a flat fill.
    var backdrop: LinearGradient {
        LinearGradient(colors: isDark ? [Color(hex: "#18181B"), Color(hex: "#0D0D0F")] : [Color(hex: "#FBFBFC"), Color(hex: "#F0F0F2")], startPoint: .top, endPoint: .bottom)
    }
}

private struct ThemeKey: EnvironmentKey {
    static let defaultValue = Theme(dark: false)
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
        content(on).onHover { h in withAnimation(.easeOut(duration: 0.15)) { on = h } }
    }
}

struct PrimaryButton: ButtonStyle {
    @Environment(\.theme) private var t
    @Environment(\.isEnabled) private var enabled
    var height: CGFloat = 38

    func makeBody(configuration: Configuration) -> some View {
        Hovering { hover in
            configuration.label
                .lineLimit(1)
                .font(.ui(size: 13, weight: .semibold))
                .padding(.horizontal, 16)
                .frame(height: height)
                .background(t.accent.opacity(configuration.isPressed ? 0.8 : hover && enabled ? 0.9 : 1), in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(LinearGradient(colors: [.white.opacity(t.isDark ? 0.5 : 0.16), .clear], startPoint: .top, endPoint: .bottom), lineWidth: 1))
                .shadow(color: .black.opacity(t.isDark ? 0.4 : 0.14), radius: 6, y: 2)
                .foregroundStyle(t.onAccent)
                .scaleEffect(configuration.isPressed ? 0.98 : 1)
                .opacity(enabled ? 1 : 0.45)
                .contentShape(Rectangle())
                .pointerCursor()
                .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
        }
    }
}

struct SecondaryButton: ButtonStyle {
    @Environment(\.theme) private var t
    @Environment(\.isEnabled) private var enabled
    var height: CGFloat = 38
    var danger = false

    /// Capsule with a hairline and a leading dot that lights up on hover.
    func makeBody(configuration: Configuration) -> some View {
        let red = Theme.danger
        Hovering { hover in
            HStack(spacing: 7) {
                Circle().fill(.foreground).frame(width: 6, height: 6).opacity(hover && enabled ? 1 : 0.35)
                configuration.label.lineLimit(1)
            }
            .font(.ui(size: 13, weight: .medium))
            .padding(.leading, 13).padding(.trailing, 16)
            .frame(height: height)
            .background(configuration.isPressed ? (danger ? red.opacity(0.14) : t.selected) : hover && enabled ? (danger ? red.opacity(0.07) : t.soft) : .clear, in: Capsule())
            .overlay(Capsule().strokeBorder(danger ? red.opacity(0.45) : t.line))
            .foregroundStyle(danger ? red : t.ink)
            .scaleEffect(configuration.isPressed ? 0.98 : 1)
            .opacity(enabled ? 1 : 0.45)
            .contentShape(Capsule())
            .pointerCursor()
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
        }
    }
}

/// Muted glyph; an ink ring appears on hover.
struct IconButton: ButtonStyle {
    @Environment(\.theme) private var t
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        Hovering { hover in
            configuration.label
                .font(.ui(size: 14, weight: .medium))
                .frame(width: 32, height: 32)
                .background(configuration.isPressed ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(t.ink, lineWidth: 1.5).opacity(hover && enabled ? 1 : 0))
                .foregroundStyle(hover && enabled ? t.ink : t.muted)
                .opacity(enabled ? 1 : 0.4)
                .contentShape(Rectangle())
                .pointerCursor()
        }
    }
}

/// Header button with an icon and a short label (the past-chats menu): a hairline frame, so it reads as a menu.
struct PillButton: ButtonStyle {
    @Environment(\.theme) private var t
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        Hovering { hover in
            configuration.label
                .font(.ui(size: 14, weight: .medium))
                .padding(.horizontal, 9)
                .frame(minWidth: 32, minHeight: 32)
                .background(configuration.isPressed ? t.selected : hover && enabled ? t.soft : .clear, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(t.line))
                .foregroundStyle(hover && enabled ? t.ink : t.muted)
                .opacity(enabled ? 1 : 0.4)
                .contentShape(Rectangle())
                .pointerCursor()
        }
    }
}

/// Soft toggle chip (skills, suggestions) with a status dot: on turns it green.
struct ChipButton: ButtonStyle {
    @Environment(\.theme) private var t
    var on = false

    func makeBody(configuration: Configuration) -> some View {
        Hovering { hover in
            HStack(spacing: 7) {
                Circle().fill(on ? Theme.ok : t.muted).frame(width: 7, height: 7).opacity(on ? 1 : 0.5)
                configuration.label.lineLimit(1)
            }
            .fixedSize(horizontal: true, vertical: false)
            .font(.ui(size: 13, weight: .medium))
            .padding(.leading, 11).padding(.trailing, 14)
            .frame(height: 32)
            .background(on ? Theme.ok.opacity(0.16) : configuration.isPressed || hover ? t.selected : t.soft, in: Capsule())
            .foregroundStyle(t.ink)
            .contentShape(Capsule())
            .pointerCursor()
        }
    }
}

// MARK: - Small pieces

struct SectionLabel: View {
    @Environment(\.theme) private var t
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text.uppercased())
            .font(.ui(size: 11, weight: .semibold))
            .tracking(0.6)
            .foregroundStyle(t.muted)
    }
}

struct Tag: View {
    @Environment(\.theme) private var t
    let text: String
    var body: some View {
        Text(text)
            .font(.ui(size: 12, weight: .medium))
            .lineLimit(1).fixedSize() // a tag is one word or two: never broken mid-word
            .padding(.horizontal, 9).padding(.vertical, 4)
            .background(t.soft, in: RoundedRectangle(cornerRadius: 7))
            .foregroundStyle(t.muted)
    }
}

struct StatusPill: View {
    @Environment(\.theme) private var t
    let text: String
    let busy: Bool
    /// Not busy and good to go: green.
    var ready = false
    /// Busy and waiting on you, rather than working: amber.
    var waiting = false
    /// A dot and a word, so the state never rests on colour alone.
    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(waiting ? Theme.attention : busy || ready ? Theme.ok : t.line).frame(width: 8, height: 8)
            Text(text).font(.ui(size: 12, weight: .medium)).foregroundStyle(busy ? t.ink : t.muted)
        }
        .padding(.vertical, 4)
    }
}

/// Text field drawn like the designs: card background, hairline border.
struct FieldBox<C: View>: View {
    @Environment(\.theme) private var t
    @ViewBuilder let content: C
    var body: some View {
        content
            .textFieldStyle(.plain)
            .font(.ui(size: 14))
            .foregroundStyle(t.ink)
            .padding(.horizontal, 12)
            .frame(minHeight: 40)
            .background(t.card, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
    }
}

extension View {
    func card(_ t: Theme, radius: CGFloat = 16, padding: CGFloat = 20) -> some View {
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
                Image(systemName: "chevron.up.chevron.down").font(.ui(size: 11, weight: .semibold)).foregroundStyle(t.muted).accessibilityHidden(true)
            }
            .font(.ui(size: 14))
            .padding(.horizontal, 12)
            .frame(minHeight: 40)
            .background(t.card, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
            .contentShape(Rectangle())
        }
        .menuStyle(.button)
        .buttonStyle(.plain).pointerCursor()
        .menuIndicator(.hidden)
    }
}

extension View {
    /// Pointing-hand cursor while hovering (sidebar rows and other clickable rows).
    func pointerCursor() -> some View {
        pointerStyle(.link)
    }
}

/// App type: Bricolage Grotesque for titles (18pt and up), DM Sans for everything else, IBM Plex Mono for code.
/// The fonts ship in Gork.app/Contents/Resources/Fonts (ATSApplicationFontsPath); a bare `swift run` falls back to the system font.
extension Font {
    static func ui(size: CGFloat, weight: Weight = .regular) -> Font {
        .custom(size >= 18 ? "Bricolage Grotesque" : "DM Sans", fixedSize: size).weight(weight)
    }
    static func code(size: CGFloat, weight: Weight = .regular) -> Font {
        .custom("IBM Plex Mono", fixedSize: size).weight(weight)
    }
}
