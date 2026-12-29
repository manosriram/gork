import SwiftUI

// MARK: - Formatting

/// "Today 6:00 PM", "Tomorrow 8:00 AM", "Mon 9:00 AM", or "1 Jan, 9:00 AM".
func friendlyTime(_ d: Date) -> String {
    let cal = Calendar.current
    let time = d.formatted(date: .omitted, time: .shortened)
    if cal.isDateInToday(d) { return "Today \(time)" }
    if cal.isDateInTomorrow(d) { return "Tomorrow \(time)" }
    if cal.isDateInYesterday(d) { return "Yesterday \(time)" }
    if abs(d.timeIntervalSinceNow) < 6 * 86_400 { return "\(d.formatted(.dateTime.weekday(.abbreviated))) \(time)" }
    return d.formatted(.dateTime.day().month(.abbreviated).hour().minute())
}

private func duration(_ run: TaskRun) -> String? {
    guard let end = run.finished_at else { return nil }
    let s = Int((end - run.started_at) / 1000)
    return s < 60 ? "\(s) s" : "\(s / 60) m \(String(format: "%02d", s % 60)) s"
}

func statusColor(_ status: String) -> Color {
    switch status {
    case "ok": Theme.ok
    case "partial": Theme.attention
    case "error": Theme.danger
    default: Color(hex: "#8A8A93")
    }
}

/// The same in words, for VoiceOver and tooltips: colour alone doesn't say it.
func statusWord(_ status: String) -> String {
    switch status { case "ok": "Done"; case "partial": "Not all done"; case "error": "Failed"; default: "Running" }
}

// MARK: - Model

@MainActor
final class TasksModel: ObservableObject {
    @Published var tasks: [GorkTask] = []
    @Published var selected: Int?
    @Published var runs: [TaskRun] = []
    @Published var error: String?
    @Published var loaded = false
    /// Finished one-time tasks fold to a count under the list: they rarely need a look.
    @Published var showDone = false

    var recurring: [GorkTask] { tasks.filter(\.repeats) }
    var once: [GorkTask] { tasks.filter { !$0.repeats && !$0.finished } }
    var done: [GorkTask] { tasks.filter(\.finished) }
    var current: GorkTask? { tasks.first { $0.id == selected } }

