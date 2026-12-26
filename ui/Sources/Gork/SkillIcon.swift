import SwiftUI

/// How a skill looks: one of ten colours and one of a few icons, by the names gorkd accepts (COLORS and ICONS in db.ts).
/// A new skill gets the first colour nobody wears and keeps it. Blue is Gork's, yellow means "needs you", teal-green "on or done"
/// and red "failed", so none of those is offered.
enum SkillLook {
    /// name, dark, pale: a dark icon on a pale tile in light mode, the other way round in dark mode. Every pair passes 4.5:1.
    static let colors: [(name: String, dark: String, pale: String)] = [
        ("purple", "#6A45C4", "#E9E1FC"), ("orange", "#AE400E", "#FFE0CF"), ("green", "#2A7529", "#D9F2D6"), ("magenta", "#B0207E", "#FCDCF0"),
        ("brown", "#7A4B1E", "#F1E0CF"), ("plum", "#7B2D5B", "#F0D9E6"), ("olive", "#5F6B12", "#EBEFC8"), ("slate", "#4A5568", "#E2E7EE"),
        ("grape", "#8E3BB0", "#F3DFFA"), ("charcoal", "#33363B", "#DEDEE0"),
    ]
    static let gork = (name: "blue", dark: "#1F5FA8", pale: "#D9E9FB")
    /// Icon names and their SF Symbols.
    static let icons: [(name: String, symbol: String)] = [
        ("mail", "envelope"), ("calendar", "calendar"), ("globe", "globe"), ("bag", "bag"), ("card", "creditcard"), ("bell", "bell"),
        ("server", "server.rack"), ("folder", "folder"), ("doc", "doc.text"), ("phone", "iphone"), ("photo", "photo"), ("wrench", "wrench.adjustable"),
        ("food", "fork.knife"), ("chart", "chart.bar"), ("heart", "heart"), ("book", "book"), ("code", "chevron.left.forwardslash.chevron.right"), ("spark", "sparkles"),
    ]
    static func color(_ name: String?) -> (name: String, dark: String, pale: String) { colors.first { $0.name == name } ?? colors[7] }
    static func symbol(_ name: String?) -> String { icons.first { $0.name == name }?.symbol ?? "sparkles" }

    /// The colour a new skill gets, shown while it's being made; the same rule as gorkd's nextColor.
    static func next(_ used: [String?]) -> String {
        colors.map(\.name).enumerated().min { a, b in
            let n = { (c: String) in used.filter { $0 == c }.count }
            return (n(a.element), a.offset) < (n(b.element), b.offset)
        }!.element
    }
}

/// A coloured tile with an icon.
struct SkillTile: View {
    @Environment(\.colorScheme) private var scheme
    var color: String?
    var icon: String?
    var gork = false
    var size: CGFloat = 26

    var body: some View {
        let c = gork ? SkillLook.gork : SkillLook.color(color), dark = scheme == .dark
        Image(systemName: gork ? "sparkles" : SkillLook.symbol(icon))
            .font(.system(size: size * 0.5, weight: .medium))
            .foregroundStyle(Color(hex: dark ? c.pale : c.dark))
            .frame(width: size, height: size)
            .background(Color(hex: dark ? c.dark : c.pale), in: RoundedRectangle(cornerRadius: size * 0.23))
            .accessibilityHidden(true)
    }
}

/// A skill's tile; Gork's own is blue.
struct SkillIcon: View {
    let bot: Bot
    var size: CGFloat = 26
    var body: some View { SkillTile(color: bot.color, icon: bot.icon, gork: bot.isMaster, size: size) }
}

extension Bot {
    /// Turned off, Gork never uses it. (A gorkd from before 0.14 doesn't say: on.)
    var isOn: Bool { enabled ?? true }

