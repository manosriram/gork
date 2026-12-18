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
    case "error": Theme.attention
    default: Color(hex: "#8A8A93")
    }
}

// MARK: - Model

@MainActor
final class TasksModel: ObservableObject {
    enum Tab: String, CaseIterable { case recurring = "Recurring", once = "One-time", done = "Done" }

    @Published var tasks: [GorkTask] = []
    @Published var tab: Tab = .recurring
    @Published var selected: Int?
    @Published var runs: [TaskRun] = []
    @Published var error: String?
    @Published var loaded = false

    func items(_ tab: Tab) -> [GorkTask] {
        switch tab {
        case .recurring: tasks.filter(\.repeats)
        case .once: tasks.filter { !$0.repeats && !$0.finished }
        case .done: tasks.filter(\.finished)
        }
    }

    var current: GorkTask? { tasks.first { $0.id == selected } }

    func load() async {
        do {
            tasks = try await API.get("api/tasks")
            error = nil
            if !loaded {
                loaded = true
                // Open on the first tab that has something.
                if items(tab).isEmpty, let t = Tab.allCases.first(where: { !items($0).isEmpty }) { tab = t }
            }
            if current == nil || !items(tab).contains(where: { $0.id == selected }) { selected = items(tab).first?.id }
            await loadRuns()
        } catch {
            self.error = error.localizedDescription
        }
    }

    /// Selects a task, switching to the tab it lives on.
    func focus(_ id: Int) {
        guard let task = tasks.first(where: { $0.id == id }) else { return }
        tab = task.repeats ? .recurring : task.finished ? .done : .once
        selected = id
    }

    func loadRuns() async {
        guard let id = selected else { runs = []; return }
        runs = (try? await API.get("api/tasks/\(id)/runs")) ?? []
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

    /// Saves a task's rules or next-run note.
    func update(_ task: GorkTask, _ body: [String: String]) async {
        await act { let _: GorkTask = try await API.send("PUT", "api/tasks/\(task.id)", body: body) }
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

struct TasksPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @StateObject private var m = TasksModel()
    @State private var editing: GorkTask?
    @State private var confirmDelete: GorkTask?

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Tasks").font(.ui(size: TextSize.display, weight: .bold)).tracking(-0.6)
                Text("Things your bots do on repeat. Just say “every Monday…” in chat to add one.")
                    .font(.ui(size: TextSize.lead)).foregroundStyle(t.muted)
            }
            .textSelection(.enabled)
            tabs
            if let error = m.error {
                Label(error, systemImage: "exclamationmark.triangle").font(.ui(size: TextSize.label)).foregroundStyle(Theme.attention).textSelection(.enabled)
            }
            if m.loaded && m.items(m.tab).isEmpty {
                empty
            } else {
                HStack(alignment: .top, spacing: 18) {
                    ScrollView {
                        VStack(spacing: 8) {
                            ForEach(m.items(m.tab)) { row($0) }
                        }
                        .padding(2)
                    }
                    .scrollIndicators(.never)
                    if let task = m.current { detail(task).frame(width: 400) }
                }
            }
        }
        .padding(.horizontal, 44).padding(.top, 52).padding(.bottom, 28)
        .frame(maxWidth: 1100, maxHeight: .infinity, alignment: .topLeading)
        .task(id: root.taskTick) { await m.load(); focusPending() }
        .onChange(of: root.pendingTask) { focusPending() }
        .onChange(of: m.selected) { Task { await m.loadRuns() } }
        .onChange(of: m.tab) {
            if !m.items(m.tab).contains(where: { $0.id == m.selected }) { m.selected = m.items(m.tab).first?.id }
        }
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

