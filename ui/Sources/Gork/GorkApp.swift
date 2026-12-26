import AppKit
import SwiftUI

@main
struct GorkApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var root = RootModel()
    @AppStorage("appearance") private var appearance = "system" // system | light | dark

    var body: some Scene {
        WindowGroup("Gork") {
            Shell()
                .environmentObject(root)
                .environmentObject(root.helpers)
                // NSApp.appearance, not preferredColorScheme: going back to nil there doesn't restore System.
                .onAppear(perform: applyAppearance)
                .onAppear { delegate.root = root; QuickBar.shared.start(root) } // ⌥Space from any app
                .onChange(of: appearance) { applyAppearance() }
                .frame(minWidth: 960, minHeight: 600) // the 248pt sidebar, and the Tasks list beside its detail
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1280, height: 800)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New Chat") { root.newChat() }.keyboardShortcut("n")
                Button("New Incognito Chat") { root.newChat(incognito: true) }.keyboardShortcut("n", modifiers: [.command, .shift])
                Button("Quick Bar") { QuickBar.shared.toggle() }.keyboardShortcut("k")
            }
            CommandGroup(replacing: .appTermination) {
                Button("Close to Menu Bar") { delegate.close() }.keyboardShortcut("q")
            }
            CommandGroup(before: .toolbar) {
                Button("Switch Light or Dark") {
                    appearance = NSApp.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? "light" : "dark"
                }
                .keyboardShortcut("l", modifiers: [.command, .shift])
            }
        }
        // The Mac's own Settings window, on ⌘, and the sidebar's last row.
        Settings {
            SettingsWindow().environmentObject(root)
        }
        // The bot's browser, big: opened by clicking the browser view in a chat. Just the page, a hairline round it.
        Window("Browser", id: "browser") {
            BrowserWindow().environmentObject(BrowserViewer.shared)
        }
        // Not .plain: a borderless window can't become key, so it never gets keystrokes. A titled window with its
        // title bar and buttons hidden looks the same, takes typing, and resizes from its edges.
        .windowStyle(.hiddenTitleBar)
        .windowBackgroundDragBehavior(.enabled)
        .windowResizability(.contentMinSize)
        .defaultSize(width: 1280, height: 860)
        .defaultWindowPlacement { _, ctx in WindowPlacement(.center, size: CGSize(width: min(1280, ctx.defaultDisplay.visibleRect.width * 0.85), height: min(860, ctx.defaultDisplay.visibleRect.height * 0.85))) }
    }

    private func applyAppearance() {
        NSApp.appearance = appearance == "light" ? NSAppearance(named: .aqua) : appearance == "dark" ? NSAppearance(named: .darkAqua) : nil
    }
}

@MainActor
final class HelperStore: ObservableObject {
    @Published var live: [Int: RootModel.HelperLive] = [:]
}

// ponytail: ObservableObject instead of @Observable: written before Xcode was installed (the macro plugin ships only
// with Xcode). Works fine; migrate only if it starts to hurt.
@MainActor
final class RootModel: ObservableObject {
    enum Route: Hashable { case home, skills, skill(String), tasks, integrations, chat(String) } // skill: its page, by id; "+" for one being made

