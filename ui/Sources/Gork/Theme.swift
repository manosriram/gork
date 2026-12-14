import SwiftUI

/// Colors from the design canvas. One light and one dark palette; the accent is user-picked.
struct Theme {
    let bg, sidebar, line, card, soft, panel, ink, muted, accent, warn, selected: Color
    let isDark: Bool

    static let accents: [(id: String, label: String, light: String, dark: String)] = [
        ("indigo", "Indigo", "#4F46E5", "#7C7CFF"), ("teal", "Teal", "#0C8599", "#3BC9DB"),
        ("orange", "Orange", "#E8590C", "#FF922B"), ("pink", "Pink", "#C2255C", "#F06595"),
        ("graphite", "Graphite", "#1C1B19", "#E4E4E7"),
    ]

    init(dark: Bool, accent: String) {
        isDark = dark
        let a = Self.accents.first { $0.id == accent } ?? Self.accents[0]
        self.accent = Color(hex: dark ? a.dark : a.light)
        if dark {
            bg = Color(hex: "#121214"); sidebar = Color(hex: "#18181B"); line = Color(hex: "#2A2A2E"); card = Color(hex: "#1C1C20")
            soft = Color(hex: "#23232A"); panel = Color(hex: "#161619"); ink = Color(hex: "#F4F4F5"); muted = Color(hex: "#A1A1AA")
            warn = Color(hex: "#3A2A1C"); selected = Color(hex: "#26262B")
        } else {
            bg = Color(hex: "#FBFAF8"); sidebar = Color(hex: "#F3F1EC"); line = Color(hex: "#E7E3DB"); card = .white
            soft = Color(hex: "#F1EFEA"); panel = Color(hex: "#F6F4EF"); ink = Color(hex: "#1C1B19"); muted = Color(hex: "#6B6760")
            warn = Color(hex: "#FFF1E6"); selected = Color(hex: "#E9E6DF")
        }
    }

    /// Text on top of the accent color.
    var onAccent: Color { isDark && accent == Color(hex: "#E4E4E7") ? Color(hex: "#121214") : .white }
}

private struct ThemeKey: EnvironmentKey {
    static let defaultValue = Theme(dark: false, accent: "indigo")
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

    func makeBody(configuration: Configuration) -> some View {
        let red = Color(hex: "#E03131")
        Hovering { hover in
            configuration.label
                .lineLimit(1)
                .font(.ui(size: 13, weight: .medium))
                .padding(.horizontal, 16)
                .frame(height: height)
                .background(configuration.isPressed ? (danger ? red.opacity(0.14) : t.selected) : hover && enabled ? (danger ? red.opacity(0.07) : t.soft) : t.card, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(danger ? red.opacity(0.45) : t.line))
                .foregroundStyle(danger ? red : t.ink)
                .scaleEffect(configuration.isPressed ? 0.98 : 1)
                .opacity(enabled ? 1 : 0.45)
                .contentShape(Rectangle())
                .pointerCursor()
                .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
        }
    }
}

/// Icon button for headers (history, new chat, edit).
struct IconButton: ButtonStyle {
    @Environment(\.theme) private var t
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        Hovering { hover in
            configuration.label
                .font(.ui(size: 14, weight: .medium))
                .frame(width: 32, height: 32)
                .background(configuration.isPressed ? t.selected : hover && enabled ? t.soft : .clear, in: RoundedRectangle(cornerRadius: 8))
                .foregroundStyle(hover && enabled ? t.ink : t.muted)
                .opacity(enabled ? 1 : 0.4)
                .contentShape(Rectangle())
                .pointerCursor()
        }
    }
}

/// Header button with an icon and a short label (the past-chats menu).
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
                .foregroundStyle(hover && enabled ? t.ink : t.muted)
                .opacity(enabled ? 1 : 0.4)
                .contentShape(Rectangle())
                .pointerCursor()
        }
    }
}

/// Pill-shaped toggle chip (skills, suggestions).
struct ChipButton: ButtonStyle {
    @Environment(\.theme) private var t
    var on = false

    func makeBody(configuration: Configuration) -> some View {
        Hovering { hover in
            configuration.label
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
                .font(.ui(size: 13, weight: .medium))
                .padding(.horizontal, 14)
                .frame(height: 32)
                .background(on ? t.ink : configuration.isPressed ? t.selected : hover ? t.soft : t.card, in: Capsule())
                .overlay(Capsule().strokeBorder(on ? .clear : t.line))
                .foregroundStyle(on ? t.bg : t.ink)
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
            .padding(.horizontal, 9).padding(.vertical, 4)
            .background(t.soft, in: RoundedRectangle(cornerRadius: 7))
            .foregroundStyle(t.isDark ? t.muted : Color(hex: "#4A4640"))
    }
}

struct StatusPill: View {
    @Environment(\.theme) private var t
    let text: String
    let busy: Bool
    var body: some View {
        Text(text)
            .font(.ui(size: 12, weight: .semibold))
            .padding(.horizontal, 10).padding(.vertical, 4)
            .background(busy ? (t.isDark ? Color(hex: "#3A2A1C") : Color(hex: "#FFF1E6")) : (t.isDark ? Color(hex: "#1B2E22") : Color(hex: "#EBF7EE")), in: Capsule())
            .foregroundStyle(busy ? (t.isDark ? Color(hex: "#FFA94D") : Color(hex: "#B4470A")) : (t.isDark ? Color(hex: "#69DB7C") : Color(hex: "#2B8A3E")))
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
                Image(systemName: "chevron.up.chevron.down").font(.ui(size: 11, weight: .semibold)).foregroundStyle(t.muted)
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

/// App type: SF Rounded everywhere (code stays monospaced).
extension Font {
    static func ui(size: CGFloat, weight: Weight = .regular) -> Font {
        .system(size: size, weight: weight, design: .rounded)
    }
}