    private var tabs: some View {
        HStack(spacing: 4) {
            ForEach(TasksModel.Tab.allCases, id: \.self) { tab in
                let count = m.items(tab).count
                Button { m.tab = tab } label: {
                    Text(tab == .done ? tab.rawValue : "\(tab.rawValue) · \(count)")
                        .font(.ui(size: TextSize.label, weight: m.tab == tab ? .semibold : .medium))
                        .foregroundStyle(m.tab == tab ? t.ink : t.muted)
                        .padding(.horizontal, 14).frame(height: 32)
                        .background(m.tab == tab ? t.card : .clear, in: RoundedRectangle(cornerRadius: Radius.md))
                        .shadow(color: .black.opacity(m.tab == tab && !t.isDark ? 0.06 : 0), radius: 2, y: 1)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain).pointerCursor()
            }
        }
        .padding(4)
        .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg))
    }

    private var empty: some View {
        VStack(spacing: 12) {
            Image(systemName: m.tab == .done ? "checkmark.circle" : "calendar.badge.clock").font(.ui(size: TextSize.hero)).foregroundStyle(t.muted)
            Text(m.tab == .done ? "Nothing finished yet" : "Nothing here yet").font(.ui(size: TextSize.heading, weight: .semibold))
            Text(m.tab == .recurring
                 ? "Ask Gork something like “every morning at 8, sum up my inbox”."
                 : m.tab == .once ? "Ask Gork something like “remind me to call Mom at 6”." : "One-time tasks show up here once they've run.")
                .font(.ui(size: TextSize.body)).foregroundStyle(t.muted)
            if m.tab != .done {
                Button("Open chat") { root.route = .home }.buttonStyle(SecondaryButton(height: 34)).padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity).padding(.top, 70)
    }

    private func focusPending() {
        guard m.loaded, let id = root.pendingTask else { return }
        root.pendingTask = nil
        m.focus(id)
    }

    private func row(_ task: GorkTask) -> some View {
        let on = task.id == m.selected
        let bot = root.bot(task.bot_id)
        return HStack(spacing: 14) {
            if let bot { AvatarView(bot: bot, size: 40, working: task.running, idle: false) }
            VStack(alignment: .leading, spacing: 3) {
                Text(task.title).font(.ui(size: TextSize.body, weight: .semibold)).lineLimit(1)
                Text("\(bot?.name ?? task.bot_id) · \(task.when)").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 4) {
                if task.running {
                    Text("Running…").font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(Theme.ok)
                } else if let next = task.next_run_at, task.isOn {
                    Text("Next: \(friendlyTime(date(next)))").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                } else if !task.isOn {
                    Text("Paused").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                }
                if let last = task.last, last.status != "running" {
                    HStack(spacing: 5) {
                        Circle().fill(last.status == "ok" ? Theme.ok : Theme.danger).frame(width: 7, height: 7)
                        Text(last.status == "ok" ? "Last run OK" : "Last run failed").font(.ui(size: TextSize.caption, weight: .medium)).foregroundStyle(t.muted)
                    }
                }
            }
            if !task.finished {
                Toggle("", isOn: Binding(get: { task.isOn }, set: { on in Task { await m.setEnabled(task, on) } }))
                    .toggleStyle(SwitchStyle()).labelsHidden()
                    .help(task.isOn ? "Pause" : "Resume")
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
        .background(t.card, in: RoundedRectangle(cornerRadius: Radius.xl))
        .overlay(RoundedRectangle(cornerRadius: Radius.xl).strokeBorder(on ? t.ink : t.line, lineWidth: on ? 1.5 : 1))
        .contentShape(RoundedRectangle(cornerRadius: Radius.xl))
        .pointerCursor()
        .onTapGesture { m.selected = task.id }
        .opacity(task.isOn || task.finished ? 1 : 0.65)
    }

    private func detail(_ task: GorkTask) -> some View {
        let bot = root.bot(task.bot_id)
        return VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 12) {
                if let bot { AvatarView(bot: bot, size: 52, working: task.running, idle: false) }
                VStack(alignment: .leading, spacing: 2) {
                    Text(task.title).font(.ui(size: TextSize.heading, weight: .bold)).textSelection(.enabled)
                    Text("\(bot?.name ?? task.bot_id) · \(task.when)").font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                }
            }
            // A long prompt scrolls inside its box instead of pushing the buttons and run history away.
            // What a run is given: the prompt, then the rules and next-run note gorkd adds to it.
            let rules = (task.rules ?? "").split(separator: "\n").map { "• \($0)" }.joined(separator: "\n")
            let prompt = VStack(alignment: .leading, spacing: 10) {
                Text(task.action == "remind" ? "Reminder: “\(task.prompt)”" : "“\(task.prompt)”")
                if task.action == "run", !rules.isEmpty { Text("Rules for every run:\n\(rules)").foregroundStyle(t.muted) }
                if task.action == "run", let note = task.next_note, !note.isEmpty { Text("Next run only: \(note)").foregroundStyle(t.muted) }
            }
                .font(.ui(size: TextSize.body)).lineSpacing(3)
                .textSelection(.enabled)
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
            ViewThatFits(in: .vertical) {
                prompt
                ScrollView { prompt }.scrollIndicators(.automatic)
            }
            .frame(maxHeight: 220)
            .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg))
            HStack(spacing: 8) {
                Button {
                    Task {
                        // A run opens its chat, where the bot is shown at work; a reminder just goes out.
                        if let run = await m.runNow(task), task.action == "run", let c = run.conversation_id { root.open(bot: task.bot_id, conversation: c, message: run.message_id) }
                    }
                } label: { Label(task.action == "remind" ? "Send now" : "Run now", systemImage: "play.fill") }
                    .buttonStyle(PrimaryButton(height: 34))
                    .disabled(task.running)
                if !task.finished {
                    Button { editing = task } label: { Label("Edit schedule", systemImage: "calendar") }
                        .buttonStyle(SecondaryButton(height: 34))
                }
                Spacer()
                Button { confirmDelete = task } label: { Image(systemName: "trash") }
                    .buttonStyle(SecondaryButton(height: 34, danger: true))
                    .help("Delete task")
            }
            if task.action == "run" {
                Rectangle().fill(t.line).frame(height: 1)
                TaskRules(task: task) { body in await m.update(task, body) }.id(task.id)
            }
            Rectangle().fill(t.line).frame(height: 1)
            SectionLabel("Run history")
            if m.runs.isEmpty {
                Text(task.next_run_at.map { "Hasn't run yet. First run: \(friendlyTime(date($0)))." } ?? "Hasn't run yet.")
                    .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    ForEach(m.runs) { run in runRow(run, task: task) }
                }
            }
            .scrollIndicators(.never)
        }
        .padding(20)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(t.card, in: RoundedRectangle(cornerRadius: Radius.card))
        .overlay(RoundedRectangle(cornerRadius: Radius.card).strokeBorder(t.line))
    }

    private func runRow(_ run: TaskRun, task: GorkTask) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Circle().fill(statusColor(run.status)).frame(width: 9, height: 9).padding(.top, 4)
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text([friendlyTime(date(run.started_at)), duration(run)].compactMap { $0 }.joined(separator: " · "))
                        .font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
                    Spacer()
                    if let convo = run.conversation_id {
                        Button(run.status == "running" ? "Watch" : "Open") { root.open(bot: task.bot_id, conversation: convo, message: run.message_id ?? (run.task_id > 0 && task.action == "run" ? 0 : nil)) }
                            .buttonStyle(.plain).pointerCursor().font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.accent)
                    }
                }
                Text(run.status == "running" ? "Running…" : MarkdownBlock.plain(run.summary))
                    .font(.ui(size: TextSize.label)).lineLimit(4).textSelection(.enabled)
            }
        }
    }
}

