import SwiftUI

/// Home. Opening Gork usually means "ask something" or "what happened?", so the ask box comes first and largest,
/// then the board in order of urgency: Needs you (blocks work), Running (may need stopping), then Coming up and
/// Done today side by side, since they're glanced at, not acted on. One 760pt column, read top to bottom.
struct TodayPage: View {
    @EnvironmentObject private var root: RootModel
    @EnvironmentObject private var helpers: HelperStore
    @Environment(\.theme) private var t
    @State private var today: Today?

    var body: some View {
        let asks = root.approvals.sorted { $0.created_at < $1.created_at }
        let running = helpers.live.merging(root.chatRuns) { _, own in own }.filter { $0.value.bot.flatMap(root.bot) != nil }.sorted { $0.key < $1.key }
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                VStack(alignment: .leading, spacing: 8) {
                    Text(Self.greeting).font(.display(size: TextSize.title))
                    AskBox()
                }
                if !asks.isEmpty {
                    section("Needs you · \(asks.count)", gap: 8) { ForEach(asks) { NeedsYou(ask: $0) } }
                }
                if !running.isEmpty {
                    section("Running · \(running.count)", gap: 8) {
                        ForEach(running, id: \.key) { c, h in RunningRow(conversation: c, live: h) }
                    }
                }
                HStack(alignment: .top, spacing: 32) {
                    section("Coming up", gap: 2) {
                        ForEach(today?.upcoming ?? []) { task in
                            if let bot = root.bot(task.bot_id) {
                                line(bot, task.title, when: task.next_run_at.map { Self.when(date($0)) } ?? "") { root.open(task: task.id) }
                            }
                        }
                        if today?.upcoming.isEmpty == true { hint("Nothing scheduled this week") }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    section("Done today", gap: 2) {
                        ForEach(today?.done ?? []) { run in
                            if let bot = run.bot_id.flatMap(root.bot) {
                                line(bot, run.title ?? "", state: run.state, note: run.action == "run" ? MarkdownBlock.plain(run.summary) : "", when: date(run.finished_at ?? run.started_at).formatted(date: .omitted, time: .shortened)) {
                                    if let c = run.conversation_id { root.open(bot: bot.id, conversation: c, message: run.message_id) }
                                }
                            }
                        }
                        if today?.done.isEmpty == true { hint("Nothing yet") }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.horizontal, 32).padding(.top, 48).padding(.bottom, 32)
            .frame(maxWidth: 760 + 64)
            .frame(maxWidth: .infinity)
        }
        .thinScrollbar()
        .task(id: root.taskTick) { if let d: Today = try? await API.get("api/today") { today = d } }
    }

    private static var greeting: String {
        let h = Calendar.current.component(.hour, from: Date())
        return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"
    }

    /// Within a day, the time ("2:00 AM"); further off, the day ("Dec 23").
    static func when(_ d: Date) -> String {
        let time = d.formatted(date: .omitted, time: .shortened)
        if Calendar.current.isDateInTomorrow(d) { return "Tomorrow \(time)" }
        return d.timeIntervalSinceNow < 86_400 ? time : d.formatted(.dateTime.month(.abbreviated).day())
    }

    private func section<C: View>(_ title: String, gap: CGFloat, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: gap) {
            Text(title).font(.ui(size: 14, weight: .semibold)).foregroundStyle(t.muted).accessibilityAddTraits(.isHeader)
            content()
        }
    }

    private func hint(_ text: String) -> some View {
        Text(text).font(.ui(size: 15)).foregroundStyle(t.muted).frame(height: 38)
    }

    /// One line of Coming up or Done today: face, title, how it went and what came of it (Done only), when.
    private func line(_ bot: Bot, _ title: String, state: String? = nil, note: String = "", when: String, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 11) {
                Face(bot: bot, size: 44, height: 24, dot: false)
                Text(title).foregroundStyle(t.ink).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                if let state {
                    Circle().fill(statusColor(state)).frame(width: 9, height: 9).accessibilityLabel(statusWord(state))
                }
                Text(when).foregroundStyle(t.muted).monospacedDigit()
            }
            .font(.ui(size: 15))
            .frame(height: 38)
                if !note.isEmpty {
                    Text(note).font(.ui(size: TextSize.body)).foregroundStyle(t.muted).lineLimit(3).multilineTextAlignment(.leading)
                        .padding(.leading, 55).padding(.bottom, 8)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
        .help(note.isEmpty ? title : "\(title)\n\n\(note)")
    }
}