    @Published var bots: [Bot] = []
    @Published var route: Route = .home
    @Published var error: String?
    /// Conversation to show once the target bot's chat appears (e.g. after clicking a handoff card).
    @Published var pendingConversation: Int?
    /// What each bot is busy with (a chat reply, a handoff, a task run), so one finishing can't clear another.
    @Published private var busy: [String: Set<String>] = [:]
    /// Bots currently busy, so their avatars animate everywhere.
    var working: Set<String> { Set(busy.keys) }
    func setWorking(_ bot: String, _ source: String, _ on: Bool) {
        if on { busy[bot, default: []].insert(source) } else {
            busy[bot]?.remove(source)
            if busy[bot]?.isEmpty == true { busy[bot] = nil }
        }
    }
    /// Bumped whenever tasks change or run, so the Tasks page reloads.
    @Published var taskTick = 0
    /// Commands waiting for a yes or no, from any chat or scheduled task.
    @Published var approvals: [Approval] = []
    /// The bot is stopped on a yes or no from you: its avatar rests instead of working.
    func waiting(_ bot: String) -> Bool { approvals.contains { $0.bot_id == bot } }
    /// The chat on screen, so the sidebar can mark it among Recent chats.
    @Published var openChat: Int?
    /// Bumped when a chat is started or answered, so Recent chats reloads.
    @Published var chatsTick = 0
    /// A helper bot's handoff in progress, keyed by the helper's conversation: what it has written and done so far.
    /// Kept in its own object: it changes with every streamed word, and only the chat and hand-off cards show it,
    /// so the toolbar and other pages (which observe this model) don't redraw per word.
    let helpers = HelperStore()
    var helperLive: [Int: HelperLive] {
        get { helpers.live }
        set {
            helpers.live = newValue
            let ids = Set(newValue.keys)
            if ids != helperChats { helperChats = ids }
        }
    }
    @Published private var helperChats: Set<Int> = []
    /// Replies in progress in the app's own chats (incognito ones aside), for Today's Running list: changes per step, not per word.
    @Published var chatRuns: [Int: HelperLive] = [:]
    /// A bot is at work in this chat, whoever asked.
    func running(_ chat: Int) -> Bool { chatRuns[chat] != nil || helperChats.contains(chat) }
    /// Names of the chats the sidebar has seen, so a chat's header has its name before the chat loads.
    @Published var titles: [Int: String] = [:]

    /// A chat got its answer: say so if you aren't looking at it.
    func answered(_ bot: Bot, _ chat: Int, _ asked: String, _ text: String) {
        if NSApp.isActive, route == .chat(bot.id), openChat == chat { return }
        Notifier.shared.post(notice: titles[chat] ?? asked, body: String(text.prefix(240)), urgent: false, bot: bot.id, conversation: chat)
    }

    /// A new chat, always with Gork: "@" in it chooses a skill.
    func newChat(incognito: Bool = false) {
        guard let to = master else { return }
        let m = chat(for: to)
        if incognito { if m.replying { return }; m.toggleIncognito() } else { m.newChat() }
        route(to: to)
        AppDelegate.show()
    }

    /// Erases the incognito chats on screen, when Gork closes to the menu bar.
    func closeIncognito() { for m in chats.values where m.incognito { m.newChat() } }

    /// What's typed in Today's ask box, so dropping a file there takes it along to the chat.
    var asking: String?

    /// Files dropped on the window: attached to the chat on screen or, from any other page, to a new one with Gork.
    func attach(_ files: [URL]) {
        if case .chat(let id) = route, let b = bot(id) { return chat(for: b).attach(files) }
        let ask = route == .home ? asking : nil
        guard let to = master else { return }
        let m = chat(for: to)
        if !m.incognito { m.newChat() } // an incognito chat is erased by that: use it as it is
        if let text = ask, !text.isEmpty { m.input = text }
        m.attach(files)
        route(to: to)
    }
    var dropLabel: String {
        if case .chat = route { return "Drop to attach" }
        return "Drop to attach to a new chat"
    }

    func rename(_ chat: Int, _ title: String) async {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        do {
            let _: [String: Bool] = try await API.send("PATCH", "api/conversations/\(chat)", body: ["title": title])
            chatsTick += 1
        } catch { chatError = error.localizedDescription }
    }