// MARK: - Rules

/// What the user said a task may or may not do: part of every run's instructions. Plus a note for its next run only.
private struct TaskRules: View {
    @Environment(\.theme) private var t
    let task: GorkTask
    let save: ([String: String]) async -> Void
    @State private var newRule = ""
    @State private var note = ""

    private var rules: [String] { (task.rules ?? "").split(separator: "\n").map(String.init) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                SectionLabel("Rules for every run")
                Spacer()
                Text("It follows these over its own caution").font(.ui(size: TextSize.caption)).foregroundStyle(t.muted)
            }
            ForEach(Array(rules.enumerated()), id: \.offset) { i, rule in
                HStack(alignment: .top, spacing: 8) {
                    Text(rule).font(.ui(size: TextSize.label)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                    Button {
                        var left = rules
                        left.remove(at: i)
                        Task { await save(["rules": left.joined(separator: "\n")]) }
                    } label: { Image(systemName: "xmark") }
                        .buttonStyle(IconButton(size: 22)).help("Remove this rule").accessibilityLabel("Remove rule: \(rule)")
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.md))
            }
            HStack(spacing: 8) {
                FieldBox {
                    TextField("", text: $newRule, prompt: Text("Add a rule, e.g. Restarting pods is fine").foregroundStyle(t.muted))
                        .onSubmit(addRule)
                        .accessibilityLabel("Add a rule")
                }
                Button("Add", action: addRule).buttonStyle(SecondaryButton(height: 34))
                    .disabled(newRule.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            HStack(spacing: 8) {
                FieldBox {
                    TextField("", text: $note, prompt: Text("Note for the next run only").foregroundStyle(t.muted))
                        .onSubmit(saveNote)
                        .accessibilityLabel("Note for the next run only")
                }
                Button("Save", action: saveNote).buttonStyle(SecondaryButton(height: 34))
                    .disabled(!noteChanged)
            }
            if task.next_note != nil {
                Text("Saved for the next run.").font(.ui(size: TextSize.caption)).foregroundStyle(t.muted)
            }
        }
        .onAppear { note = task.next_note ?? "" }
        .onDisappear { addRule(); saveNote() } // leaving the page keeps what was typed
        .onChange(of: task.next_note) { _, n in note = n ?? "" } // used up by a run: the field empties
    }