/// The ask box: what you type goes to Gork in a new chat, or to the bot you @ (an "@" offers the bots by name).
private struct AskBox: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var text = ""
    @FocusState private var focused: Bool

    /// The word being typed after an "@", while it's the last thing in the box.
    private var mention: String? {
        guard let r = text.range(of: "@", options: .backwards), !text[r.upperBound...].contains(" ") else { return nil }
        let before = text[..<r.lowerBound]
        return before.isEmpty || before.last == " " ? String(text[r.upperBound...]) : nil
    }
    private var suggestions: [Bot] {
        guard let q = mention else { return [] }
        return root.bots.filter { !$0.isMaster && (q.isEmpty || $0.name.localizedCaseInsensitiveContains(q)) }
    }
    /// The bot named with an @ in the text (the longest name wins, so "@Trip Buddy" beats "@Trip"), and the text without it.
    private var target: (bot: Bot?, rest: String) {
        let lower = text.lowercased()
        guard let bot = root.bots.filter({ lower.contains("@" + $0.name.lowercased()) }).max(by: { $0.name.count < $1.name.count }),
              let r = text.range(of: "@" + bot.name, options: .caseInsensitive) else { return (nil, text) }
        var rest = text
        rest.removeSubrange(r)
        return (bot, rest.replacingOccurrences(of: "  ", with: " "))
    }

    var body: some View {
        let to = target.bot ?? root.master
        let empty = target.rest.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                if let to { Face(bot: to, size: 44, height: 28, dot: false) }
                // Wraps: a one-line field clips the cursor at its right edge once the text is longer than the box.
                TextField("", text: $text, prompt: Text("Ask Gork, or @ a bot…").foregroundStyle(t.muted), axis: .vertical)
                    .textFieldStyle(.plain).font(.ui(size: 16)).lineLimit(1...8)
                    .focused($focused)
                    .fieldScrollbar(focused).padding(.vertical, 10)
                    .onSubmit { if let b = suggestions.first { pick(b) } else { send() } }
                    .onKeyPress(.tab) { guard let b = suggestions.first else { return .ignored }; pick(b); return .handled }
                    .accessibilityLabel(to.map { "Ask \($0.name)" } ?? "Ask Gork")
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
            // The focus ring: you can type the moment Today opens, and this shows it.
            .background(RoundedRectangle(cornerRadius: 12).stroke(t.accent.opacity(focused ? 0.22 : 0), lineWidth: 6))
            .shadow(color: .black.opacity(t.isDark || focused ? 0 : 0.05), radius: 1.5, y: 1)
            .contentShape(Rectangle())
            .onTapGesture { focused = true }
            .defaultFocus($focused, true)
            .onAppear { focused = true }
            .onChange(of: text) { root.asking = to.map { ($0, target.rest.trimmingCharacters(in: .whitespacesAndNewlines)) } }
            .onDisappear { root.asking = nil }
            if !suggestions.isEmpty {
                VStack(spacing: 1) {
                    ForEach(suggestions.prefix(6)) { b in
                        Button { pick(b) } label: {
                            Hovering { hover in
                                HStack(spacing: 8) {
                                    Face(bot: b, dot: false)
                                    Text(b.name).font(.ui(size: TextSize.label, weight: .semibold))
                                    Text(b.role).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
                                    Spacer(minLength: 0)
                                }
                                .padding(.horizontal, 8).frame(height: 32)
                                .background(hover || b.id == suggestions.first?.id ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
                                .contentShape(Rectangle())
                            }
                        }
                        .buttonStyle(.plain).pointerCursor()
                    }
                }
                .padding(4)
                .background(t.card, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
            }
        }
    }

    private func pick(_ bot: Bot) {
        if let r = text.range(of: "@", options: .backwards) { text.replaceSubrange(r.lowerBound..., with: "@\(bot.name) ") }
    }

    /// A new chat with the bot, sent and opened.
    private func send() {
        let (bot, rest) = target
        let ask = rest.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ask.isEmpty, let to = bot ?? root.master else { return }
        let chat = root.chat(for: to)
        text = ""
        chat.newChat()
        chat.input = ask
        chat.send()
        root.route(to: to)
    }
}

/// An ask waiting on you, answered right here. One that's a question opens its chat, where its choices fit.
private struct NeedsYou: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let ask: Approval

    var body: some View {
        let first = ask.command.split(separator: "\n").first.map(String.init) ?? ask.command
        let title = ask.kind == nil ? "Run \(first)" : ask.reason.isEmpty ? first : ask.reason
        let detail = ask.kind == nil && !ask.reason.isEmpty ? "\(ask.bot_name) · \(ask.reason)" : ask.bot_name
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 11) {
                if let b = root.bot(ask.bot_id) { Face(bot: b, size: 44, height: 28, dot: false) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.ui(size: 15, weight: .semibold)).lineLimit(2)
                    Text(detail).font(.ui(size: TextSize.body)).foregroundStyle(t.muted).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                if ask.kind == "question" {
                    Button("Answer") { open() }.buttonStyle(PrimaryButton(height: 30))
                } else {
                    ApprovalButtons(id: ask.id, kind: ask.kind, height: 30, short: true).id(ask.id)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(t.card, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.attention, lineWidth: 1.5))
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .pointerCursor()
        .help(ask.reason.isEmpty ? ask.command : "\(ask.reason)\n\n\(ask.command)")
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Open its chat", open)
    }

    private func open() { root.open(bot: ask.bot_id, conversation: ask.conversation_id) }
}

/// A bot at work on something you handed it or a task that came due: what, who, its latest step. Stop for task runs.
private struct RunningRow: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let conversation: Int
    let live: RootModel.HelperLive

    var body: some View {
        let bot = live.bot.flatMap(root.bot)
        let step = live.steps.last { $0.status == "running" }?.label ?? (live.text.isEmpty ? "Thinking…" : "Writing…")
        HStack(spacing: 10) {
            if let bot { Face(bot: bot, size: 44, height: 28) }
            VStack(alignment: .leading, spacing: 1) {
                Text(live.task).font(.ui(size: 15, weight: .semibold)).lineLimit(1)
                Text("\(bot?.name ?? "") · \(step)").font(.ui(size: TextSize.body)).foregroundStyle(t.muted).lineLimit(1)
            }
            Spacer(minLength: 8)
            if root.liveRuns.contains(where: { $0.id == conversation }) {
                Button("Stop") { Task { let _: [String: Bool]? = try? await API.send("POST", "api/conversations/\(conversation)/stop") } }
                    .buttonStyle(SecondaryButton(height: 30))
            } else if let bot, root.chatRuns[conversation] != nil {
                Button("Stop") { root.chat(for: bot).stop(conversation) }.buttonStyle(SecondaryButton(height: 30))
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .background(t.card, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(t.line))
        .contentShape(Rectangle())
        .onTapGesture { if let bot { root.open(bot: bot.id, conversation: conversation) } }
        .pointerCursor()
        .accessibilityElement(children: .contain)
    }
}