    func delete(chat c: Conversation) async {
        do {
            let _: [String: Bool] = try await API.send("DELETE", "api/conversations/\(c.id)?ordinary=1")
            for h in c.helpers ?? [] { chats[h.bot_id]?.forget(h.id) }
            chats[c.bot_id]?.forget(c.id)
            titles[c.id] = nil
            chatsTick += 1
        } catch { chatError = error.localizedDescription }
    }
    /// What went wrong renaming or deleting a chat, shown above Recent chats.
    @Published var chatError: String?
    /// An id for a reply's row in a chat, before it has a message id (those are positive).
    nonisolated static func newRow() -> Int { -Int.random(in: 1...Int.max) }
    /// bot: who is doing it, for Today's Running list. quick: a Quick Bar ask, which its chat can stop; handoffs: what it handed on.
    struct HelperLive: Equatable {
        var task: String; var bot: String? = nil; var text = ""; var steps: [Step] = []; var startedAt: Date? = nil
        var quick = false; var handoffs: [LiveDelegation] = []
        /// Its row in the chat. Once you've asked something else there meanwhile: the last message above it, and the reply as it
        /// was then. It shows held at that until it's done: growing on, it would push down the answer you're reading.
        var row = RootModel.newRow(); var after: Int? = nil; var held: Message? = nil
        var message: Message { held ?? Message(id: row, role: "assistant", content: text, steps: steps) }

        mutating func add(_ st: Step) {
            if let i = steps.firstIndex(where: { $0.id == st.id }) { steps[i] = st } else { steps.append(st) }
        }
    }

    /// Follows the handoffs in a reply's stream, for the helpers' own chats and the handoff cards. `live`: that reply's handoffs so far.
    /// True when the event is a helper's step ("<handoff id>/<step id>"), which shows with the helper and not in the reply's own steps.
    func follow(_ e: StreamEvent, _ live: [LiveDelegation]) -> Bool {
        if let d = e.delegate {
            let working = d.status == "working"
            setWorking(d.bot, "handoff:\(d.id)", working)
            if !working { helperLive[d.conversation_id] = nil }
            else if helperLive[d.conversation_id] == nil { helperLive[d.conversation_id] = .init(task: d.task, startedAt: Date()) } // the start time brings the "Thinking" line
        }
        if let d = e.delegateDelta, let c = live.first(where: { $0.id == d.id })?.conversation_id { helperLive[c]?.text += d.delta }
        guard let st = e.step, let d = live.first(where: { st.id.hasPrefix($0.id + "/") }) else { return false }
        let prefix = (bot(d.bot)?.name ?? d.bot) + ": " // the helper's own chat needs no name
        helperLive[d.conversation_id]?.add(Step(id: st.id, label: st.label.hasPrefix(prefix) ? String(st.label.dropFirst(prefix.count)) : st.label, status: st.status, detail: st.detail))
        return true
    }

    /// The reply is over: so are its handoffs.
    func unfollow(_ live: [LiveDelegation]) {
        for d in live { setWorking(d.bot, "handoff:\(d.id)", false); helperLive[d.conversation_id] = nil }
    }
    /// Task runs in progress, shown in Gork's chat as handoff cards with a Watch link.
    @Published var liveRuns: [LiveRun] = []
    struct LiveRun: Identifiable, Equatable { let id: Int; let bot: String; let title: String } // id: the run's chat

    /// One chat model per bot, kept while the app runs, so a reply in progress survives switching screens.
    private var chats: [String: ChatModel] = [:]
    func chat(for bot: Bot) -> ChatModel {
        if let m = chats[bot.id] { return m }
        let m = ChatModel(bot: bot)
        m.root = self
        chats[bot.id] = m
        return m
    }

    /// Skill pages with something typed in them, by skill id ("+" for one being made), so leaving the page doesn't lose it.
    private var editors: [String: SkillModel] = [:]
    func editor(_ id: String) -> SkillModel {
        if let m = editors[id], m.changed || m.original == bot(id) { return m }
        let m = SkillModel(bot: bot(id), others: skills)
        editors[id] = m
        return m
    }
    func closeEditor(_ id: String) { editors[id] = nil }
    /// Opens a skill's page; nil for a new one, blank or filled in from a draft.
    func edit(_ bot: Bot?, draft: SkillDraft? = nil) {
        if let draft { editors["+"] = SkillModel(bot: nil, others: skills); editors["+"]!.fill(draft) }
        route = .skill(bot?.id ?? "+")
    }