    private var noteChanged: Bool { note.trimmingCharacters(in: .whitespacesAndNewlines) != (task.next_note ?? "") }

    private func saveNote() {
        guard noteChanged else { return }
        Task { await save(["next_note": note]) }
    }

    private func addRule() {
        let r = newRule.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !r.isEmpty else { return }
        newRule = ""
        Task { await save(["rules": (rules + [r]).joined(separator: "\n")]) }
    }
}

// MARK: - Schedule editor

struct ScheduleEditor: View {
    enum Freq: String, CaseIterable { case daily = "Every day", weekdays = "Weekdays", weekly = "Weekly", monthly = "Monthly", custom = "Custom" }

    @Environment(\.theme) private var t
    let task: GorkTask
    let done: (Bool) -> Void

    @State private var repeats: Bool
    @State private var freq: Freq = .daily
    @State private var time: Date
    @State private var days: Set<Int> = [1]
    @State private var dayOfMonth = 1
    @State private var custom: String
    @State private var once: Date
    @State private var error: String?
    @State private var saving = false

    init(task: GorkTask, done: @escaping (Bool) -> Void) {
        self.task = task
        self.done = done
        _repeats = State(initialValue: task.repeats)
        _custom = State(initialValue: task.cron ?? "0 9 * * *")
        _once = State(initialValue: task.run_at.map(date).flatMap { $0 > Date() ? $0 : nil } ?? Date().addingTimeInterval(3600))
        var t = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: Date())!
        // Pre-fill from the current cron when it's one of the simple shapes.
        if let parts = task.cron?.split(separator: " ").map(String.init), parts.count == 5,
           let m = Int(parts[0]), let h = Int(parts[1]) {
            t = Calendar.current.date(bySettingHour: h, minute: m, second: 0, of: Date())!
            let (dom, mon, dow) = (parts[2], parts[3], parts[4])
            if dom == "*" && mon == "*" && dow == "*" { _freq = State(initialValue: .daily) }
            else if dom == "*" && mon == "*" && dow == "1-5" { _freq = State(initialValue: .weekdays) }
            else if dom == "*" && mon == "*", case let list = dow.split(separator: ",").compactMap({ Int($0) }), !list.isEmpty, list.count == dow.split(separator: ",").count {
                _freq = State(initialValue: .weekly); _days = State(initialValue: Set(list.map { $0 % 7 }))
            } else if let d = Int(dom), mon == "*", dow == "*" { _freq = State(initialValue: .monthly); _dayOfMonth = State(initialValue: d) }
            else { _freq = State(initialValue: .custom) }
        } else if task.cron != nil {
            _freq = State(initialValue: .custom)
        }
        _time = State(initialValue: t)
    }

    private var cron: String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: time)
        let (h, m) = (c.hour ?? 9, c.minute ?? 0)
        switch freq {
        case .daily: return "\(m) \(h) * * *"
        case .weekdays: return "\(m) \(h) * * 1-5"
        case .weekly: return "\(m) \(h) * * \(days.sorted().map(String.init).joined(separator: ","))"
        case .monthly: return "\(m) \(h) \(dayOfMonth) * *"
        case .custom: return custom.trimmingCharacters(in: .whitespaces)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("Edit schedule").font(.ui(size: TextSize.title, weight: .bold))
            Text(task.title).font(.ui(size: TextSize.label)).foregroundStyle(t.muted)

            HStack(spacing: 4) {
                ForEach([(true, "Repeats"), (false, "One time")], id: \.0) { value, label in
                    Button(label) { repeats = value }.buttonStyle(ChipButton(on: repeats == value))
                }
            }

            if repeats {
                Dropdown(options: Freq.allCases.map { ($0.rawValue, $0.rawValue) }, selected: freq.rawValue) { freq = Freq(rawValue: $0)! }
                if freq == .weekly {
                    HStack(spacing: 6) {
                        ForEach(Array(["S", "M", "T", "W", "T", "F", "S"].enumerated()), id: \.offset) { i, d in
                            Text(d).font(.ui(size: TextSize.label, weight: .semibold))
                                .frame(width: 34, height: 34)
                                .background(days.contains(i) ? t.accent : t.card, in: Circle())
                                .overlay(Circle().strokeBorder(days.contains(i) ? .clear : t.line))
                                .foregroundStyle(days.contains(i) ? t.onAccent : t.ink)
                                .contentShape(Circle())
                                .pointerCursor()
                                .onTapGesture { if days.contains(i) { if days.count > 1 { days.remove(i) } } else { days.insert(i) } }
                                .accessibilityLabel(Calendar.current.weekdaySymbols[i])
                        }
                    }
                }
                if freq == .monthly {
                    HStack {
                        Text("Day of the month").font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                        NumberStepper(value: $dayOfMonth, range: 1...28)
                    }
                }
                if freq == .custom {
                    FieldBox { TextField("", text: $custom, prompt: Text("minute hour day month weekday").foregroundStyle(t.muted)) }
                    Text("A cron line, e.g. “0 9 * * 1” = Mondays at 9:00.").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                } else {
                    HStack {
                        Text("At").font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                        DatePicker("", selection: $time, displayedComponents: .hourAndMinute).labelsHidden()
                    }
                }
            } else {
                DatePicker("", selection: $once, in: Date()..., displayedComponents: [.date, .hourAndMinute])
                    .datePickerStyle(.graphical).labelsHidden()
            }

            if let error { Text(error).font(.ui(size: TextSize.meta)).foregroundStyle(Theme.danger).textSelection(.enabled) }

            HStack(spacing: 10) {
                Spacer()
                Button("Cancel") { done(false) }.buttonStyle(SecondaryButton(height: 38)).keyboardShortcut(.cancelAction)
                Button("Save") { Task { await save() } }.buttonStyle(PrimaryButton(height: 38)).keyboardShortcut(.defaultAction).disabled(saving)
            }
        }
        .padding(26)
        .frame(width: 440)
        .background(t.bg)
        .foregroundStyle(t.ink)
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

