import AppKit
import Carbon.HIToolbox
import SwiftUI

/// ⌥Space from any app: a small bar that asks Gork, or the bot @-tagged in it, without bringing up the app.
/// Each bot gets one "Quick chat" that every quick ask goes into, so asks don't pile up as new chats.
@MainActor
final class QuickBar: NSObject, NSWindowDelegate {
    static let shared = QuickBar()
    static let width: CGFloat = 640

    private var panel: NSPanel?
    private var model: QuickModel?
    private var hotKey: EventHotKeyRef?

    /// A borderless panel can't take typing unless it says so.
    private final class Panel: NSPanel {
        override var canBecomeKey: Bool { true }
        override var canBecomeMain: Bool { false }
    }

    func start(_ root: RootModel) {
        guard panel == nil else { return } // the main window's content appears again after it's reopened
        let m = QuickModel(root: root)
        let p = Panel(contentRect: NSRect(x: 0, y: 0, width: Self.width, height: 52), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        p.isFloatingPanel = true
        p.level = .floating
        p.hidesOnDeactivate = false
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        p.backgroundColor = .clear
        p.isOpaque = false
        p.hasShadow = true
        p.isMovableByWindowBackground = true
        p.delegate = self
        p.contentView = NSHostingView(rootView: QuickBarView(model: m) { [weak self] h in self?.fit(h) }.environmentObject(root))
        m.close = { [weak self] in self?.hide() }
        panel = p
        model = m

        // A Carbon hot key works from any app and needs no Accessibility permission.
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in
            MainActor.assumeIsolated { QuickBar.shared.toggle() }
            return noErr
        }, 1, &spec, nil, nil)
        RegisterEventHotKey(UInt32(kVK_Space), UInt32(optionKey), EventHotKeyID(signature: 0x474F_524B, id: 1), GetApplicationEventTarget(), 0, &hotKey)

        // Keys the text field would otherwise eat or ignore: lists, the tag, esc, ⌘O.
        NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] e in
            guard let self, e.window === self.panel, let m = self.model else { return e }
            if (self.panel?.firstResponder as? NSTextView)?.hasMarkedText() == true { return e } // mid-composition (IME)
            return m.key(e) ? nil : e
        }
    }

    func toggle() {
        guard let p = panel else { return }
        if p.isVisible { hide(); return }
        let screen = NSScreen.screens.first { NSMouseInRect(NSEvent.mouseLocation, $0.frame, false) } ?? NSScreen.main
        if let v = screen?.visibleFrame {
            let top = v.maxY - v.height * 0.22
            p.setFrame(NSRect(x: v.midX - Self.width / 2, y: top - p.frame.height, width: Self.width, height: p.frame.height), display: false)
        }
        model?.opened()
        p.makeKeyAndOrderFront(nil)
    }

    func hide() {
        panel?.orderOut(nil)
    }

    /// The bar grows and shrinks downwards: its top stays where it is.
    private func fit(_ height: CGFloat) {
        guard let p = panel, height > 0, abs(p.frame.height - height) > 0.5 else { return }
        var f = p.frame
        f.origin.y = f.maxY - height
        f.size.height = height
        p.setFrame(f, display: true)
        p.invalidateShadow()
    }

    func windowDidResignKey(_ notification: Notification) { hide() }
}

@MainActor
final class QuickModel: ObservableObject {
    unowned let root: RootModel
    var close: () -> Void = {}

    @Published var input = "" { didSet { selected = 0 } }
    /// The bot the ask goes to. One only: an @ typed after it is just text.
    @Published var tag: Bot? { didSet { selected = 0 } }
    @Published var selected = 0
    /// Every bot's chats, newest first: what typing matches against.
    @Published private(set) var threads: [Conversation] = []
    private var threadsLoaded = false
    @Published private(set) var opens = 0 // bumped on each open, to focus the field