    /// Turning one off or on from the Skills table: shown at once, and put back if gorkd says no.
    func turn(_ b: Bot, on: Bool) async {
        func show(_ v: Bool?) { if let i = bots.firstIndex(where: { $0.id == b.id }) { bots[i].enabled = v } }
        show(on)
        do {
            let _: Bot = try await API.send("PUT", "api/bots/\(b.id)", body: ["enabled": on])
            skillError = nil
        } catch {
            show(b.enabled)
            skillError = "Couldn't turn \(b.name) \(on ? "on" : "off"): \(error.localizedDescription)"
        }
    }
    @Published var skillError: String?

    init() {
        // Dev shortcut: `Gork -route skills|tasks|integrations|<bot id>` or `Gork -editor +|<skill id>` opens a screen at launch (argument only, not saved).
        switch UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)["route"] as? String {
        case "skills": route = .skills
        case "tasks": route = .tasks
        case "integrations": route = .integrations
        case let id?: route = .chat(id) // a bot's chat; load() falls back to Home if there's no such bot
        default: break
        }
        if let id = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)["editor"] as? String { route = .skill(id) }
    }

    func bot(_ id: String) -> Bot? { bots.first { $0.id == id } }
    var master: Bot? { bots.first { $0.isMaster } }
    var skills: [Bot] { bots.filter { !$0.isMaster } }

    func route(to bot: Bot) { route = .chat(bot.id) }

    func load() async {
        do {
            bots = try await API.get("api/bots")
            error = nil
            if case .chat(let id) = route, bot(id) == nil { route = .home }
            if case .skill(let id) = route, id != "+", bot(id) == nil { route = .skills }
        } catch {
            self.error = error.localizedDescription
            bots = [] // don't keep showing another server's bots
        }
    }

    /// A message to scroll to once `pendingConversation` is open; 0 means the chat's first message.
    @Published var pendingMessage: Int?

    func open(bot id: String, conversation: Int, message: Int? = nil) {
        guard let b = bot(id) else { return }
        pendingMessage = message
        pendingConversation = conversation
        route(to: b)
    }

    /// A task for the Tasks page to select once it shows.
    @Published var pendingTask: Int?

    func open(task id: Int) {
        pendingTask = id
        route = .tasks
    }

    /// Follows gorkd's event stream for as long as the app runs, reconnecting with backoff.
    func listen() async {
        Notifier.shared.onOpen = { [weak self] bot, conversation in
            guard let self else { return }
            if let bot, let conversation { open(bot: bot, conversation: conversation) } else { route = .tasks }
            AppDelegate.show()
        }
        var delay = 1.0
        while !Task.isCancelled {
            do {
                taskTick += 1 // catch up on anything missed while disconnected
                await load()
                let stream = API.events() // open before asking for the list, so an ask made in between isn't missed
                await loadApprovals()
                // gorkd replays the task runs still going (with their progress) on connect: drop ours, which may have finished meanwhile.
                for r in liveRuns { helperLive[r.id] = nil }
                liveRuns = []
                busy = busy.compactMapValues { s in let k = s.filter { !$0.hasPrefix("run:") }; return k.isEmpty ? nil : k }
                for try await e in stream {
                    delay = 1
                    handle(e)
                }
            } catch {}
            try? await Task.sleep(for: .seconds(delay))
            delay = min(delay * 2, 30)
        }
    }

    private func handle(_ e: GorkEvent) {
        if e.type == "approval", let a = e.approval {
            approvals.removeAll { $0.id == a.id }
            approvals.append(a)
            Notifier.shared.post(approval: a)
            return
        }
        if e.type == "google_changed" || e.type == "integrations_changed" { googleTick += 1; return }
        if e.type == "notify", let title = e.title {
            Notifier.shared.post(notice: title, body: e.body ?? "", urgent: e.urgent == true, bot: e.bot_id ?? "gork", conversation: e.conversation_id ?? -1)
            return
        }
        if e.type == "chats_changed" { chatsTick += 1; return }
        if e.type == "bots_changed" { Task { await load() }; return }
        if e.type == "approval_done", let id = e.id {
            approvals.removeAll { $0.id == id }
            return
        }
        if e.type == "task_progress", let c = e.conversation_id {
            let r = liveRuns.first { $0.id == c }
            var h = helperLive[c] ?? .init(task: r?.title ?? "", bot: r?.bot, startedAt: Date())
            if let d = e.delta { h.text += d }
            if let r = e.rewind { h.text = r }
            if let st = e.step { h.add(st) }
            helperLive[c] = h
            return
        }
        guard e.type == "task_run" || e.type == "tasks_changed" else { return } // anything else (phone requests) isn't ours
        taskTick += 1
        guard e.type == "task_run", let task = e.task, let run = e.run else { return }
        if run.status == "running" {
            if task.action == "run" { setWorking(task.bot_id, "run:\(run.id)", true) }
            if task.action == "run", let c = run.conversation_id {
                if helperLive[c] == nil { helperLive[c] = .init(task: task.title, bot: task.bot_id, startedAt: date(run.started_at)) }
                if !liveRuns.contains(where: { $0.id == c }) { liveRuns.append(.init(id: c, bot: task.bot_id, title: task.title)) }
            }
        } else {
            setWorking(task.bot_id, "run:\(run.id)", false)
            if let c = run.conversation_id { helperLive[c] = nil; liveRuns.removeAll { $0.id == c } }
            Notifier.shared.post(task: task, run: run)
        }
    }

    private func loadApprovals() async {
        if let list: [Approval] = try? await API.get("api/approvals") { approvals = list }
    }

    /// Sends an answer. The ask stays up until gorkd has it, so a dropped connection doesn't lose it.
    /// Returns nil when it went through, or what went wrong.
    func answer(_ approvalId: String, _ approve: Bool, answer: String? = nil) async -> String? {
        do {
            // A question is answered with the choice; anything else is a yes or no.
            if let answer {
                let _: [String: Bool] = try await API.send("POST", "api/approvals/\(approvalId)", body: ["answer": answer])
            } else {
                let _: [String: Bool] = try await API.send("POST", "api/approvals/\(approvalId)", body: ["approve": approve])
            }
            approvals.removeAll { $0.id == approvalId }
            return nil
        } catch {
            await loadApprovals() // gone from the list if it expired or was answered elsewhere
            return error.localizedDescription
        }
    }

    /// Set to ask "Delete X?" (one alert for the Skills page and a skill's own).
    @Published var confirmDelete: Bot?
    @Published var googleTick = 0 // bumped when a Google account connects or needs reconnecting

    func delete(_ bot: Bot) async {
        do {
            let _: [String: Bool] = try await API.send("DELETE", "api/bots/\(bot.id)")
            closeEditor(bot.id)
            if route == .skill(bot.id) { route = .skills }
            await load()
        } catch {
            skillError = "Couldn't delete \(bot.name): \(error.localizedDescription)"
        }
    }
}

