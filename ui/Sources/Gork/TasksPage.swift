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

private func statusColor(_ status: String) -> Color {
    switch status {
    case "ok": Theme.ok
    case "error": Theme.danger
    default: Color(hex: "#8A8A93")
    }
}

// MARK: - Model

@MainActor
final class TasksModel: ObservableObject {
    enum Tab: String, CaseIterable { case all = "All", recurring = "Recurring", once = "One-time", done = "Done" }

    @Published var tasks: [GorkTask] = []
    @Published var tab: Tab = .all
    @Published var selected: Int?
    @Published var runs: [TaskRun] = []
    @Published var error: String?
    @Published var loaded = false

    /// Hides paused and finished tasks. On until you turn it off; remembered on this Mac.
    @AppStorage("tasksActiveOnly") var activeOnly = true
    @Published var page = 0
    static let pageSize = 15

    /// The open tab's tasks. Done has no active ones, so the filter leaves it alone.
    var items: [GorkTask] {
        let list = items(tab)
        return activeOnly && tab != .done ? list.filter { $0.isOn && !$0.finished || $0.running } : list
    }
    var pages: Int { max(1, (items.count + Self.pageSize - 1) / Self.pageSize) }
    /// The page on show: the last one there is, if tasks went away.
    var shownPage: Int { min(page, pages - 1) }
    var pageItems: [GorkTask] { Array(items.dropFirst(shownPage * Self.pageSize).prefix(Self.pageSize)) }

    func turn(to p: Int) { page = p; selected = pageItems.first?.id }

    /// After the tab or the filter changes: the page with the chosen task, or the first one.
    func relist() {
        if let i = items.firstIndex(where: { $0.id == selected }) { page = i / Self.pageSize } else { turn(to: 0) }
    }

    private func items(_ tab: Tab) -> [GorkTask] {
        switch tab {
        case .all: tasks
        case .recurring: tasks.filter(\.repeats)
        case .once: tasks.filter { !$0.repeats && !$0.finished }
        case .done: tasks.filter(\.finished)
        }
    }

    var current: GorkTask? { tasks.first { $0.id == selected } }

