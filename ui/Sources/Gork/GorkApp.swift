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
                .onAppear { QuickBar.shared.start(root) } // ⌥Space from any app
                .onChange(of: appearance) { applyAppearance() }
                .frame(minWidth: 960, minHeight: 620)
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1280, height: 800)
        .commands {
            CommandGroup(replacing: .appSettings) {
                Button("Settings…") { root.route = .settings }.keyboardShortcut(",")
            }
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
    enum Route: Hashable { case home, bots, tasks, integrations, chat(String), settings }

    @Published var bots: [Bot] = []
    @Published var route: Route = .home
    @Published var error: String?
    @Published var editor: EditorTarget?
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
    /// Bumped whenever tasks change or run, so the Tasks page and Today panel reload.
    @Published var taskTick = 0
    /// Commands waiting for a yes or no, from any chat or scheduled task.
    @Published var approvals: [Approval] = []
    /// The bot is stopped on a yes or no from you: its avatar rests instead of working.
    func waiting(_ bot: String) -> Bool { approvals.contains { $0.bot_id == bot } }
    /// Approvals already on screen (in the open chat, or the Today panel): the floating prompt skips those.
    @Published var approvalsOnScreen: Set<String> = []
    @Published var todayOnScreen = false
    /// A helper bot's handoff in progress, keyed by the helper's conversation: what it has written and done so far.
    /// Kept in its own object: it changes with every streamed word, and only the chat and hand-off cards show it,
    /// so the sidebar and other pages (which observe this model) don't redraw per word.
    let helpers = HelperStore()
    var helperLive: [Int: HelperLive] {
        get { helpers.live }
        set { helpers.live = newValue }
    }
    struct HelperLive: Equatable { var task: String; var text = ""; var steps: [Step] = []; var startedAt: Date? = nil }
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

    struct EditorTarget: Identifiable {
        let bot: Bot? // nil = new bot
        var id: String { bot?.id ?? "new" }
    }

    init() {
        // Dev shortcut: `Gork -route bots|tasks|settings|<bot id>` or `Gork -editor new|<bot id>` opens a screen at launch (argument only, not saved).
        switch UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)["route"] as? String {
        case "bots": route = .bots
        case "tasks": route = .tasks
        case "integrations": route = .integrations
        case "settings": route = .settings
        case let id?: route = .chat(id) // a bot's chat; load() falls back to Home if there's no such bot
        default: break
        }
        editorArg = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)["editor"] as? String
        if editorArg == "new" { editor = .init(bot: nil) }
    }

    private var editorArg: String? // dev shortcut `-editor <bot id>`: opened once bots load

    func bot(_ id: String) -> Bot? { bots.first { $0.id == id } }
    var master: Bot? { bots.first { $0.isMaster } }

    func route(to bot: Bot) { route = bot.isMaster ? .home : .chat(bot.id) }

    func load() async {
        do {
            bots = try await API.get("api/bots")
            error = nil
            if let arg = editorArg, let b = bot(arg) { editor = .init(bot: b); editorArg = nil }
            if case .chat(let id) = route, bot(id) == nil { route = .home }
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
        }
        var delay = 1.0
        while !Task.isCancelled {
            do {
                taskTick += 1 // catch up on anything missed while disconnected
                await load()
                if let list: [Approval] = try? await API.get("api/approvals") { approvals = list }
                // gorkd replays the task runs still going (with their progress) on connect: drop ours, which may have finished meanwhile.
                for r in liveRuns { helperLive[r.id] = nil }
                liveRuns = []
                busy = busy.compactMapValues { s in let k = s.filter { !$0.hasPrefix("run:") }; return k.isEmpty ? nil : k }
                for try await e in API.events() {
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
        if e.type == "bots_changed" { Task { await load() }; return }
        if e.type == "approval_done", let id = e.id {
            approvals.removeAll { $0.id == id }
            return
        }
        if e.type == "task_progress", let c = e.conversation_id {
            var h = helperLive[c] ?? .init(task: liveRuns.first { $0.id == c }?.title ?? "")
            if let d = e.delta { h.text += d }
            if let r = e.rewind { h.text = r }
            if let st = e.step { if let i = h.steps.firstIndex(where: { $0.id == st.id }) { h.steps[i] = st } else { h.steps.append(st) } }
            helperLive[c] = h
            return
        }
        guard e.type == "task_run" || e.type == "tasks_changed" else { return } // anything else (phone requests) isn't ours
        taskTick += 1
        guard e.type == "task_run", let task = e.task, let run = e.run else { return }
        if run.status == "running" {
            if task.action == "run" { setWorking(task.bot_id, "run:\(run.id)", true) }
            if task.action == "run", let c = run.conversation_id {
                if helperLive[c] == nil { helperLive[c] = .init(task: task.title, startedAt: date(run.started_at)) }
                if !liveRuns.contains(where: { $0.id == c }) { liveRuns.append(.init(id: c, bot: task.bot_id, title: task.title)) }
            }
        } else {
            setWorking(task.bot_id, "run:\(run.id)", false)
            if let c = run.conversation_id { helperLive[c] = nil; liveRuns.removeAll { $0.id == c } }
            Notifier.shared.post(task: task, run: run, botName: bot(task.bot_id)?.name ?? task.bot_id)
        }
    }

    func answer(_ approvalId: String, _ approve: Bool, answer: String? = nil) {
        approvals.removeAll { $0.id == approvalId }
        Task {
            do {
                // A question is answered with the choice; anything else is a yes or no.
                if let answer {
                    let _: [String: Bool] = try await API.send("POST", "api/approvals/\(approvalId)", body: ["answer": answer])
                    return
                }
                let _: [String: Bool] = try await API.send("POST", "api/approvals/\(approvalId)", body: ["approve": approve])
            } catch {
                self.error = error.localizedDescription // usually: it expired or was answered elsewhere
            }
        }
    }

    /// Set to ask "Delete X?" (one alert for the sidebar and the Bots page).
    @Published var confirmDelete: Bot?
    @Published var googleTick = 0 // bumped when a Google account connects or needs reconnecting

    func delete(_ bot: Bot) async {
        do {
            let _: [String: Bool] = try await API.send("DELETE", "api/bots/\(bot.id)")
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct Shell: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.colorScheme) private var scheme
    @AppStorage(API.serverKey) private var serverURL = "http://127.0.0.1:7777"

    var body: some View {
        let t = Theme(dark: scheme == .dark)
        HStack(spacing: 0) {
            Sidebar()
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(t.backdrop)
        }
        // A bot waiting on your OK asks wherever you are, not only inside its chat.
        .overlay(alignment: .bottomTrailing) { ApprovalPrompts() }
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
        .ignoresSafeArea()
        .confirm($root.confirmDelete, title: { "Delete \($0.name)?" }, message: { _ in "Its chats and tasks are deleted too. This can't be undone." }, action: "Delete") { bot in
            Task { await root.delete(bot) }
        }
        .sheet(item: $root.editor) { target in
            BotEditor(bot: target.bot) { saved in
                root.editor = nil
                Task {
                    await root.load()
                    if let saved { root.route(to: saved) }
                }
            }
            .environment(\.theme, t)
        }
        // Loads at launch, and again shortly after the server address is edited (each keystroke restarts the wait).
        .task(id: serverURL) {
            if root.bots.isEmpty && root.error == nil { await root.load(); return }
            try? await Task.sleep(for: .milliseconds(700))
            if !Task.isCancelled { await root.load() }
        }
        .task(id: serverURL) { await root.listen() } // restarts on the new server when the address changes
    }

    @ViewBuilder private var content: some View {
        if root.bots.isEmpty && root.route != .settings {
            if let error = root.error {
                Unreachable(error: error)
            } else {
                Spinner(size: 22)
            }
        } else {
            switch root.route {
            case .home:
                if let gork = root.master {
                    // Today needs 290pt; below that the chat would be squeezed past its header and clip the whole window.
                    GeometryReader { g in
                        HStack(spacing: 0) {
                            ChatView(bot: gork, model: root.chat(for: gork)).id(gork.id)
                            if g.size.width >= 920 { // its "Needs you" list answers approvals: no floating prompt then
                                TodayPanel().onAppear { root.todayOnScreen = true }.onDisappear { root.todayOnScreen = false }
                            }
                        }
                    }
                }
            case .tasks:
                TasksPage()
            case .integrations:
                IntegrationsPage()
            case .chat(let id):
                if let bot = root.bot(id) { ChatView(bot: bot, model: root.chat(for: bot)).id(bot.id) }
            case .bots:
                BotsPage()
            case .settings:
                SettingsPage()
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
                Button("Settings") { root.route = .settings }.buttonStyle(SecondaryButton())
            }
            .padding(.top, 6)
        }
        .padding(40)
    }
}

// MARK: - Sidebar

private struct Sidebar: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @AppStorage(API.serverKey) private var serverURL = "http://127.0.0.1:7777"
    @AppStorage("sidebarCollapsed") private var collapsed = false
    @AppStorage(Pins.key) private var pinsRaw: String?

    var body: some View {
        VStack(alignment: collapsed ? .center : .leading, spacing: 0) {
            let toggle = Button { withAnimation(.easeOut(duration: 0.2)) { collapsed.toggle() } } label: {
                GlyphView(glyph: .sidebar, size: 17).foregroundStyle(t.muted).frame(width: 28, height: 28).contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerCursor()
            .keyboardShortcut("\\", modifiers: .command)
            .help(collapsed ? "Show sidebar (⌘\\)" : "Hide sidebar (⌘\\)")
            .accessibilityLabel(collapsed ? "Show sidebar" : "Hide sidebar")
            if collapsed {
                VStack(spacing: 10) { GorkLogo(size: 44); toggle }.padding(.bottom, 14)
            } else {
                HStack(spacing: 10) {
                    // Laid out in the nav icons' 36pt column (drawn a little wider), so the mark centres over the icons and the title starts where the labels do.
                    GorkLogo(size: 44).frame(width: 36)
                    Text("gork").font(.ui(size: TextSize.title, weight: .bold)).tracking(-0.3)
                    Spacer(minLength: 0)
                    toggle
                }
                .padding(.horizontal, 6)
                .padding(.bottom, 18)
            }

            VStack(spacing: 2) {
                navRow("Home", icon: "house", on: root.route == .home) { root.route = .home }
                navRow("Bots", icon: "square.grid.2x2", on: root.route == .bots) { root.route = .bots }
                navRow("Tasks", icon: "checklist", on: root.route == .tasks) { root.route = .tasks }
                navRow("Integrations", icon: "puzzlepiece.extension", on: root.route == .integrations) { root.route = .integrations }
                navRow("Settings", icon: "gearshape", on: root.route == .settings) { root.route = .settings }
            }

            if collapsed {
                Rectangle().fill(t.line).frame(width: 28, height: 1).padding(.vertical, 14)
            } else {
                SectionLabel("Pinned").padding(.horizontal, 6).frame(height: 20).padding(.top, 22).padding(.bottom, 8)
            }

            // Pinned bots, then any other bot that is working or waiting on you, so nothing that needs you is out of sight.
            // The rest fold into one row that opens the Bots page.
            let bots = root.bots.filter { !$0.isMaster }
            let pinned = Pins.ids(pinsRaw, bots: bots)
            let shown = pinned.compactMap { id in bots.first { $0.id == id } }
                + bots.filter { !pinned.contains($0.id) && (root.working.contains($0.id) || root.waiting($0.id)) }
            let rest = bots.filter { b in !shown.contains { $0.id == b.id } }
            ScrollView {
                VStack(spacing: 2) {
                    ForEach(shown) { bot in botRow(bot) }
                    if bots.isEmpty {
                        Button { root.editor = .init(bot: nil) } label: {
                            row(on: false, label: "New bot") {
                                Image(systemName: "plus").frame(width: 36)
                                if !collapsed { Text("New bot") }
                            }
                        }
                        .buttonStyle(.plain).pointerCursor()
                    } else if shown.isEmpty && !collapsed {
                        Text("Right-click a bot to pin it here.")
                            .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                            .padding(.horizontal, 6).padding(.bottom, 6)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if !rest.isEmpty { moreRow(rest) }
                }
            }
            .scrollIndicators(.never)

            if collapsed {
                Circle().fill(root.error == nil ? Theme.ok : Theme.danger).frame(width: 8, height: 8)
                    .help(root.error == nil ? "Connected to \(URL(string: serverURL)?.host() ?? serverURL)" : "Can't reach gorkd")
            } else {
                statusCard
            }
        }
        .padding(.horizontal, collapsed ? 8 : 12)
        .padding(.top, 44) // room for the window's traffic lights
        .padding(.bottom, 16)
        .frame(width: collapsed ? 64 : 240)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(t.sidebar)
        .overlay(alignment: .trailing) { Rectangle().fill(t.line).frame(width: 1) }
    }

    /// The bots that aren't pinned, as a stack of faces and a count. Opens the Bots page.
    private func moreRow(_ rest: [Bot]) -> some View {
        let label = "\(rest.count) more bot\(rest.count == 1 ? "" : "s")"
        return Button { root.route = .bots } label: {
            Hovering { hover in
                HStack(spacing: 10) {
                    if collapsed {
                        Text("+\(rest.count)").font(.ui(size: TextSize.label, weight: .semibold))
                    } else {
                        // Side by side, not overlapped: an overlap hides each head's edge.
                        HStack(spacing: 2) {
                            ForEach(rest.prefix(3)) { bot in AvatarView(bot: bot, size: 22, idle: false) }
                        }
                        .padding(.leading, 4)
                        Text(label).font(.ui(size: TextSize.label, weight: .medium))
                        Spacer(minLength: 0)
                    }
                }
                .foregroundStyle(t.ink)
                .padding(.horizontal, collapsed ? 0 : 6)
                .frame(height: collapsed ? 44 : 40)
                .frame(maxWidth: .infinity, alignment: collapsed ? .center : .leading)
                .background(hover ? t.selected.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: Radius.md))
                .overlay { if !collapsed { RoundedRectangle(cornerRadius: Radius.md).strokeBorder(t.line) } }
                .contentShape(Rectangle())
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .padding(.top, 8)
        .help(collapsed ? label : "Show all bots")
        .accessibilityLabel(label)
    }

    private func botRow(_ bot: Bot) -> some View {
        Button { root.route(to: bot) } label: {
            row(on: root.route == .chat(bot.id), label: bot.name, height: 40) {
                let dot = Group {
                    if root.waiting(bot.id) {
                        Circle().fill(Theme.attention).frame(width: 7, height: 7).help("Waiting for you")
                    } else if root.working.contains(bot.id) {
                        BlinkDot()
                    }
                }
                // Taller than the nav rows so the heads read; still the 36pt column, so names line up with the nav labels.
                AvatarView(bot: bot, size: 38, working: root.working.contains(bot.id), waiting: root.waiting(bot.id), blinkOnly: true)
                    .frame(width: 36, height: 38)
                    .overlay(alignment: .topTrailing) { if collapsed { dot } }
                if !collapsed {
                    Text(bot.name).lineLimit(1)
                    Spacer(minLength: 0)
                    dot
                }
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .contextMenu {
            PinButton(bot: bot)
            Button("Edit…") { root.editor = .init(bot: bot) }
            Button("Delete…", role: .destructive) { root.confirmDelete = bot }
        }
    }

    private func navRow(_ title: String, icon: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            row(on: on, label: title) {
                Image(systemName: icon).font(.ui(size: TextSize.body)).foregroundStyle(on ? t.ink : t.muted).frame(width: 36)
                if !collapsed {
                    Text(title)
                    Spacer(minLength: 0)
                }
            }
        }
        .buttonStyle(.plain).pointerCursor()
    }

    private func row<C: View>(on: Bool, label: String, height: CGFloat = 36, @ViewBuilder _ content: () -> C) -> some View {
        let inner = content()
        return Hovering { hover in
            HStack(spacing: 10) { inner }
                .font(.ui(size: TextSize.body, weight: on ? .semibold : .medium))
                .foregroundStyle(t.ink) // muted labels read washed out on the sidebar's grey; hover shows as the background
                .padding(.horizontal, collapsed ? 0 : 6)
                .frame(height: collapsed ? 44 : height)
                .frame(maxWidth: .infinity, alignment: collapsed ? .center : .leading)
                .help(collapsed ? label : "")
                .background(on ? t.selected : hover ? t.selected.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: Radius.md))
                .contentShape(Rectangle())
                .pointerCursor()
        }
    }

    private var statusCard: some View {
        let ok = root.error == nil
        let busy = !root.working.isEmpty
        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Circle().fill(ok ? Theme.ok : Theme.danger).frame(width: 8, height: 8)
                Text(!ok ? "Can't reach gorkd" : busy ? "\(root.working.count) bot\(root.working.count == 1 ? "" : "s") working" : "All bots ready")
                    .font(.ui(size: TextSize.label, weight: .semibold))
            }
            Text("Connected to \(URL(string: serverURL)?.host() ?? serverURL)")
                .font(.ui(size: TextSize.meta))
                .foregroundStyle(t.muted)
                .lineLimit(1)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(t.card, in: RoundedRectangle(cornerRadius: Radius.lg))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg).strokeBorder(t.line))
        .padding(.top, 12)
    }
}

/// Launched via `swift run` there's no app bundle, so macOS starts us as a background process behind the terminal.
/// Once launching finishes, become a normal app (Dock icon, menu bar) and bring the window to the front.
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
        NSApp.activate(ignoringOtherApps: true)
        NSApp.windows.first?.makeKeyAndOrderFront(nil)
    }

    /// Quitting erases the open incognito chats first (a couple of seconds at most; gorkd sweeps any left).
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard Incognito.shared.any else { return .terminateNow }
        Task { @MainActor in
            _ = await withTaskGroup(of: Void.self) { g in
                g.addTask { await Incognito.shared.eraseAll() }
                g.addTask { try? await Task.sleep(for: .seconds(2)) }
                await g.next()
                g.cancelAll()
            }
            sender.reply(toApplicationShouldTerminate: true)
        }
        return .terminateLater
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { sender.windows.first?.makeKeyAndOrderFront(nil) }
        return true
    }
}