struct Shell: View {
    @EnvironmentObject private var root: RootModel
    @CurrentTheme private var t
    @AppStorage(API.serverKey) private var serverURL = LocalServer.url

    var body: some View {
        HStack(spacing: 0) {
            Sidebar()
            // Pages cross-fade; they don't slide, so the window stays calm.
            content
                .id(root.route)
                .transition(.opacity)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(t.bg)
        }
        .animation(.easeOut(duration: 0.15), value: root.route)
        .dropFiles(root.dropLabel, attach: root.attach)
        // gork://chat/<bot>?conversation=<id> in a reply (search_chats) opens that chat here.
        .environment(\.openURL, OpenURLAction { url in
            guard url.scheme == "gork" else { return .systemAction }
            let c = URLComponents(url: url, resolvingAgainstBaseURL: false)
            if url.host == "chat", let bot = url.pathComponents.dropFirst().first,
               let id = c?.queryItems?.first(where: { $0.name == "conversation" })?.value.flatMap(Int.init) {
                root.open(bot: bot, conversation: id)
            }
            return .handled
        })
        .foregroundStyle(t.ink)
        .tint(t.accent)
        .environment(\.theme, t)
        .scrollIndicators(.never) // .hidden still shows macOS's always-on bars with a mouse attached; pages scroll fine without them
        .ignoresSafeArea() // the sidebar runs up behind the traffic lights, the pages up to the window's top
        .confirm($root.confirmDelete, title: { "Delete \($0.name)?" }, message: { _ in "Its chats and tasks are deleted too. This can't be undone." }, action: "Delete") { bot in
            Task { await root.delete(bot) }
        }
        // Loads at launch, and again shortly after the server address is edited (each keystroke restarts the wait).
        .task(id: serverURL) {
            if !root.bots.isEmpty || root.error != nil { try? await Task.sleep(for: .milliseconds(700)) }
            guard !Task.isCancelled else { return }
            await LocalServer.shared.use(serverURL)
            guard !Task.isCancelled else { return }
            await root.listen() // loads everything, then follows along; restarts on the new server when the address changes
        }
    }