// MARK: - Today panel (Home)

struct TodayPanel: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var today: Today?

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            VStack(alignment: .leading, spacing: 2) {
                Text(Date().formatted(.dateTime.weekday(.wide))).font(.ui(size: TextSize.label, weight: .semibold)).foregroundStyle(t.muted)
                Text(Date().formatted(.dateTime.day().month(.wide))).font(.ui(size: TextSize.title, weight: .bold)).tracking(-0.4)
            }

            if !root.approvals.isEmpty {
                section("Needs you") {
                    ForEach(root.approvals) { a in
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(alignment: .top, spacing: 10) {
                                if let b = root.bot(a.bot_id) { AvatarView(bot: b, size: 24) }
                                Text(a.reason.isEmpty ? "\(a.bot_name) wants to run a command" : a.reason)
                                    .font(.ui(size: TextSize.label, weight: .semibold)).lineLimit(3)
                            }
                            CommandText(command: a.command, email: a.kind != nil)
                            ApprovalButtons(id: a.id, kind: a.kind, options: a.options, allowOther: a.allow_other == true, taskId: a.task_id)
                        }
                        // A card with the attention outline, like the floating prompt: it has to stand out from the panel.
                        .padding(12)
                        .background(t.card, in: RoundedRectangle(cornerRadius: Radius.lg))
                        .overlay(RoundedRectangle(cornerRadius: Radius.lg).strokeBorder(Theme.attention.opacity(0.7), lineWidth: 1.5))
                        .contentShape(Rectangle())
                        .pointerCursor()
                        .onTapGesture { root.open(bot: a.bot_id, conversation: a.conversation_id) }
                    }
                }
            }

            section("Coming up") {
                if let up = today?.upcoming, !up.isEmpty {
                    ForEach(up) { task in
                        Button { root.open(task: task.id) } label: {
                            HStack(alignment: .top, spacing: 10) {
                                if let b = root.bot(task.bot_id) { AvatarView(bot: b, size: 24) }
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(task.title).font(.ui(size: TextSize.label, weight: .semibold)).lineLimit(2)
                                    Text(task.next_run_at.map { friendlyTime(date($0)) } ?? "")
                                        .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                                }
                                Spacer(minLength: 0)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).pointerCursor()
                    }
                } else {
                    hint("Nothing scheduled. Try “remind me to call Mom at 6”.")
                }
            }

            section("Done today") {
                if let done = today?.done, !done.isEmpty {
                    ForEach(done.prefix(8)) { run in
                        HStack(alignment: .top, spacing: 10) {
                            if let b = run.bot_id.flatMap(root.bot) { AvatarView(bot: b, size: 24) }
                            VStack(alignment: .leading, spacing: 2) {
                                Text(run.title ?? "Task").font(.ui(size: TextSize.label, weight: .semibold))
                                Text(run.status == "ok" ? MarkdownBlock.plain(run.summary) : "Failed: \(MarkdownBlock.plain(run.summary))")
                                    .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(3) // not selectable: selection would swallow the click
                            }
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                        .pointerCursor()
                        .onTapGesture {
                            // Its chat if it has one; older reminders don't, so at least open their bot.
                            guard let b = run.bot_id else { return }
                            // A run's chat may have gone on since: go to where the run starts (older runs: the chat's start).
                            if let c = run.conversation_id { root.open(bot: b, conversation: c, message: run.message_id ?? (run.action == "run" ? 0 : nil)) } else if let bot = root.bot(b) { root.route(to: bot) }
                        }
                    }
                } else {
                    hint("Finished tasks and reminders show up here.")
                }
            }
            Spacer()
        }
        .padding(.horizontal, 22).padding(.top, 52).padding(.bottom, 22)
        .frame(width: 290)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(t.panel)
        .overlay(alignment: .leading) { Rectangle().fill(t.line).frame(width: 1) }
        .task(id: root.taskTick) { today = try? await API.get("api/today") }
    }

    private func section<C: View>(_ title: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            SectionLabel(title)
            content()
        }
    }

    private func hint(_ s: String) -> some View {
        Text(s).font(.ui(size: TextSize.label)).foregroundStyle(t.muted).fixedSize(horizontal: false, vertical: true)
    }
}