    /// What Gork uses it for, in a few words: what you wrote, else taken from its instructions.
    var role: String {
        if isMaster { return "Everything else" }
        if let u = use_for, !u.isEmpty { return u }
        let sentences = persona.split(separator: ".", omittingEmptySubsequences: true).map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        let first = Self.toUser(sentences.first { !$0.lowercased().hasPrefix("you are") } ?? sentences.first ?? "")
        return first.split(separator: ":").first.map(String.init) ?? first // "Looks after your home server: anything about…" says enough before the colon
    }

    /// Instructions talk to the skill; a list talks to you: "You help the user manage email" reads "Helps you manage email".
    static func toUser(_ s: String) -> String {
        var s = s
        if s.hasPrefix("You "), let verb = s.dropFirst(4).split(separator: " ").first.map(String.init), !["can", "will", "must", "should", "have", "do"].contains(verb) {
            let es = ["s", "x", "z", "ch", "sh", "o"].contains { verb.hasSuffix($0) }
            let ies = verb.hasSuffix("y") && !["a", "e", "o", "u"].contains(verb.dropLast().suffix(1))
            let does = ies ? verb.dropLast() + "ies" : verb + (es ? "es" : "s")
            s = does.prefix(1).uppercased() + does.dropFirst() + s.dropFirst(4 + verb.count)
        }
        return s.replacingOccurrences(of: "the user's", with: "your").replacingOccurrences(of: "the user’s", with: "your").replacingOccurrences(of: "the user", with: "you")
    }
}

/// Choosing a skill by typing "@".
enum Mention {
    /// The word being typed after an "@", while it's the last thing in the text (not one inside an email address).
    static func query(_ text: String) -> String? {
        guard let r = text.range(of: "@", options: .backwards), !text[r.upperBound...].contains(" ") else { return nil }
        let before = text[..<r.lowerBound]
        return before.isEmpty || before.last == " " ? String(text[r.upperBound...]) : nil
    }
    /// The skills that word could mean. Turned-off ones aren't offered.
    static func matches(_ text: String, _ skills: [Bot]) -> [Bot] {
        guard let q = query(text) else { return [] }
        return skills.filter { $0.isOn && (q.isEmpty || $0.name.localizedCaseInsensitiveContains(q)) }
    }
    static func complete(_ text: String, _ skill: Bot) -> String {
        guard let r = text.range(of: "@", options: .backwards) else { return text }
        return text[..<r.lowerBound] + "@\(skill.name) "
    }
    /// The same question for another skill: a skill named at its start is swapped for the new one.
    static func swap(_ text: String, to skill: Bot, of skills: [Bot]) -> String {
        var rest = text
        if let old = skills.filter({ text.lowercased().hasPrefix("@" + $0.name.lowercased()) }).max(by: { $0.name.count < $1.name.count }) {
            rest = String(text.dropFirst(old.name.count + 1)).trimmingCharacters(in: .whitespaces)
        }
        return "@\(skill.name) \(rest)"
    }
}

/// The skills an "@" could mean, in a box beside the field. The first is what ↩ picks.
struct SkillPicker: View {
    @Environment(\.theme) private var t
    let skills: [Bot]
    let pick: (Bot) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("Choose a skill").font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted).padding(.horizontal, 8).padding(.vertical, 4)
            ForEach(skills.prefix(8)) { b in
                Button { pick(b) } label: {
                    Hovering { hover in
                        SkillLine(skill: b)
                            .background(hover || b.id == skills.first?.id ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
                    }
                }
                .buttonStyle(.plain).pointerCursor()
            }
        }
        .padding(6)
        .background(t.card, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
        .shadow(color: .black.opacity(t.isDark ? 0.3 : 0.1), radius: 10, y: 4)
    }
}

/// Icon, name, what it's for: one row of a list of skills.
struct SkillLine: View {
    @Environment(\.theme) private var t
    let skill: Bot
    var body: some View {
        HStack(spacing: 10) {
            SkillIcon(bot: skill)
            Text(skill.name).font(.ui(size: TextSize.label, weight: .semibold)).lineLimit(1).frame(width: 112, alignment: .leading)
            Text(skill.role).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8).frame(height: 36)
        .contentShape(Rectangle())
    }
}