    @ViewBuilder private var content: some View {
        if root.bots.isEmpty {
            if let error = root.error {
                Unreachable(error: error)
            } else {
                Spinner(size: 22)
            }
        } else {
            switch root.route {
            case .home:
                TodayPage()
            case .tasks:
                TasksPage()
            case .integrations:
                IntegrationsPage()
            case .chat(let id):
                if let bot = root.bot(id) { ChatView(bot: bot, model: root.chat(for: bot)).id(bot.id) }
            case .skills:
                SkillsPage()
            case .skill(let id):
                SkillPage(id: id, model: root.editor(id)).id(id)
            }
        }
    }
}

private struct Unreachable: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let error: String

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "bolt.horizontal.circle").font(.ui(size: TextSize.hero)).foregroundStyle(t.muted)
            Text("Can't reach gorkd").font(.ui(size: TextSize.title, weight: .bold))
            Text(error).font(.ui(size: TextSize.label)).foregroundStyle(t.muted).multilineTextAlignment(.center).frame(maxWidth: 420).textSelection(.enabled)
            HStack {
                Button("Try again") { Task { await root.load() } }.buttonStyle(PrimaryButton())
                SettingsLink { Text("Settings") }.buttonStyle(SecondaryButton())
            }
            .padding(.top, 6)
        }
        .padding(40)
    }
}