    func load() async {
        do {
            let list: [GorkTask] = try await API.get("api/tasks")
            guard !Task.isCancelled else { return }
            tasks = list
            error = nil
            loaded = true
            if !items.contains(where: { $0.id == selected }) { selected = pageItems.first?.id }
            await loadRuns()
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription } // a newer load replaced this one
        }
    }

    /// Selects a task and turns to its page, showing all tasks when the open list leaves it out.
    func focus(_ id: Int) {
        guard tasks.contains(where: { $0.id == id }) else { return }
        if !items.contains(where: { $0.id == id }) { tab = .all }
        if !items.contains(where: { $0.id == id }) { activeOnly = false }
        selected = id
        relist()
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

/// Tasks as a table, since they share the same fields and columns compare fastest, with the chosen task's
/// detail in a card beside it so the list stays in view.
struct TasksPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @StateObject private var m = TasksModel()
    @State private var editing: GorkTask?
    @State private var confirmDelete: GorkTask?
    @State private var width: CGFloat = 1100

    var body: some View {
        let wide = width >= 900 // the 340pt detail card fits beside the table
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                header
                if let error = m.error {
                    Label(error, systemImage: "exclamationmark.triangle").font(.ui(size: TextSize.label)).foregroundStyle(t.attentionText).textSelection(.enabled)
                }
                if !m.loaded && m.error == nil {
                    Spinner(size: 22).frame(maxWidth: .infinity).padding(.top, 70)
                } else if m.loaded && m.items.isEmpty {
                    empty
                } else {
                    let layout = wide ? AnyLayout(HStackLayout(alignment: .top, spacing: 16)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
                    layout {
                        VStack(spacing: 8) {
                            table(compact: width - (wide ? 420 : 64) < 660) // what the padding and the detail card leave it: the title needs room
                            if m.pages > 1 { pager }
                        }
                        if let task = m.current { detail(task).frame(width: wide ? 340 : nil).frame(maxWidth: wide ? 340 : .infinity) }
                    }
                }
            }
            .padding(.horizontal, 32).padding(.bottom, 32)
            .frame(maxWidth: 1100)
            .frame(maxWidth: .infinity)
            .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
        }
        .task(id: root.taskTick) { await m.load(); focusPending() }
        .onChange(of: root.pendingTask) { focusPending() }
        .onChange(of: m.selected) { Task { await m.loadRuns() } }
        .onChange(of: m.tab) { m.relist() }
        .onChange(of: m.activeOnly) { m.relist() }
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

    private var header: some View {
        HStack(spacing: 12) {
            Text("Tasks").font(.ui(size: TextSize.title, weight: .semibold))
            Spacer()
            HStack(spacing: 6) {
                Text("Active only").font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted).fixedSize().accessibilityHidden(true)
                Toggle("", isOn: $m.activeOnly).toggleStyle(SwitchStyle()).accessibilityLabel("Active only")
            }
            .disabled(m.tab == .done) // finished tasks are never active
            .help("Hide paused and finished tasks")
            Segmented(options: TasksModel.Tab.allCases.map { ($0.rawValue, $0.rawValue) },
                      selected: Binding(get: { m.tab.rawValue }, set: { m.tab = TasksModel.Tab(rawValue: $0) ?? .all }))
            Button { newTask() } label: { Label("New task", systemImage: "plus") }
                .buttonStyle(SecondaryButton(height: 28))
                .help("Tasks are made by asking: this opens Gork's chat to describe one")
        }
        .frame(height: 28) // the same header row on every page, so titles don't shift between tabs
        .padding(.top, 20)
    }

    /// Tasks come from asking in chat ("every Monday…"), so New task opens Gork's chat with the start of one.
    private func newTask() {
        guard let gork = root.master else { return }
        let chat = root.chat(for: gork)
        if chat.input.isEmpty { chat.input = "Every " }
        root.route = .home
    }

    /// Under the table when it has more than one page: which rows these are, and the way to the others.
    private var pager: some View {
        let first = m.shownPage * TasksModel.pageSize
        return HStack(spacing: 4) {
            Text("\(first + 1)–\(first + m.pageItems.count) of \(m.items.count)").monospacedDigit()
                .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
            Spacer()
            Button { m.turn(to: m.shownPage - 1) } label: { Image(systemName: "chevron.left") }
                .buttonStyle(IconButton(size: 26)).disabled(m.shownPage == 0).help("Previous page").accessibilityLabel("Previous page")
            Button { m.turn(to: m.shownPage + 1) } label: { Image(systemName: "chevron.right") }
                .buttonStyle(IconButton(size: 26)).disabled(m.shownPage == m.pages - 1).help("Next page").accessibilityLabel("Next page")
        }
        .padding(.horizontal, 12)
    }

    @ViewBuilder private var empty: some View {
        if m.activeOnly && m.tab != .done && !m.tasks.isEmpty {
            VStack(spacing: 8) {
                Text("No active tasks here").font(.ui(size: TextSize.subhead, weight: .semibold))
                Text("Paused and finished tasks are hidden.").font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                Button("Show all") { m.activeOnly = false }.buttonStyle(SecondaryButton(height: 28)).padding(.top, 4)
            }
            .frame(maxWidth: .infinity).padding(.top, 70)
        } else {
            noTasks
        }
    }

    private var noTasks: some View {
        VStack(spacing: 8) {
            Text(m.tab == .done ? "Nothing finished yet" : "No tasks yet").font(.ui(size: TextSize.subhead, weight: .semibold))
            Text(m.tab == .done ? "One-time tasks show up here once they've run."
                 : "Ask Gork something like “every morning at 8, sum up my inbox” or “remind me to call Mom at 6”.")
                .font(.ui(size: TextSize.label)).foregroundStyle(t.muted).multilineTextAlignment(.center)
            if m.tab != .done {
                Button("New task") { newTask() }.buttonStyle(SecondaryButton(height: 28)).padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity).padding(.top, 70)
    }

    private func focusPending() {
        guard m.loaded, let id = root.pendingTask else { return }
        root.pendingTask = nil
        m.focus(id)
    }

    // MARK: Table

    /// Column widths. The task's title takes what's left. Compact drops Schedule and Next, for narrow windows.
    private enum Col { static let bot: CGFloat = 124, schedule: CGFloat = 150, next: CGFloat = 124, last: CGFloat = 84, on: CGFloat = 54 }

    private func table(compact: Bool) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 0) {
                cell("Task", nil); cell("Bot", Col.bot)
                if !compact { cell("Schedule", Col.schedule); cell("Next", Col.next) }
                cell("Last run", Col.last); cell("On", Col.on)
            }
            .font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
            .frame(height: 32)
            .overlay(alignment: .bottom) { Rectangle().fill(t.line).frame(height: 1) }
            ForEach(m.pageItems) { task in row(task, compact: compact) }
        }
        .background(t.card, in: RoundedRectangle(cornerRadius: 10))
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
    }

    private func cell(_ text: String, _ w: CGFloat?) -> some View {
        Text(text).lineLimit(1).padding(.horizontal, 12)
            .frame(width: w, alignment: .leading).frame(maxWidth: w == nil ? .infinity : nil, alignment: .leading)
    }

    private func row(_ task: GorkTask, compact: Bool) -> some View {
        let on = task.id == m.selected
        let bot = root.bot(task.bot_id)
        return HStack(spacing: 0) {
            // The title is the row's button, for the keyboard and VoiceOver; a click anywhere on the row does the same.
            Text(task.title).lineLimit(1).padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
                .tappable { m.selected = task.id }.help(task.title).accessibilityAddTraits(on ? .isSelected : [])
            HStack(spacing: 6) {
                if let bot { AvatarView(bot: bot, size: 22, working: task.running, idle: false) }
                Text(bot?.name ?? task.bot_id).lineLimit(1)
            }
            .padding(.horizontal, 12).frame(width: Col.bot, alignment: .leading)
            if !compact {
                Text(task.when).foregroundStyle(t.muted).lineLimit(1).padding(.horizontal, 12).frame(width: Col.schedule, alignment: .leading)
                    .help(task.when)
                Text(next(task)).lineLimit(1).padding(.horizontal, 12).frame(width: Col.next, alignment: .leading)
            }
            lastRun(task).padding(.horizontal, 12).frame(width: Col.last, alignment: .leading)
            ZStack(alignment: .leading) { // keeps the column when a finished task has no switch
                Color.clear
                if !task.finished {
                    Toggle("", isOn: Binding(get: { task.isOn }, set: { on in Task { await m.setEnabled(task, on) } }))
                        .toggleStyle(SwitchStyle())
                        .help(task.isOn ? "Pause" : "Resume").accessibilityLabel("\(task.title) on")
                }
            }
            .padding(.horizontal, 12).frame(width: Col.on)
        }
        .font(.ui(size: TextSize.label))
        .frame(height: 44)
        .background(on ? t.selected : .clear)
        .overlay(alignment: .bottom) { Rectangle().fill(t.isDark ? t.line : t.soft).frame(height: 1) }
        .contentShape(Rectangle())
        .pointerCursor()
        .onTapGesture { m.selected = task.id }
        .accessibilityElement(children: .contain)
    }

    /// When it runs next: "Tomorrow 8:00 AM", "Running", "Paused", or nothing for a finished one.
    private func next(_ task: GorkTask) -> String {
        if task.running { return "Running" }
        if !task.isOn { return "Paused" }
        return task.next_run_at.map { friendlyTime(date($0)) } ?? "—"
    }

    /// The last run in words and colour, so a failure reads without a legend.
    @ViewBuilder private func lastRun(_ task: GorkTask) -> some View {
        if let last = task.last, last.status != "running" {
            let ok = last.status == "ok"
            HStack(spacing: 6) {
                Circle().fill(ok ? Theme.ok : Theme.danger).frame(width: 7, height: 7)
                Text(ok ? "OK" : "Failed").foregroundStyle(ok ? t.okText : t.dangerText)
            }
        } else {
            Text("Not yet").foregroundStyle(t.muted)
        }
    }

    // MARK: Detail

    private func detail(_ task: GorkTask) -> some View {
        let bot = root.bot(task.bot_id)
        return VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                if let bot { AvatarView(bot: bot, size: 32, working: task.running, idle: false) }
                VStack(alignment: .leading, spacing: 0) {
                    Text(task.title).font(.ui(size: TextSize.subhead, weight: .semibold)).lineLimit(2).textSelection(.enabled)
                    Text(bot?.name ?? task.bot_id).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                }
                Spacer(minLength: 0)
                Button { confirmDelete = task } label: { Image(systemName: "trash") }
                    .buttonStyle(IconButton(size: 28)).help("Delete task").accessibilityLabel("Delete task")
            }
            HStack(spacing: 8) {
                Text(task.when).font(.ui(size: TextSize.label)).lineLimit(1)
                Spacer(minLength: 0)
                if !task.finished {
                    Button("Edit") { editing = task }.buttonStyle(.plain).pointerCursor()
                        .font(.ui(size: TextSize.label, weight: .medium))
                        .padding(.horizontal, 10).frame(height: 24)
                        .accessibilityLabel("Edit schedule")
                }
            }
            .padding(.leading, 10).padding(.trailing, 4).frame(height: 32)
            .background(t.soft, in: RoundedRectangle(cornerRadius: 6))
            TaskPrompt(task: task) { body in await m.update(task, body) }.id(task.id)
            HStack(spacing: 8) {
                Button {
                    Task {
                        // A run opens its chat, where the bot is shown at work; a reminder just goes out.
                        if let run = await m.runNow(task), task.action == "run", let c = run.conversation_id { root.open(bot: task.bot_id, conversation: c, message: run.message_id) }
                    }
                } label: { Text(task.action == "remind" ? "Send now" : "Run now") }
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
                Circle().fill(statusColor(run.status)).frame(width: 7, height: 7)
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
        .help(run.status == "running" ? "" : MarkdownBlock.plain(run.summary) + (duration(run).map { "\n\nTook \($0)." } ?? ""))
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
                    .help("Edit").accessibilityLabel("Edit what the task does")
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
            Text("Schedule for \(task.title)").font(.ui(size: TextSize.subhead, weight: .semibold)).lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20).padding(.vertical, 14)
                .overlay(alignment: .bottom) { Rectangle().fill(t.line).frame(height: 1) }

            VStack(alignment: .leading, spacing: 14) {
                Segmented(options: [("repeats", "Repeats"), ("once", "Once")],
                          selected: Binding(get: { repeats ? "repeats" : "once" }, set: { repeats = $0 == "repeats" })).fixedSize()
                if repeats {
                    field("How often") {
                        let options: [Freq] = [.hourly, .daily, .weekly, .monthly] + (hadCustom ? [.custom] : [])
                        Segmented(options: options.map { ($0.rawValue, $0.rawValue) },
                                  selected: Binding(get: { freq.rawValue }, set: { freq = Freq(rawValue: $0)! })).fixedSize()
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
                Text(summary).font(.ui(size: TextSize.label)).lineSpacing(2)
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