    func load() async {
        do {
            let list: [GorkTask] = try await API.get("api/tasks")
            guard !Task.isCancelled else { return }
            tasks = list
            error = nil
            loaded = true
            if current == nil { selected = nil } // deleted
            await loadRuns()
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription } // a newer load replaced this one
        }
    }

    /// Selects a task, unfolding Done if it's there.
    func focus(_ id: Int) {
        guard tasks.contains(where: { $0.id == id }) else { return }
        if done.contains(where: { $0.id == id }) { showDone = true }
        selected = id
    }

    func loadRuns() async {
        if runs.first?.task_id != selected { runs = [] } // don't show another task's runs while these load
        guard let id = selected, let list: [TaskRun] = try? await API.get("api/tasks/\(id)/runs"), id == selected else { return }
        runs = list
    }

    func setEnabled(_ task: GorkTask, _ on: Bool) async {
        await act { let _: GorkTask = try await API.send("PUT", "api/tasks/\(task.id)", body: ["enabled": on]) }
    }

    /// Starts the task; returns its run, whose chat already exists.
    func runNow(_ task: GorkTask) async -> TaskRun? {
        var run: TaskRun?
        await act { run = try await API.send("POST", "api/tasks/\(task.id)/run") }
        return run
    }

    /// Saves changed fields (the prompt).
    func update(_ task: GorkTask, _ body: [String: String]) async {
        await act { let _: GorkTask = try await API.send("PUT", "api/tasks/\(task.id)", body: body) }
    }

    func stop(_ conversation: Int) async {
        await act { let _: [String: Bool] = try await API.send("POST", "api/conversations/\(conversation)/stop") }
    }

    func delete(_ task: GorkTask) async {
        await act { let _: [String: Bool] = try await API.send("DELETE", "api/tasks/\(task.id)") }
    }

    private func act(_ f: () async throws -> Void) async {
        do {
            try await f()
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Page

/// The jobs Gork starts by itself: a sentence to set one up, then a line for each with how its last runs went, its next one, Run now
/// and its switch. Click one for what it does, its schedule and history, in a card beside the list.
struct RepeatsPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @StateObject private var m = TasksModel()
    @State private var editing: GorkTask?
    @State private var confirmDelete: GorkTask?
    @State private var say = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("Repeats").font(.ui(size: TextSize.display, weight: .bold)).accessibilityAddTraits(.isHeader)
                Text("Jobs Gork starts by itself.").font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
            }
            sentence
            if let error = m.error {
                Label(error, systemImage: "exclamationmark.triangle").font(.ui(size: TextSize.label)).foregroundStyle(t.attentionText).textSelection(.enabled)
            }
            if !m.loaded && m.error == nil {
                Spinner(size: 22).frame(maxWidth: .infinity).padding(.top, 70)
                Spacer()
            } else {
                HStack(alignment: .top, spacing: 20) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 18) {
                            section("Repeating", m.recurring)
                            if m.recurring.contains(where: { $0.recent?.isEmpty == false }) { legend }
                            section("Once", m.once)
                            if !m.done.isEmpty { done }
                            if m.loaded, m.tasks.isEmpty {
                                Text("Nothing repeats yet. Say it above, like “every morning at 8, sum up my inbox” or “remind me to call Mom at 6”.")
                                    .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                            }
                        }
                        .padding(.bottom, 32)
                    }
                    .thinScrollbar()
                    if let task = m.current {
                        ScrollView { detail(task).padding(.bottom, 32) }
                            .thinScrollbar()
                            .frame(width: 340)
                    }
                }
            }
        }
        .padding(.horizontal, 32).padding(.top, 36)
        .frame(maxWidth: 1000 + 64, maxHeight: .infinity, alignment: .top)
        .frame(maxWidth: .infinity)
        .task(id: root.taskTick) { await m.load(); focusPending() }
        .onChange(of: root.pendingTask) { focusPending() }
        .onChange(of: m.selected) { Task { await m.loadRuns() } }
        .sheet(item: $editing) { task in
            ScheduleEditor(task: task) { changed in
                editing = nil
                if changed { Task { await m.load() } }
            }
            .environment(\.theme, t)
        }
        .confirm($confirmDelete, title: { "Delete \($0.title)?" }, message: { _ in "Its run history is deleted too." }, action: "Delete") { task in
            Task { await m.delete(task) }
        }
    }

    /// Gork reads the schedule out of the sentence, in a job of its own where you can put it right.
    private var sentence: some View {
        let empty = say.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        func setUp() { if !empty { root.ask(say.trimmingCharacters(in: .whitespacesAndNewlines)); say = "" } }
        return HStack(spacing: 10) {
            Image(systemName: "clock").font(.system(size: 15)).foregroundStyle(t.muted)
            TextField("", text: $say, prompt: Text("Every Sunday evening, plan my dinners").foregroundStyle(t.muted), axis: .vertical)
                .textFieldStyle(.plain).font(.ui(size: 16)).lineLimit(1...4).onSubmit(setUp)
                .accessibilityLabel("What should repeat, and when")
            Button("Set it up", action: setUp).buttonStyle(PrimaryButton(height: 32)).disabled(empty)
        }
        .padding(.leading, 14).padding(.trailing, 10).padding(.vertical, 9)
        .background(t.card, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
    }

    private static let marks: [(id: String, name: String)] = [("done", "Done"), ("quiet", "Nothing new"), ("partly", "Partly done"), ("failed", "Failed"), ("running", "Running")]
    private func color(_ mark: String) -> Color {
        switch mark { case "done": Theme.ok; case "partly": Theme.attention; case "failed": Theme.danger; case "running": t.accent; default: t.muted.opacity(0.4) }
    }

    /// What the strips' colours mean: the ones there are.
    private var legend: some View {
        let there = Set(m.recurring.flatMap { $0.recent ?? [] })
        return HStack(spacing: 14) {
            ForEach(Self.marks.filter { there.contains($0.id) }, id: \.id) { mark in
                HStack(spacing: 5) {
                    RoundedRectangle(cornerRadius: 2).fill(color(mark.id)).frame(width: 7, height: 12)
                    Text(mark.name).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                }
            }
        }
        .accessibilityHidden(true) // each strip says it in words
    }

    /// How the last ten runs went, oldest first.
    private func strip(_ recent: [String]) -> some View {
        let words = Self.marks.compactMap { m in let n = recent.filter { $0 == m.id }.count; return n == 0 ? nil : "\(n) \(m.name.lowercased())" }.joined(separator: ", ")
        return HStack(spacing: 2) {
            ForEach(Array(recent.enumerated()), id: \.offset) { _, r in RoundedRectangle(cornerRadius: 2).fill(color(r)).frame(width: 7, height: 18) }
        }
        .frame(width: 88, alignment: .trailing)
        .help("Last runs: \(words)")
        .accessibilityElement().accessibilityLabel("Last runs: \(words)")
    }

    /// Starts it. A run opens its job, where Gork is shown at work; a reminder just goes out.
    private func run(_ task: GorkTask) {
        Task {
            if let run = await m.runNow(task), task.action == "run", let c = run.conversation_id { root.open(bot: task.bot_id, conversation: c, message: run.message_id) }
        }
    }

    private func focusPending() {
        guard m.loaded, let id = root.pendingTask else { return }
        root.pendingTask = nil
        m.focus(id)
    }

    // MARK: List

    @ViewBuilder private func section(_ title: String, _ tasks: [GorkTask]) -> some View {
        if !tasks.isEmpty {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.ui(size: TextSize.meta, weight: .semibold)).padding(.bottom, 4).accessibilityAddTraits(.isHeader)
                ForEach(tasks) { row($0) }
            }
        }
    }

    /// Finished one-time tasks, folded to a count.
    private var done: some View {
        VStack(alignment: .leading, spacing: 2) {
            Button { withAnimation(Motion.hover) { m.showDone.toggle() } } label: {
                HStack(spacing: 4) {
                    Text("Done · \(m.done.count)")
                    Image(systemName: "chevron.right").font(.system(size: 9, weight: .bold)).rotationEffect(.degrees(m.showDone ? 90 : 0))
                }
                .font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerCursor()
            .accessibilityValue(m.showDone ? "Expanded" : "Collapsed")
            if m.showDone { ForEach(m.done) { row($0) } }
        }
    }

    /// The name and when, how its last runs went, when it runs next, Run now (while no card beside it has it) and its switch. A paused one is dimmed.
    private func row(_ task: GorkTask) -> some View {
        let on = task.id == m.selected
        let bot = root.bot(task.bot_id)
        return HStack(spacing: 10) {
            if let bot { SkillIcon(bot: bot, size: 34) }
            VStack(alignment: .leading, spacing: 1) {
                Text(task.title).font(.ui(size: TextSize.label, weight: .semibold)).lineLimit(1)
                Text(task.when).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if task.repeats, let recent = task.recent { strip(recent) } else if let last = task.last, last.status != "running" {
                Circle().fill(statusColor(last.state)).frame(width: 7, height: 7)
                    .help("Last run: \(statusWord(last.state).lowercased())")
                    .accessibilityLabel("Last run: \(statusWord(last.state).lowercased())")
            }
            Text(next(task)).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1).frame(width: 132, alignment: .leading)
            if m.current == nil, !task.finished {
                Button(task.action == "remind" ? "Send now" : "Run now") { run(task) }.buttonStyle(SecondaryButton(height: 28)).disabled(task.running)
            }
            if !task.finished {
                Toggle("", isOn: Binding(get: { task.isOn }, set: { on in Task { await m.setEnabled(task, on) } }))
                    .toggleStyle(SwitchStyle())
                    .help(task.isOn ? "Pause" : "Resume").accessibilityLabel("\(task.title) on")
            }
        }
        .padding(.horizontal, 12)
        .frame(height: 58)
        .background(on ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 8))
        .opacity(task.isOn || task.finished ? 1 : 0.6)
        .contentShape(Rectangle())
        .overlay(alignment: .bottom) { Rectangle().fill(t.line).frame(height: 1).opacity(on ? 0 : 1) }
        .onTapGesture { m.selected = on ? nil : task.id }
        .pointerCursor()
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { m.selected = task.id }
    }

    /// When it runs next: "Tomorrow 8:00 AM" within the week, "Jan 1" past it, or "Running" / "Paused"; for a finished one, when it ran.
    private func next(_ task: GorkTask) -> String {
        if task.running { return "Running" }
        if task.finished { return task.last.map { friendlyTime(date($0.started_at)) } ?? "" }
        if !task.isOn { return "Paused" }
        guard let at = task.next_run_at.map(date) else { return "" }
        return at.timeIntervalSinceNow < 6 * 86_400 ? friendlyTime(at) : at.formatted(.dateTime.month(.abbreviated).day())
    }

    // MARK: Detail

    /// Reads top to bottom: what and whose, when (a sentence, checked faster than a form), what it does, run it, what happened.
    private func detail(_ task: GorkTask) -> some View {
        let bot = root.bot(task.bot_id)
        return VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                if let bot { SkillIcon(bot: bot, size: 32) }
                VStack(alignment: .leading, spacing: 0) {
                    Text(task.title).font(.display(size: TextSize.heading)).lineLimit(2).textSelection(.enabled)
                    Text(bot?.name ?? task.bot_id).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                }
                Spacer(minLength: 0)
                Button { confirmDelete = task } label: { Image(systemName: "trash") }
                    .buttonStyle(IconButton(size: 28)).help("Delete").accessibilityLabel("Delete")
                Button { m.selected = nil } label: { Image(systemName: "xmark").font(.system(size: 12, weight: .semibold)) }
                    .buttonStyle(IconButton(size: 28)).help("Close").accessibilityLabel("Close")
            }
            HStack(spacing: 8) {
                Image(systemName: "clock").font(.system(size: 12)).foregroundStyle(t.muted)
                Text(task.when).font(.ui(size: TextSize.label)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                if !task.finished {
                    Button { editing = task } label: {
                        Hovering { hover in
                            Label("Edit", systemImage: "pencil")
                                .font(.ui(size: TextSize.label, weight: .medium))
                                .padding(.horizontal, 10).frame(height: 24)
                                .background(hover ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
                                .contentShape(Rectangle())
                        }
                    }
                    .buttonStyle(.plain).pointerCursor()
                    .accessibilityLabel("Edit schedule")
                }
            }
            .padding(.leading, 10).padding(.trailing, 4).frame(height: 32)
            .background(t.soft, in: RoundedRectangle(cornerRadius: 6))
            TaskPrompt(task: task) { body in await m.update(task, body) }.id(task.id)
            HStack(spacing: 8) {
                Button { run(task) } label: { Label(task.action == "remind" ? "Send now" : "Run now", systemImage: "play.fill") }
                    .buttonStyle(PrimaryButton(height: 28))
                    .disabled(task.running)
                // A run in progress stops like a chat reply: by its chat.
                if task.running, let c = m.runs.first(where: { $0.status == "running" })?.conversation_id {
                    Button("Stop") { Task { await m.stop(c) } }.buttonStyle(SecondaryButton(height: 28, danger: true))
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                Text("History").font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
                if m.runs.isEmpty {
                    Text(task.next_run_at.map { "Hasn't run yet. First run: \(friendlyTime(date($0)))." } ?? "Hasn't run yet.")
                        .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).padding(.top, 4)
                }
                ForEach(m.runs.prefix(20)) { run in runRow(run, task: task) }
            }
        }
        .padding(16)
        .background(t.card, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
    }

    /// One line: when, then what came of it. Click to open the run's chat; hover for the whole summary.
    private func runRow(_ run: TaskRun, task: GorkTask) -> some View {
        let note = run.status == "running" ? "Running…" : run.quiet == 1 ? "Nothing new"
            : run.summary.isEmpty ? (run.status == "ok" ? "Done" : "Failed") : MarkdownBlock.plain(run.summary)
        return Button {
            if let convo = run.conversation_id {
                root.open(bot: task.bot_id, conversation: convo, message: run.message_id ?? (run.task_id > 0 && task.action == "run" ? 0 : nil))
            }
        } label: {
            HStack(spacing: 8) {
                Circle().fill(statusColor(run.state)).frame(width: 7, height: 7).accessibilityLabel(statusWord(run.state))
                Text(friendlyTime(date(run.started_at))).foregroundStyle(t.ink).fixedSize()
                Text(note).foregroundStyle(t.muted).lineLimit(1)
                Spacer(minLength: 0)
            }
            .font(.ui(size: TextSize.meta))
            .frame(height: 28)
            .overlay(alignment: .bottom) { Rectangle().fill(t.isDark ? t.line : t.soft).frame(height: 1) }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerCursor()
        .disabled(run.conversation_id == nil)
        .help(run.status == "running" ? "" : (run.state == "partial" ? "Not all done. " : "") + MarkdownBlock.plain(run.summary) + (duration(run).map { "\n\nTook \($0)." } ?? ""))
    }
}

// MARK: - Prompt

/// What a run is given. The pencil edits the prompt, with the wand to write it.
private struct TaskPrompt: View {
    @Environment(\.theme) private var t
    let task: GorkTask
    let save: ([String: String]) async -> Void
    @State private var draft: String?
    @State private var writing = false
    @State private var error: String?
    @State private var textHeight: CGFloat = 0 // the description's own height, so a short one gets a short box

    var body: some View {
        if let draft { editor(draft) } else { shown }
    }

    private var shown: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(task.action == "remind" ? "Reminder" : "What it does").font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
                Spacer()
                Button { draft = task.prompt } label: { Image(systemName: "pencil") }
                    .buttonStyle(IconButton(size: 22))
                    .help("Edit").accessibilityLabel("Edit what it does")
            }
            // Fits a short prompt; a long one scrolls inside 200pt instead of pushing Run now and the history away.
            ScrollView {
                Text(task.prompt)
                    .font(.ui(size: TextSize.label)).lineSpacing(3)
                    .textSelection(.enabled)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { textHeight = $0 }
            }
            .frame(height: min(max(textHeight, 38), 200))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(t.line))
        }
    }

    private func editor(_ text: String) -> some View {
        let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return VStack(alignment: .leading, spacing: 8) {
            TextEditor(text: Binding(get: { draft ?? "" }, set: { draft = $0 }))
                .font(.ui(size: TextSize.body)).lineSpacing(3)
                .scrollContentBackground(.hidden)
                .contentMargins(.bottom, 40, for: .scrollContent) // the last line can scroll clear of the wand; the rest scrolls past it
                .padding(8)
                // Grows with the text, up to 220pt: the same text, hidden, measures how tall it wraps.
                .background(alignment: .topLeading) {
                    Text(text + " ").font(.ui(size: TextSize.body)).lineSpacing(3).padding(.horizontal, 13).padding(.vertical, 8)
                        .frame(maxWidth: .infinity, alignment: .leading).hidden()
                        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { textHeight = $0 }
                }
                .frame(height: min(max(textHeight + 48, 80), 220))
                .background(t.card, in: RoundedRectangle(cornerRadius: Radius.md))
                .overlay(RoundedRectangle(cornerRadius: Radius.md).strokeBorder(t.line))
                .overlay(alignment: .bottomTrailing) {
                    Wand(busy: writing, off: false, help: "Write this from the title and what's here", label: "Write the description") { Task { await write() } }
                }
            if let error { Text(error).font(.ui(size: TextSize.caption)).foregroundStyle(t.dangerText) }
            HStack(spacing: 8) {
                Button("Save") {
                    let new = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    Task { if new != task.prompt { await save(["prompt": new]) }; draft = nil }
                }
                .buttonStyle(PrimaryButton(height: 30)).disabled(empty || writing)
                Button("Cancel") { draft = nil; error = nil }.buttonStyle(SecondaryButton(height: 30))
            }
        }
    }

    /// The wand: replaces the text with one the model writes from the title and what's there now. Nothing is saved until Save.
    private func write() async {
        struct Ask: Encodable { let title: String; let prompt: String; let action: String }
        struct Reply: Decodable { let prompt: String }
        writing = true
        defer { writing = false }
        do {
            let r: Reply = try await API.send("POST", "api/tasks/describe", body: Ask(title: task.title, prompt: draft ?? "", action: task.action))
            if draft != nil { draft = r.prompt }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

// MARK: - Schedule editor

/// When a task runs, in a small sheet: repeats or once, how often, which days, what time,
/// and a sentence saying what that comes to, so nobody has to read the controls back.
struct ScheduleEditor: View {
    /// Custom shows only for a schedule these can't express (a cron line set by a bot), so it can be kept or edited.
    enum Freq: String { case hourly = "Hourly", daily = "Daily", weekly = "Weekly", monthly = "Monthly", custom = "Custom" }

    @Environment(\.theme) private var t
    let task: GorkTask
    let done: (Bool) -> Void

    @State private var repeats: Bool
    @State private var freq: Freq = .daily
    @State private var time: Date
    /// Cron weekdays: 0 is Sunday.
    @State private var days: Set<Int> = [1]
    @State private var dayOfMonth = 1
    @State private var custom: String
    @State private var once: Date
    @State private var error: String?
    @State private var saving = false
    private let hadCustom: Bool

    init(task: GorkTask, done: @escaping (Bool) -> Void) {
        self.task = task
        self.done = done
        _repeats = State(initialValue: task.repeats)
        _custom = State(initialValue: task.cron ?? "0 9 * * *")
        _once = State(initialValue: task.run_at.map(date).flatMap { $0 > Date() ? $0 : nil } ?? Date().addingTimeInterval(3600))
        var t = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: Date())!
        var f = Freq.daily
        // Pre-fill from the current cron when it's one of the simple shapes.
        if let parts = task.cron?.split(separator: " ").map(String.init), parts.count == 5, let m = Int(parts[0]) {
            let (h, dom, mon, dow) = (parts[1], parts[2], parts[3], parts[4])
            t = Calendar.current.date(bySettingHour: Int(h) ?? 9, minute: m, second: 0, of: Date())!
            let list = dow == "1-5" ? [1, 2, 3, 4, 5] : dow.split(separator: ",").compactMap { Int($0) }
            if h == "*" && dom == "*" && mon == "*" && dow == "*" { f = .hourly }
            else if Int(h) == nil || mon != "*" { f = .custom }
            else if dom == "*" && dow == "*" { f = .daily }
            else if dom == "*", !list.isEmpty, dow == "1-5" || list.count == dow.split(separator: ",").count {
                f = .weekly; _days = State(initialValue: Set(list.map { $0 % 7 }))
            } else if let d = Int(dom), dow == "*" { f = .monthly; _dayOfMonth = State(initialValue: d) }
            else { f = .custom }
        } else if task.cron != nil {
            f = .custom
        }
        _freq = State(initialValue: f)
        hadCustom = f == .custom
        _time = State(initialValue: t)
    }

    private var cron: String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: time)
        let (h, m) = (c.hour ?? 9, c.minute ?? 0)
        switch freq {
        case .hourly: return "\(m) * * * *"
        case .daily: return "\(m) \(h) * * *"
        case .weekly: return "\(m) \(h) * * \(days == [1, 2, 3, 4, 5] ? "1-5" : days.sorted().map(String.init).joined(separator: ","))"
        case .monthly: return "\(m) \(h) \(dayOfMonth) * *"
        case .custom: return custom.trimmingCharacters(in: .whitespaces)
        }
    }

    /// The schedule in words, from the controls as they are now.
    private var summary: String {
        let at = time.formatted(date: .omitted, time: .shortened)
        guard repeats else { return "Once, \(once.formatted(date: .abbreviated, time: .shortened))." }
        switch freq {
        case .hourly:
            let m = Calendar.current.component(.minute, from: time)
            return m == 0 ? "Every hour, on the hour." : "Every hour at \(m) past."
        case .daily: return "Every day at \(at)."
        case .weekly:
            if days == [1, 2, 3, 4, 5] { return "Every weekday at \(at)." }
            if days == [0, 6] { return "Every weekend at \(at)." }
            if days.count == 7 { return "Every day at \(at)." }
            let names = days.sorted { ($0 + 6) % 7 < ($1 + 6) % 7 }.map { Calendar.current.weekdaySymbols[$0] }
            return "Every \(ListFormatter.localizedString(byJoining: names)) at \(at)."
        case .monthly:
            return "On day \(dayOfMonth) of every month at \(at)."
        case .custom: return "Runs on the cron line “\(cron)”."
        }
    }

    var body: some View {
        VStack(spacing: 0) {
            Text("Schedule for \(task.title)").font(.display(size: TextSize.heading)).lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20).padding(.vertical, 14)
                .overlay(alignment: .bottom) { Rectangle().fill(t.line).frame(height: 1) }

            VStack(alignment: .leading, spacing: 14) {
                Segmented(options: [("repeats", "Repeats"), ("once", "Once")],
                          selected: Binding(get: { repeats ? "repeats" : "once" }, set: { repeats = $0 == "repeats" }), fill: true)
                if repeats {
                    field("How often") {
                        let options: [Freq] = [.hourly, .daily, .weekly, .monthly] + (hadCustom ? [.custom] : [])
                        Segmented(options: options.map { ($0.rawValue, $0.rawValue) },
                                  selected: Binding(get: { freq.rawValue }, set: { freq = Freq(rawValue: $0)! }), fill: true)
                    }
                    if freq == .weekly {
                        field("On") {
                            HStack(spacing: 6) {
                                // Monday first, as a week is read.
                                ForEach([1, 2, 3, 4, 5, 6, 0], id: \.self) { i in
                                    let on = days.contains(i)
                                    Button { if on { if days.count > 1 { days.remove(i) } } else { days.insert(i) } } label: {
                                        Text(Calendar.current.veryShortWeekdaySymbols[i]).font(.ui(size: TextSize.meta, weight: .medium))
                                            .frame(width: 32, height: 32)
                                            .background(on ? t.accent.opacity(t.isDark ? 0.22 : 0.1) : t.card, in: Circle())
                                            .overlay(Circle().strokeBorder(on ? t.accent : t.line))
                                            .foregroundStyle(on ? t.link : t.ink)
                                            .contentShape(Circle())
                                    }
                                    .buttonStyle(.plain).pointerCursor()
                                    .accessibilityLabel(Calendar.current.weekdaySymbols[i])
                                    .accessibilityAddTraits(on ? .isSelected : [])
                                }
                            }
                        }
                    }
                    if freq == .monthly {
                        field("Day of the month") { NumberStepper(value: $dayOfMonth, range: 1...28) }
                    }
                    if freq == .custom {
                        field("Cron line") {
                            TextField("", text: $custom, prompt: Text("minute hour day month weekday"))
                                .textFieldStyle(.roundedBorder).font(.code(size: TextSize.label))
                        }
                    } else if freq == .hourly {
                        field("Minutes past the hour") {
                            NumberStepper(value: Binding(get: { Calendar.current.component(.minute, from: time) },
                                                         set: { time = Calendar.current.date(bySetting: .minute, value: $0, of: time) ?? time }), range: 0...59)
                        }
                    } else {
                        field("At") {
                            DatePicker("", selection: $time, displayedComponents: .hourAndMinute).labelsHidden().fixedSize()
                        }
                    }
                } else {
                    DatePicker("", selection: $once, in: Date()..., displayedComponents: [.date, .hourAndMinute])
                        .datePickerStyle(.graphical).labelsHidden()
                }
                Label { Text(summary).lineSpacing(2) } icon: { Image(systemName: "clock").font(.system(size: 12)).foregroundStyle(t.muted) }
                    .font(.ui(size: TextSize.label))
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 10).padding(.vertical, 8)
                    .background(t.soft, in: RoundedRectangle(cornerRadius: 6))
                if let error { Text(error).font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText).textSelection(.enabled) }
            }
            .padding(20)
            .frame(maxWidth: .infinity, alignment: .leading)

            HStack(spacing: 8) {
                Spacer()
                Button("Cancel") { done(false) }.buttonStyle(SecondaryButton(height: 28)).keyboardShortcut(.cancelAction)
                Button("Save") { Task { await save() } }.buttonStyle(PrimaryButton(height: 28)).keyboardShortcut(.defaultAction).disabled(saving)
            }
            .padding(.horizontal, 20).padding(.vertical, 12)
            .overlay(alignment: .top) { Rectangle().fill(t.line).frame(height: 1) }
        }
        .frame(width: 420)
        .background(t.card)
        .foregroundStyle(t.ink)
    }

    private func field<C: View>(_ title: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.ui(size: TextSize.meta, weight: .medium))
            content()
        }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        var body: [String: String] = [:]
        if repeats {
            body["cron"] = cron
        } else {
            let f = DateFormatter()
            f.dateFormat = "yyyy-MM-dd'T'HH:mm" // local time; gorkd reads it as its local time
            body["at"] = f.string(from: once)
        }
        do {
            let _: GorkTask = try await API.send("PUT", "api/tasks/\(task.id)", body: body)
            done(true)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