/// Launched via `swift run` there's no app bundle, so macOS starts us as a background process behind the terminal.
/// Once launching finishes, become a normal app (Dock icon, menu bar) and bring the window to the front.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        // `Gork -exportIconset <dir>`: write the app icon PNGs and quit (used by `make app`).
        if let dir = UserDefaults.standard.string(forKey: "exportIconset") {
            do { try GorkLogo.exportIconset(to: URL(fileURLWithPath: dir)) } catch { print(error); exit(1) }
            exit(0)
        }
        // Set the icon at runtime too: when the binary is started directly (as `make run` does) rather than through
        // Finder or `open`, macOS doesn't always pick up the bundle's .icns, and the app switcher shows a blank icon.
        NSApp.applicationIconImage = GorkLogo.iconImage()
        NSApp.setActivationPolicy(.regular)
        Notifier.shared.setUp()
        setUpMenuBar()
        Self.show()
    }

    /// Set by the menu bar's Quit, the one that stops the server too.
    private var quitting = false

    /// The menu bar's Quit erases the open incognito chats (a couple of seconds at most; gorkd sweeps any left), then stops the
    /// app's gorkd. Logging out or shutting down goes ahead. Any other quit (the Dock's) only closes Gork to the menu bar.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        let loggingOut = NSAppleEventManager.shared().currentAppleEvent?.attributeDescriptor(forKeyword: AEKeyword(kAEQuitReason)) != nil
        guard quitting || loggingOut else { close(); return .terminateCancel }
        guard quitting || Incognito.shared.any else { return .terminateNow }
        Task { @MainActor in
            _ = await withTaskGroup(of: Void.self) { g in
                g.addTask { await Incognito.shared.eraseAll() }
                g.addTask { try? await Task.sleep(for: .seconds(2)) }
                await g.next()
                g.cancelAll()
            }
            if quitting { await LocalServer.shared.stop() }
            sender.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        hasVisibleWindows || !Self.show() // true lets SwiftUI open a window, a second one if ours is only hidden
    }

    // MARK: Menu bar

    weak var root: RootModel?
    private var statusItem: NSStatusItem?
    private var closing = false

    private func setUpMenuBar() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = GorkLogo.menuBarImage()
        let menu = NSMenu()
        menu.addItem(withTitle: "Open Gork", action: #selector(open), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: "Quit Gork", action: #selector(quit), keyEquivalent: "").target = self
        item.menu = menu
        statusItem = item
        // However a window comes back (the menu, a notification, the quick bar), the Dock icon comes with it.
        NotificationCenter.default.addObserver(forName: NSWindow.didBecomeKeyNotification, object: nil, queue: .main) { note in
            MainActor.assumeIsolated {
                guard let w = note.object as? NSWindow, w.canBecomeMain, NSApp.activationPolicy() != .regular else { return }
                NSApp.setActivationPolicy(.regular)
            }
        }
        NotificationCenter.default.addObserver(forName: NSWindow.didExitFullScreenNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { if self?.closing == true { self?.close() } }
        }
    }

    @objc private func open() { Self.show() }
    @objc private func quit() {
        Task {
            let n = await LocalServer.shared.inProgress()
            // Not from this Task: the alert and terminate both wait inside, and no other main-actor work could run until they return.
            RunLoop.main.perform { MainActor.assumeIsolated { self.confirmQuit(stopping: n) } }
        }
    }

    /// Asks first when replies or tasks are running. An alert of its own, not the app's sheet: the window may be closed.
    private func confirmQuit(stopping n: Int) {
        guard NSApp.modalWindow == nil else { return NSApp.activate(ignoringOtherApps: true) } // already asking
        if n > 0 {
            let alert = NSAlert()
            alert.messageText = "Quit Gork while it's working?"
            alert.informativeText = "\(n == 1 ? "A reply or task is" : "\(n) replies or tasks are") still running and will be stopped. To let Gork finish, close it to the menu bar instead."
            alert.addButton(withTitle: "Quit Anyway").hasDestructiveAction = true
            alert.addButton(withTitle: "Cancel")
            NSApp.activate(ignoringOtherApps: true)
            guard alert.runModal() == .alertFirstButtonReturn else { return }
        }
        quitting = true
        NSApp.terminate(nil)
    }

    /// Brings the main window to the front, from the menu bar too.
    @discardableResult
    static func show() -> Bool {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        // By title: canBecomeMain is false for a window that's off screen.
        let main = NSApp.windows.first { $0.title == "Gork" && $0.styleMask.contains(.titled) }
        main?.makeKeyAndOrderFront(nil)
        return main != nil
    }

    /// Takes the windows and the Dock icon away; Gork stays in the menu bar, and still notifies and answers ⌥Space.
    func close() {
        root?.closeIncognito()
        let full = NSApp.windows.filter { $0.isVisible && $0.styleMask.contains(.fullScreen) }
        closing = !full.isEmpty // a full-screen window has to leave its space first
        full.forEach { $0.toggleFullScreen(nil) }
        guard full.isEmpty else { return }
        for w in NSApp.windows where w.isVisible && w.styleMask.contains(.titled) { w.orderOut(nil) }
        NSApp.setActivationPolicy(.accessory)
    }
}