    // The ask on show, and where follow-ups go.
    @Published private(set) var asked: String?
    @Published private(set) var reply = ""
    @Published private(set) var live: [LiveDelegation] = []
    @Published private(set) var sending = false
    @Published private(set) var error: String?
    @Published private(set) var target: Bot?
    private(set) var conversation: Int?
    private var openWhenReady = false // ⌘O came before the ask had a chat

    init(root: RootModel) { self.root = root }

    /// Quick chat per bot, by bot id. Kept on this Mac: gorkd only sees a chat titled "Quick chat".
    private static let storeKey = "quickChats"
    static var quickChats: [String: Int] {
        get { UserDefaults.standard.dictionary(forKey: storeKey) as? [String: Int] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: storeKey) }
    }

    func opened() {
        opens += 1
        if !sending {
            input = ""; tag = nil; asked = nil; reply = ""; live = []; error = nil; target = nil; conversation = nil
        }
        Task {
            let bots = root.bots
            let lists = await withTaskGroup(of: [Conversation]?.self) { g in
                for b in bots { g.addTask { try? await API.get("api/bots/\(b.id)/conversations") } }
                return await g.reduce(into: [[Conversation]?]()) { $0.append($1) }
            }
            threads = lists.compactMap { $0 }.flatMap { $0 }.sorted { $0.id > $1.id }
            threadsLoaded = !lists.contains { $0 == nil }
        }
    }

    // MARK: - What the list under the field shows

    /// The word being tagged: the text after a trailing "@" (not one inside an email address).
    var mention: String? {
        guard tag == nil, let r = input.range(of: "@", options: .backwards), !input[r.upperBound...].contains(" ") else { return nil }
        let before = input[..<r.lowerBound]
        return before.isEmpty || before.last == " " ? String(input[r.upperBound...]) : nil
    }

    var suggestions: [Bot] {
        guard let q = mention else { return [] }
        return root.bots.filter { !$0.isMaster && (q.isEmpty || $0.name.localizedCaseInsensitiveContains(q)) }
    }

    private static let common: Set<String> = ["the", "and", "for", "with", "what", "that", "this", "from", "your", "you", "are", "can", "how", "when", "about", "have", "was", "will", "just", "please", "my", "me", "on", "in", "to", "of", "is", "it", "at", "a", "an"]

    /// Chats whose titles share words with what's typed: any bot's, or only the tagged bot's. Most words in common first, then newest.
    // shortcut: matches titles only, not what was said in them; gorkd's search_chats (FTS) could add that later.
    var matches: [Conversation] {
        guard mention == nil, conversation == nil else { return [] }
        let words = Set(input.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init).filter { $0.count >= 3 && !Self.common.contains($0) })
        guard !words.isEmpty else { return [] }
        let only = tag?.id
        let quick = Set(Self.quickChats.values)
        var scored: [(chat: Conversation, hits: Int)] = []
        for c in threads where (only == nil || c.bot_id == only) && !quick.contains(c.id) && root.bot(c.bot_id) != nil {
            let title = c.title.lowercased()
            let hits = words.filter { title.contains($0) }.count
            if hits > 0 { scored.append((c, hits)) }
        }
        scored.sort { $0.hits != $1.hits ? $0.hits > $1.hits : $0.chat.id > $1.chat.id }
        return scored.prefix(5).map(\.chat)
    }

    /// Rows in the list: bots while tagging; else the Quick chat row, then the matching chats.
    var rowCount: Int { !suggestions.isEmpty ? suggestions.count : matches.isEmpty ? 0 : matches.count + 1 }

    /// Where the ask goes now: the tagged bot, the chat being followed up, or Gork.
    var destination: Bot? { tag ?? target ?? root.master }

    func pick(_ bot: Bot) {
        if let r = input.range(of: "@", options: .backwards) { input.removeSubrange(r.lowerBound...) }
        tag = bot
    }

    /// Handles a key; true when it's used up.
    func key(_ e: NSEvent) -> Bool {
        let cmd = e.modifierFlags.contains(.command)
        switch Int(e.keyCode) {
        case kVK_Escape: close(); return true
        case kVK_DownArrow where rowCount > 0: selected = min(selected + 1, rowCount - 1); return true
        case kVK_UpArrow where rowCount > 0: selected = max(selected - 1, 0); return true
        case kVK_Tab where !suggestions.isEmpty: pick(suggestions[selected]); return true
        case kVK_Return, kVK_ANSI_KeypadEnter:
            if !suggestions.isEmpty { pick(suggestions[selected]) } else { send() }
            return true
        case kVK_Delete where input.isEmpty && tag != nil: tag = nil; return true
        case kVK_ANSI_O where cmd: openInGork(); return true
        default: return false
        }
    }

    // MARK: - Sending

    func send(thread pick: Conversation? = nil) {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !sending, let gork = root.master else { return }
        let picked = pick ?? (selected > 0 && selected <= matches.count ? matches[selected - 1] : nil)
        var bot: Bot, into: Int? = nil
        if let tag {
            bot = tag // a new ask, straight to the tagged bot
            if let picked, picked.bot_id == bot.id { into = picked.id }
        } else if let picked, let b = root.bot(picked.bot_id) {
            bot = b; into = picked.id
        } else if let target, let conversation {
            bot = target; into = conversation // a follow-up
        } else {
            bot = gork
        }
        let tagged = tag
        var delivered = false
        input = ""; tag = nil
        asked = text; reply = ""; live = []; error = nil; target = bot
        conversation = into // not the last ask's chat, which may be another bot's
        sending = true; openWhenReady = false
        root.setWorking(bot.id, "quick", true)
        Task {
            defer { sending = false; root.setWorking(bot.id, "quick", false) }
            do {
                let id: Int
                // A new ask goes to the Quick chat with a fresh context; a follow-up or a picked chat keeps its own.
                if let into { id = into } else { id = try await quickChat(for: bot) }
                conversation = id
                // Without a bot: Today's Running list is for handoffs and task runs, not quick asks.
                root.helperLive[id] = .init(task: text, startedAt: Date(), quick: true)
                defer { root.unfollow(live); root.helperLive[id] = nil } // before the saved reply loads, so it never shows twice
                if openWhenReady { openInGork() }
                for try await e in API.chat(conversation: id, content: text, fresh: into == nil) {
                    if e.user != nil { delivered = true; await refreshApp(bot, id) } // the question shows in the app right away
                    if let d = e.delta { reply += d }
                    if let r = e.rewind { reply = r }
                    if e.delta != nil || e.rewind != nil { root.helperLive[id]?.text = reply }
                    if let d = e.delegate { live.removeAll { $0.id == d.id }; live.append(d); root.helperLive[id]?.handoffs = live }
                    if !root.follow(e, live), let st = e.step { root.helperLive[id]?.add(st) }
                    if let m = e.done { reply = m.content }
                    if let err = e.error { error = err }
                }
            } catch {
                self.error = error.localizedDescription
                if !delivered { // give the ask back, unless you've typed another
                    if input.isEmpty { input = text; tag = tagged }
                    if into == nil { conversation = nil; target = nil }
                }
            }
            if let id = conversation {
                await refreshApp(bot, id)
                root.chat(for: bot).sendQueued(id) // a follow-up typed in the app while this one ran
            }
        }
    }

    /// The app's chat for a bot only hears what it sent itself: show it what the bar asked and got back.
    private func refreshApp(_ bot: Bot, _ id: Int) async {
        let m = root.chat(for: bot)
        guard !m.isReplying(id) else { return } // mid-reply of its own
        if let list: [Conversation] = try? await API.get("api/bots/\(bot.id)/conversations") { m.conversations = list }
        if m.current == id { await m.open(id) }
    }

    /// The bot's Quick chat, made the first time (or again, after it was deleted).
    private func quickChat(for bot: Bot) async throws -> Int {
        if let id = Self.quickChats[bot.id], !threadsLoaded || threads.contains(where: { $0.id == id }) { return id }
        let c: Conversation = try await API.send("POST", "api/bots/\(bot.id)/conversations", body: ["title": "Quick chat"])
        Self.quickChats[bot.id] = c.id
        threads.insert(c, at: 0)
        return c.id
    }

    func openInGork() {
        guard let target, let conversation else { openWhenReady = sending; return }
        root.open(bot: target.id, conversation: conversation)
        NSApp.activate(ignoringOtherApps: true)
        NSApp.windows.first { $0.canBecomeMain }?.makeKeyAndOrderFront(nil)
        close()
    }
}