/// Green dot that pulses while a bot is working.
struct BlinkDot: View {
    @State private var dim = false
    var body: some View {
        Circle().fill(Theme.ok).frame(width: 7, height: 7)
            .opacity(dim ? 0.25 : 1)
            .animation(.easeInOut(duration: 0.7).repeatForever(autoreverses: true), value: dim)
            .onAppear { dim = true }
    }
}

/// Bots pinned to the sidebar, by id, in the order they were pinned. Kept on this Mac only.
/// Never set yet: the first three bots, so a new sidebar isn't empty.
enum Pins {
    static let key = "pinnedBots"
    static func ids(_ raw: String?, bots: [Bot]) -> [String] {
        guard let raw else { return bots.prefix(3).map(\.id) }
        return raw.split(separator: ",").map(String.init)
    }
}

/// "Pin to sidebar" or "Unpin", for a bot's context menu.
struct PinButton: View {
    @EnvironmentObject private var root: RootModel
    @AppStorage(Pins.key) private var raw: String?
    let bot: Bot

    var body: some View {
        if !bot.isMaster {
            let bots = root.bots.filter { !$0.isMaster }
            var ids = Pins.ids(raw, bots: bots).filter { id in bots.contains { $0.id == id } } // drops deleted bots
            let pinned = ids.contains(bot.id)
            Button(pinned ? "Unpin from sidebar" : "Pin to sidebar") {
                if pinned { ids.removeAll { $0 == bot.id } } else { ids.append(bot.id) }
                raw = ids.joined(separator: ",")
            }
        }
    }
}
