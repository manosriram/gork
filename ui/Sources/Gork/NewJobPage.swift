import SwiftUI

/// Where a job starts: the ask box, a few things to try, and what Gork will do by itself later today.
struct NewJobPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var today: Today?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                VStack(alignment: .leading, spacing: 12) {
                    TimelineView(.everyMinute) { tl in
                        Text(Self.greeting(for: tl.date)).font(.display(size: TextSize.display))
                    }
                    AskBox()
                    HStack(spacing: 8) {
                        ForEach(["Summarize my inbox", "Plan my week", "Book a table for Friday"], id: \.self) { s in
                            Button(s) { root.ask(s) }.buttonStyle(ChipButton())
                        }
                    }
                }
                if let next = today?.upcoming, !next.isEmpty {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Coming up").font(.ui(size: 14, weight: .semibold)).foregroundStyle(t.muted).accessibilityAddTraits(.isHeader)
                        ForEach(next.prefix(5)) { line($0) }
                    }
                }
            }
            .padding(.horizontal, 32).padding(.top, 96).padding(.bottom, 32)
            .frame(maxWidth: 680 + 64)
            .frame(maxWidth: .infinity)
        }
        .thinScrollbar()
        .task(id: root.taskTick) { if let d: Today = try? await API.get("api/today") { today = d } }
    }

    private static func greeting(for date: Date) -> String {
        let h = Calendar.current.component(.hour, from: date)
        return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
    }

    @ViewBuilder private func line(_ task: GorkTask) -> some View {
        if let bot = root.bot(task.bot_id) {
            Button { root.open(task: task.id) } label: {
                HStack(spacing: 12) {
                    SkillIcon(bot: bot)
                    Text(task.title).font(.ui(size: 15, weight: .medium)).foregroundStyle(t.ink).lineLimit(1)
                    Spacer(minLength: 8)
                    Text(task.next_run_at.map { friendlyTime(date($0)) } ?? "").font(.ui(size: 14)).foregroundStyle(t.muted).fixedSize()
                }
                .frame(minHeight: 40).contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerCursor()
            .help("\(task.title) · \(bot.name)")
        }
    }
}

/// The ask box: what you type starts a job with Gork, with an "@" to choose the skill.
private struct AskBox: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var text = ""
    @FocusState private var focused: Bool

    private var suggestions: [Bot] { Mention.matches(text, root.skills) }

    var body: some View {
        let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                AvatarView(size: 40, idle: true)
                // Wraps: a one-line field clips the cursor at its right edge once the text is longer than the box.
                TextField("", text: $text, prompt: Text("What do you need? Type @ to choose a skill…").foregroundStyle(t.muted), axis: .vertical)
                    .textFieldStyle(.plain).font(.ui(size: 16)).lineLimit(1...8)
                    .focused($focused)
                    .fieldScrollbar(focused).padding(.vertical, 10)
                    .onSubmit { if let b = suggestions.first { pick(b) } else { send() } }
                    .onKeyPress(.tab) { guard let b = suggestions.first else { return .ignored }; pick(b); return .handled }
                    .accessibilityLabel("Ask Gork")
                Button(action: send) {
                    Image(systemName: "arrow.up").font(.system(size: 13, weight: .bold))
                        .frame(width: 32, height: 32)
                        .background(t.accent, in: Circle())
                        .foregroundStyle(t.onAccent)
                }
                .buttonStyle(.plain).pointerCursor()
                .disabled(empty).opacity(empty ? 0.5 : 1)
                .help("Ask (↩)").accessibilityLabel("Send")
            }
            .padding(.leading, 14).padding(.trailing, 10)
            .frame(minHeight: 54)
            .background(t.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(focused ? t.accent : t.line))
            // The focus ring: you can type the moment this opens, and this shows it.
            .background(RoundedRectangle(cornerRadius: 12).stroke(t.accent.opacity(focused ? 0.22 : 0), lineWidth: 6))
            .shadow(color: .black.opacity(t.isDark || focused ? 0 : 0.05), radius: 1.5, y: 1)
            .contentShape(Rectangle())
            .onTapGesture { focused = true }
            .defaultFocus($focused, true)
            .onAppear { focused = true }
            .onChange(of: text) { root.asking = text.trimmingCharacters(in: .whitespacesAndNewlines) }
            .onDisappear { root.asking = nil }
            if !suggestions.isEmpty { SkillPicker(skills: suggestions, pick: pick) }
        }
    }

    private func pick(_ skill: Bot) { text = Mention.complete(text, skill) }

    private func send() {
        let ask = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ask.isEmpty, root.master != nil else { return }
        text = ""
        root.ask(ask)
    }
}