struct QuickBarView: View {
    @ObservedObject var model: QuickModel
    let fit: (CGFloat) -> Void
    @EnvironmentObject private var root: RootModel
    @Environment(\.colorScheme) private var scheme
    @FocusState private var focused: Bool
    @State private var replyHeight: CGFloat = 0

    var body: some View {
        let t = Theme(dark: scheme == .dark)
        VStack(spacing: 0) {
            field(t)
            if !model.suggestions.isEmpty {
                list(t, "Bots") { ForEach(Array(model.suggestions.enumerated()), id: \.element.id) { i, b in botRow(b, i, t) } }
            } else if !model.matches.isEmpty {
                list(t, "Matching chats") {
                    quickRow(t)
                    ForEach(Array(model.matches.enumerated()), id: \.element.id) { i, c in threadRow(c, i + 1, t) }
                }
            }
            if model.asked != nil { exchange(t) } else { keys(t) }
        }
        .frame(width: QuickBar.width)
        .background(t.card.opacity(0.97))
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(t.line))
        .foregroundStyle(t.ink)
        .environment(\.theme, t)
        .fixedSize(horizontal: false, vertical: true)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { fit($0) }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .onAppear { focused = true }
        .onChange(of: model.opens) { focused = true }
    }

    /// The bot you're asking sits as a chip in the field, so who and what read as one line.
    private func field(_ t: Theme) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 15)).foregroundStyle(t.muted).accessibilityHidden(true)
            if let b = model.tag ?? model.target.flatMap({ $0.isMaster ? nil : $0 }) {
                HStack(spacing: 6) {
                    AvatarView(bot: b, size: 44, working: model.sending, idle: false).frame(width: 44, height: 24)
                    Text(b.name).font(.ui(size: TextSize.label, weight: .medium))
                }
                .padding(.leading, 4).padding(.trailing, 8).frame(height: 26)
                .background(t.soft, in: RoundedRectangle(cornerRadius: 6))
            }
            // Wraps: a one-line field clips the cursor at its right edge once the text is longer than the box.
            TextField(model.asked == nil ? "Ask Gork, or @ a bot…" : "Ask a follow-up…", text: $model.input, axis: .vertical)
                .textFieldStyle(.plain).lineLimit(1...8)
                .font(.ui(size: TextSize.subhead))
                .focused($focused)
                .fieldScrollbar(focused).padding(.vertical, 10)
            if model.sending { Spinner(size: 13) } else { Text("↩").font(.code(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted) }
        }
        .padding(.horizontal, 14)
        .frame(minHeight: 52)
    }

    private func list<C: View>(_ t: Theme, _ title: String, @ViewBuilder _ rows: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted).padding(.horizontal, 10).padding(.vertical, 4)
            rows()
        }
        .padding(Space.sm)
        .overlay(alignment: .top) { Rectangle().fill(t.line).frame(height: 1) }
    }

    /// The four keys, taught where they're used.
    private func keys(_ t: Theme) -> some View {
        HStack(spacing: 16) {
            ForEach([("@", "pick a bot"), ("↩", "ask"), ("⌘O", "open in Gork"), ("esc", "close")], id: \.0) { k, what in
                Text("\(Text(k).fontWeight(.semibold).foregroundStyle(t.ink)) \(what)")
            }
            Spacer(minLength: 0)
        }
        .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
        .padding(.horizontal, 14).padding(.vertical, 8)
        .overlay(alignment: .top) { Rectangle().fill(t.line).frame(height: 1) }
    }

    private func row<C: View>(_ index: Int, _ t: Theme, action: @escaping () -> Void, @ViewBuilder _ content: () -> C) -> some View {
        Button(action: action) {
            HStack(spacing: 10) { content() }
                .font(.ui(size: TextSize.label))
                .padding(.horizontal, 10)
                .frame(height: 36)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(model.selected == index ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
        .onHover { if $0 { model.selected = index } }
    }

    private func botRow(_ b: Bot, _ i: Int, _ t: Theme) -> some View {
        row(i, t, action: { model.pick(b) }) {
            AvatarView(bot: b, size: 44, idle: false).frame(width: 44, height: 24)
            Text(b.name).fontWeight(.semibold)
            Text(b.role).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
        }
    }

    private func quickRow(_ t: Theme) -> some View {
        row(0, t, action: { model.send() }) {
            Image(systemName: "bolt.fill").font(.system(size: 11)).foregroundStyle(t.muted).frame(width: 26)
            Text("Ask \(model.destination?.name ?? "Gork") in Quick chat").frame(maxWidth: .infinity, alignment: .leading)
            Text("New").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
        }
    }

    private func threadRow(_ c: Conversation, _ i: Int, _ t: Theme) -> some View {
        row(i, t, action: { model.send(thread: c) }) {
            if let b = root.bot(c.bot_id) { AvatarView(bot: b, size: 44, idle: false).frame(width: 44, height: 24) }
            Text(c.title).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
            Text(c.day).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
        }
        .help(root.bot(c.bot_id).map { "With \($0.name)" } ?? "")
    }

    private func exchange(_ t: Theme) -> some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: Space.md) {
                    Text(model.asked ?? "").font(.ui(size: TextSize.body))
                        .padding(.horizontal, 14).padding(.vertical, Space.sm)
                        .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.xl))
                        .frame(maxWidth: .infinity, alignment: .trailing)
                    ForEach(model.live) { d in handoff(d, t) }
                    if !model.reply.isEmpty { MarkdownText(text: model.sending ? MarkdownBlock.settled(model.reply) : model.reply).textSelection(.enabled) }
                    if let e = model.error { Text(e).font(.ui(size: TextSize.label)).foregroundStyle(t.dangerText) }
                }
                .padding(.horizontal, 22).padding(.vertical, 18)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { replyHeight = $0 }
            }
            .frame(height: min(replyHeight, 380))
            HStack(spacing: Space.lg) {
                Image(systemName: "bolt.fill").font(.system(size: 11)).foregroundStyle(t.muted)
                Text(model.target.map { "Chat with \($0.name)" } ?? "").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                Spacer()
                Button("Open in Gork  ⌘O", action: model.openInGork).buttonStyle(.plain).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
            }
            .padding(.horizontal, 14).frame(height: 32)
            .overlay(alignment: .top) { Rectangle().fill(t.line).frame(height: 1) }
        }
        .overlay(alignment: .top) { Rectangle().fill(t.line).frame(height: 1) }
    }

    private func handoff(_ d: LiveDelegation, _ t: Theme) -> some View {
        HStack(spacing: 10) {
            if let b = root.bot(d.bot) { AvatarView(bot: b, size: 44, working: d.status == "working", idle: false).frame(width: 44, height: 24) }
            Text(root.bot(d.bot)?.name ?? d.bot).font(.ui(size: TextSize.label, weight: .semibold))
            Text(d.task).font(.ui(size: TextSize.label)).foregroundStyle(t.muted).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
            Circle().fill(d.status == "done" ? Theme.ok : d.status == "error" ? Theme.danger : Theme.attention).frame(width: 7, height: 7)
            Text(d.status == "done" ? "Done" : d.status == "error" ? "Failed" : "Working").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
        }
        .padding(.horizontal, Space.md).padding(.vertical, 10)
        .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg))
    }
}
