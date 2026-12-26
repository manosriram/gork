import SwiftUI

/// Home. Opening Gork usually means "ask something" or "what happened?", so the ask box comes first and largest,
/// then the board in order of urgency: Needs you (blocks work), Running (may need stopping), then the
/// day: Done today, then Coming up. Each shows only when it has something; with none, one line says so. One 760pt column.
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
                    TimelineView(.everyMinute) { tl in
                        Text(Self.greeting(for: tl.date)).font(.display(size: TextSize.title))
                    }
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
                if today?.done.isEmpty == false {
                    section("Done today", gap: 2) {
                        ForEach((today?.done ?? []).sorted { $0.started_at < $1.started_at }) { run in
                            if let bot = run.bot_id.flatMap(root.bot) {
                                line(bot, run.title ?? "", state: run.state, note: run.action == "run" ? MarkdownBlock.plain(run.summary) : "", when: date(run.finished_at ?? run.started_at).formatted(date: .omitted, time: .shortened)) {
                                    if let c = run.conversation_id { root.open(bot: bot.id, conversation: c, message: run.message_id) }
                                }
                            }
                        }
                    }
                }
                if let today, !today.upcoming.isEmpty {
                    section("Coming up", gap: 2) {
                        TimelineView(.everyMinute) { tl in
                            if !today.upcoming.contains(where: { $0.next_run_at.map { Calendar.current.isDate(date($0), inSameDayAs: tl.date) } ?? false }) {
                                hint(today.done.isEmpty ? "No tasks today" : "No more tasks today")
                            }
                        }
                        ForEach(today.upcoming) { task in
                            if let bot = root.bot(task.bot_id) {
                                line(bot, task.title, when: task.next_run_at.map { Self.when(date($0)) } ?? "") { root.open(task: task.id) }
                            }
                        }
                    }
                }
                if let today, today.done.isEmpty, today.upcoming.isEmpty, asks.isEmpty, running.isEmpty {
                    Text("Nothing going on right now. Ask Gork something, or have it remind you or do a task on a schedule.")
                        .font(.ui(size: 15)).foregroundStyle(t.muted)
                }
            }
            .padding(.horizontal, 32).padding(.top, 48).padding(.bottom, 32)
            .frame(maxWidth: 760 + 64)
            .frame(maxWidth: .infinity)
        }
        .thinScrollbar()
        .task(id: root.taskTick) { if let d: Today = try? await API.get("api/today") { today = d } }
    }

    /// The time column: wide enough for "Tomorrow 12:30 AM" on two lines or "12:30 AM" on one.
    private static let times: CGFloat = 84

    private static func greeting(for date: Date) -> String {
        let h = Calendar.current.component(.hour, from: date)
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
        Text(text).font(.ui(size: 15)).foregroundStyle(t.muted).frame(height: 38).padding(.leading, Self.times + 12)
    }

    /// One task line: when, which skill, the title, how it went and what came of it (Done only).
    private func line(_ bot: Bot, _ title: String, state: String? = nil, note: String = "", when: String, open: @escaping () -> Void) -> some View {
        Button(action: open) {
            HStack(spacing: 12) {
                Text(when).font(.ui(size: 14)).foregroundStyle(t.muted).monospacedDigit().multilineTextAlignment(.trailing).lineLimit(2)
                    .frame(width: Self.times, alignment: .trailing)
                SkillIcon(bot: bot)
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.ui(size: 15, weight: .medium)).foregroundStyle(t.ink).lineLimit(1)
                    if !note.isEmpty { Text(note).font(.ui(size: 14)).foregroundStyle(t.muted).lineLimit(2).multilineTextAlignment(.leading) }
                }
                Spacer(minLength: 8)
                if let state {
                    Label(statusWord(state), systemImage: state == "ok" ? "checkmark" : state == "running" ? "circle.dotted" : "exclamationmark")
                        .font(.ui(size: 14)).foregroundStyle(state == "ok" ? t.okText : state == "error" ? t.dangerText : t.attentionText).fixedSize()
                }
            }
            .padding(.vertical, 6).frame(minHeight: 40)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
        .help(note.isEmpty ? "\(title) · \(bot.name)" : "\(title) · \(bot.name)\n\n\(note)")
    }
}

/// The ask box: what you type goes to Gork in a new chat, with an "@" to choose the skill.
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
                TextField("", text: $text, prompt: Text("Ask Gork, or type @ to choose a skill…").foregroundStyle(t.muted), axis: .vertical)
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
            // The focus ring: you can type the moment Today opens, and this shows it.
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

    /// A new chat with Gork, sent and opened.
    private func send() {
        let ask = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !ask.isEmpty, let gork = root.master else { return }
        let chat = root.chat(for: gork)
        text = ""
        chat.newChat()
        chat.input = ask
        chat.send()
        root.route(to: gork)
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
                if let b = root.bot(ask.bot_id) { SkillIcon(bot: b, size: 28) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(title).font(.ui(size: 15, weight: .semibold)).lineLimit(2)
                    Text(detail).font(.ui(size: TextSize.body)).foregroundStyle(t.muted).lineLimit(1)
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 8) {
                if ask.kind == "question" || ask.kind == "skill" { // a drafted skill is read before it's saved
                    Button(ask.kind == "skill" ? "Look it over" : "Answer") { open() }.buttonStyle(PrimaryButton(height: 30))
                } else {
                    ApprovalButtons(id: ask.id, kind: ask.kind, height: 30, short: true).id(ask.id)
                }
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(t.warn, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Theme.attention, lineWidth: 1))
        .contentShape(Rectangle())
        .onTapGesture(perform: open)
        .pointerCursor()
        .help(ask.reason.isEmpty ? ask.command : "\(ask.reason)\n\n\(ask.command)")
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Open its chat", open)
    }

    private func open() { root.open(bot: ask.bot_id, conversation: ask.conversation_id) }
}

/// A skill at work on something you asked or a task that came due: what, who, its latest step. Stop for task runs.
private struct RunningRow: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let conversation: Int
    let live: RootModel.HelperLive

    var body: some View {
        let bot = live.bot.flatMap(root.bot)
        let step = live.steps.last { $0.status == "running" }?.label ?? (live.text.isEmpty ? "Thinking…" : "Writing…")
        HStack(spacing: 10) {
            if let bot { SkillIcon(bot: bot, size: 28) }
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
