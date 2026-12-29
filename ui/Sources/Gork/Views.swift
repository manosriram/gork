import SwiftUI

// MARK: - Chat

/// One set of numbers for a bot's reply, so its pieces line up: content starts right of the 28pt face and its 10pt gap.
/// Commands and their output fill the rest of the chat column; the small cards (a task, a hand-off, an ask) stay compact.
enum Reply {
    static let face: CGFloat = 28
    static let indent: CGFloat = face + 10
    static let column: CGFloat = 760 // about 80 characters a line at 15pt
    static let cardWidth: CGFloat = column - indent
    static let compact: CGFloat = 500
    static let icon: CGFloat = 36
    static let gap: CGFloat = 10
    static let padH: CGFloat = 14
    static let padV: CGFloat = 12
}

/// Incognito chats: which chats are in one (Gork goes grey there) and which chats to erase on the way out.
@MainActor
final class Incognito: ObservableObject {
    static let shared = Incognito()
    @Published private(set) var bots: Set<String> = []
    private var open: Set<Int> = []
    func set(_ bot: String, _ on: Bool) { if on { bots.insert(bot) } else { bots.remove(bot) } }
    func opened(_ id: Int) { open.insert(id) }
    func erase(_ id: Int) { open.remove(id); Task { let _: [String: Bool]? = try? await API.send("DELETE", "api/conversations/\(id)") } }
    /// Erases every open incognito chat and waits for gorkd, for quitting.
    func eraseAll() async {
        let ids = open; open = []
        await withTaskGroup(of: Void.self) { g in
            for id in ids { g.addTask { let _: [String: Bool]? = try? await API.send("DELETE", "api/conversations/\(id)") } }
        }
    }
    var any: Bool { !open.isEmpty }
}

@MainActor
final class ChatModel: ObservableObject {
    let bot: Bot
    weak var root: RootModel?
    @Published var conversations: [Conversation] = []
    @Published var current: Int?
    @Published var messages: [Message] = []
    /// A reply being written. Each chat has its own, so chats with the same bot don't wait for each other.
    struct LiveReply {
        /// The row it's drawn in; nil once it's saved, when its message takes that row over (`rowIDs`).
        var row: Int?
        var streaming = ""
        var live: [LiveDelegation] = []
        var tasks: [TaskCard] = []
        var shell: [ShellCard] = []
        var steps: [Step] = []
        var plan: [PlanStep] = []
        var startedAt = Date()
    }
    /// What's typed in a chat but not sent: it stays with that chat. `uploading`: files still on their way.
    struct Draft { var text = ""; var files: [FileRef] = []; var uploading = 0 }

    // All keyed by chat. A new chat has no id until its first message, so it goes by a number below zero (see `key`).
    @Published private var replies: [Int: LiveReply] = [:]
    @Published private var drafts: [Int: Draft] = [:]
    @Published private var errors: [Int: String] = [:]
    /// A follow-up written while the chat's reply is going: sent when that's done.
    @Published private var queued: [Int: Draft] = [:]
    private var unsaved = -1
    /// Where a new chat went once it got its id, for an upload that started before.
    private var became: [Int: Int] = [:]
    private var key: Int { current ?? unsaved }

    var reply: LiveReply? { replies[key] }
    var replying: Bool { reply != nil }
    func isReplying(_ chat: Int) -> Bool { replies[chat] != nil }
    var waiting: Draft? { queued[key] }
    var input: String { get { drafts[key]?.text ?? "" } set { drafts[key, default: Draft()].text = newValue } }
    var attachments: [FileRef] { get { drafts[key]?.files ?? [] } set { drafts[key, default: Draft()].files = newValue } }
    var uploading: Int { drafts[key]?.uploading ?? 0 }
    var error: String? { get { errors[key] } set { errors[key] = newValue } }

    /// Streamed text not shown yet: added to `streaming` at most every 66 ms, so a fast model doesn't relayout the chat per chunk.
    private var pendingText: [Int: String] = [:]
    private var flushing: Set<Int> = []
    private func addStreamed(_ d: String, _ chat: Int) {
        pendingText[chat, default: ""] += d
        guard flushing.insert(chat).inserted else { return }
        Task { try? await Task.sleep(for: .milliseconds(66)); flushStreamed(chat) }
    }
    private func flushStreamed(_ chat: Int) {
        flushing.remove(chat)
        if let p = pendingText.removeValue(forKey: chat) { replies[chat]?.streaming += p }
    }
    /// The row each saved reply was written in, which it keeps: a new one would have to be measured again, which blinks and moves the chat.
    private(set) var rowIDs: [Int: Int] = [:]
    /// The question being answered: the chat holds still with it at the top while the reply grows below.
    @Published private(set) var turn: Int?
    /// A helper's reply that just ended, still shown until its saved message is here.
    @Published var ending: (chat: Int, live: RootModel.HelperLive)?
    /// The bot's browser tab, shown beside the chat while it's in use.
    @Published var page: BrowserLive?
    /// The chat the page showed up in: a helper's page has the helper's conversation id, but belongs here.
    var pageChat: Int?
    /// Goes up whenever another chat is asked for, so a slow answer for the one before it is dropped.
    private var visit = 0

    init(bot: Bot) { self.bot = bot }

    /// This chat is incognito: off the lists, and erased when you leave it or quit (gorkd sweeps any we miss).
    @Published var incognito = false { didSet { Incognito.shared.set(bot.id, incognito) } }

    /// Erases the incognito chat on screen, if there is one, and leaves incognito.
    private func leaveIncognito() {
        guard incognito else { return }
        if let id = current { Incognito.shared.erase(id) }
        drafts[key] = nil; queued[key] = nil // nothing typed there may turn up, or be sent, elsewhere
        incognito = false
    }

    /// A new chat, incognito or not.
    func toggleIncognito() { let on = !incognito; newChat(); incognito = on }

    /// The chat on screen, or the one about to be. No name while that isn't known yet: "New job" would be wrong.
    var title: String {
        if incognito { return "Incognito chat" }
        guard let id = root?.pendingConversation ?? opening ?? current else { return loading ? "" : "New job" }
        return root?.titles[id] ?? conversations.first { $0.id == id }?.title ?? ""
    }

    /// False until the first load finishes: an unloaded chat isn't an empty one.
    @Published var loaded = false
    /// A saved chat being fetched.
    @Published private var opening: Int?
    /// You asked for a new chat: loading the list doesn't open the latest one over it.
    private var wantsNew = false
    var loading: Bool { root?.pendingConversation != nil || opening != nil || (!loaded && !wantsNew) }

    func load(prefer: Int? = nil) async {
        defer { loaded = true }
        let mine = visit
        opening = prefer
        do {
            conversations = try await API.get("api/bots/\(bot.id)/conversations")
            guard mine == visit else { return } // you opened or started another chat meanwhile
            if let id = prefer ?? (incognito || wantsNew ? nil : conversations.first?.id) { await open(id) }
        } catch {
            if mine == visit { opening = nil; if !Task.isCancelled { self.error = error.localizedDescription } }
        }
    }

    /// Messages come in pages of this many, newest first; older pages load as you scroll up.
    static let pageSize = 40
    @Published var hasOlder = false
    @Published var loadingOlder = false

    func open(_ id: Int) async {
        if id != current { leaveIncognito() }
        visit += 1
        let mine = visit
        opening = id
        defer { if mine == visit { opening = nil } }
        do {
            let latest: [Message] = try await API.get("api/conversations/\(id)/messages?limit=\(Self.pageSize)")
            guard mine == visit else { return }
            if let e = ending, e.chat == id, let m = latest.last(where: { $0.role == "assistant" }), !messages.contains(where: { $0.id == m.id }) { rowIDs[m.id] = e.live.row }
            ending = nil
            messages = latest
            hasOlder = messages.count == Self.pageSize
            error = nil // the chat being left (or reloaded) is done with its error; one from a reply in `id` still shows
            wantsNew = false
            let came = current != id
            if came { page = nil; turn = nil }
            if replies[id] != nil || root?.helperLive[id].map({ $0.after == nil }) == true { turn = latest.last { $0.role == "user" }?.id }
            current = id
            // A task's run reads from the top of what it found, not from its last lines.
            if came, latest.count == 2, latest[0].runPrompt != nil { scrollTarget = latest[0].id }
        } catch {
            if mine == visit { ending = nil }
            if mine == visit, !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    /// The chat was answered from another device, or by a run: show what's new. Nothing while a reply is on its way here.
    func refresh() async {
        guard let id = current, opening == nil, ending == nil, !replying, root?.helperLive[id] == nil else { return }
        let mine = visit
        guard let latest: [Message] = try? await API.get("api/conversations/\(id)/messages?limit=\(Self.pageSize)"),
              mine == visit, !replying, latest.last?.id != messages.last?.id else { return }
        await open(id)
    }

    func loadOlder() {
        guard hasOlder, !loadingOlder else { return }
        Task { await fetchOlder() }
    }

    private func fetchOlder() async {
        guard hasOlder, !loadingOlder, let id = current, let first = messages.first?.id else { return }
        loadingOlder = true
        defer { loadingOlder = false }
        guard let older: [Message] = try? await API.get("api/conversations/\(id)/messages?limit=\(Self.pageSize)&before=\(first)"), current == id else { return }
        messages.insert(contentsOf: older, at: 0)
        hasOlder = older.count == Self.pageSize
    }

    /// The message the view should scroll to (set after `reveal`).
    @Published var scrollTarget: Int?

    /// Loads older pages until message `id` is in (0: the chat's first message), then asks the view to scroll to it.
    func reveal(_ id: Int) async {
        for _ in 0..<50 where id == 0 ? hasOlder : !messages.contains(where: { $0.id == id }) && hasOlder {
            await fetchOlder()
        }
        scrollTarget = (id == 0 ? messages.first?.id : (messages.contains { $0.id == id } ? id : nil)).map { rowIDs[$0] ?? $0 }
    }

    func newChat() {
        visit += 1
        leaveIncognito()
        opening = nil
        wantsNew = true
        // Pressed again on a new chat: keep what's typed there. After one that's being sent or was used, a fresh one.
        if current != nil || replying { unsaved -= 1 }
        current = nil
        turn = nil
        ending = nil
        hasOlder = false
        messages = []
        error = nil
        page = nil
    }

    func attach(_ urls: [URL]) {
        for url in urls {
            let k = key
            drafts[k, default: Draft()].uploading += 1
            Task {
                var file: FileRef?, failed: String?
                do { file = try await API.upload(url) } catch { failed = "Couldn't attach \(url.lastPathComponent): \(error.localizedDescription)" }
                let k = became[k] ?? k
                drafts[k]?.uploading -= 1
                if let file { drafts[k]?.files.append(file) }
                if let failed { errors[k] = failed }
            }
        }
    }

    /// The chat is busy with a reply: this app's, or the Quick Bar's.
    private func busy(_ chat: Int) -> Bool { replies[chat] != nil || root?.helperLive[chat]?.quick == true }

    /// Sends what's typed, or keeps it for when the reply in progress is done.
    func send() {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || !attachments.isEmpty, uploading == 0 else { return }
        let d = Draft(text: text, files: attachments)
        drafts[key] = nil
        error = nil
        if busy(key) { queued[key] = queued[key].map { Self.join($0, d) } ?? d } else { post(d, to: key) }
    }

    /// Asks again what a reply answered.
    func retry(_ m: Message) {
        let d = Draft(text: m.content, files: m.files ?? [])
        if !busy(key) { error = nil; post(d, to: key) }
    }

    private static func join(_ a: Draft, _ b: Draft) -> Draft {
        Draft(text: [a.text, b.text].filter { !$0.isEmpty }.joined(separator: "\n"), files: a.files + b.files, uploading: b.uploading)
    }

    /// Puts a message that didn't go back in the chat's box, ahead of anything typed since.
    private func giveBack(_ d: Draft, _ chat: Int) { drafts[chat] = Self.join(d, drafts[chat] ?? Draft()) }

    func unqueue() { if let d = queued.removeValue(forKey: key) { giveBack(d, key) } }

    /// The chat's reply is over: send the follow-up that waited for it.
    func sendQueued(_ chat: Int) {
        guard !busy(chat), let d = queued.removeValue(forKey: chat) else { return }
        post(d, to: chat)
    }

    /// Sends `d` to a chat and follows the reply. `key` below zero: a new chat, made here.
    private func post(_ d: Draft, to key: Int) {
        let row = RootModel.newRow()
        replies[key] = LiveReply(row: row)
        // A helper is still writing here: its reply stays under its own question, above this one.
        if key == current, let h = root?.helperLive[key], h.after == nil {
            root?.helperLive[key]?.after = messages.last?.id
            root?.helperLive[key]?.held = h.message
        }
        let mine = visit, secret = incognito && key == self.key // a waiting message goes out whatever is on screen
        let name = String((d.text.isEmpty ? d.files.map(\.name).joined(separator: ", ") : d.text).prefix(60))
        var delivered = false, answer: Message?, failed: String?
        Task {
            var chat = key
            defer {
                let live = replies[chat]?.live ?? []
                pendingText[chat] = nil
                replies[chat] = nil
                root?.unfollow(live)
                root?.chatRuns[chat] = nil
                if let answer, answer.stopped != true, !secret { root?.answered(bot, chat, name, answer.content) }
                else if delivered, let failed, !secret { root?.answered(bot, chat, name, failed) }
                sendQueued(chat)
            }
            do {
                if key < 0 {
                    let c: Conversation = try await API.send("POST", "api/bots/\(bot.id)/conversations", body: ["incognito": secret])
                    if secret { Incognito.shared.opened(c.id) }
                    if mine != visit, secret { return Incognito.shared.erase(c.id) } // left before it began
                    chat = c.id
                    became[key] = chat
                    replies[chat] = replies.removeValue(forKey: key)
                    drafts[chat] = drafts.removeValue(forKey: key)
                    queued[chat] = queued.removeValue(forKey: key)
                    if !secret { conversations.insert(Conversation(id: chat, bot_id: bot.id, title: name, created_at: c.created_at), at: 0) }
                    if mine == visit { current = chat; wantsNew = false }
                    root?.chatsTick += 1
                }
                if !secret { root?.chatRuns[chat] = .init(task: name, bot: bot.id, startedAt: Date()) }
                // Only the chat on screen takes the messages: another one may be open by now.
                @MainActor func add(_ m: Message) { if current == chat, !messages.contains(where: { $0.id == m.id }) { messages.append(m) } }
                for try await event in API.chat(conversation: chat, content: d.text, files: d.files) {
                    if let m = event.user { delivered = true; add(m); if current == chat { turn = m.id } }
                    if let t = event.delta {
                        addStreamed(t, chat)
                        if root?.chatRuns[chat]?.text.isEmpty == true { root?.chatRuns[chat]?.text = t } // enough to say "Writing…"
                    } else { flushStreamed(chat) } // anything else shows the text before it first
                    if let h = event.delegate {
                        replies[chat]?.live.removeAll { $0.id == h.id }
                        replies[chat]?.live.append(h)
                    }
                    let helpers = root?.follow(event, replies[chat]?.live ?? []) ?? false
                    if let r = event.rewind { pendingText[chat] = nil; replies[chat]?.streaming = r }
                    if let card = event.task { replies[chat]?.tasks.append(card) }
                    if let st = event.step, !helpers {
                        if let i = replies[chat]?.steps.firstIndex(where: { $0.id == st.id }) { replies[chat]?.steps[i] = st } else { replies[chat]?.steps.append(st) }
                        root?.chatRuns[chat]?.add(st)
                    }
                    if let b = event.browser { showPage(b, chat) }
                    if let p = event.plan { replies[chat]?.plan = p }
                    if let card = event.shell {
                        if let i = replies[chat]?.shell.firstIndex(where: { $0.id == card.id }) { replies[chat]?.shell[i] = card } else { replies[chat]?.shell.append(card) }
                    }
                    if let m = event.done {
                        answer = m
                        rowIDs[m.id] = row
                        add(m)
                        root?.unfollow(replies[chat]?.live ?? [])
                        replies[chat] = LiveReply(row: nil, startedAt: replies[chat]?.startedAt ?? Date())
                    }
                    if let e = event.error { failed = e; errors[chat] = e }
                }
                root?.chatsTick += 1
            } catch {
                if delivered {
                    // The message reached gorkd, which keeps working without us. Show whatever it has saved.
                    guard chat == current else { return }
                    await open(chat)
                    if current == chat, messages.last?.role != "assistant" {
                        errors[chat] = "Lost the connection to gorkd. Gork keeps working; reopen this chat in a bit to see the reply."
                    }
                } else {
                    errors[chat] = error.localizedDescription
                    giveBack(d, chat)
                }
            }
        }
    }

    /// A bot's tab moved. Only the browser window shows pictures, and it fetches its own while it's open:
    /// a chat keeps no screenshot (a 2x one decodes to ~17 MB).
    private func showPage(_ b: BrowserLive, _ chat: Int) {
        page = b
        pageChat = chat
        BrowserViewer.shared.show(b, nil)
    }

    /// Stops a chat's reply (model call, running command, pending OK), the one on screen unless told. gorkd saves what's
    /// done so far. A follow-up that was waiting goes back in the box: you may not want it now.
    func stop(_ chat: Int? = nil) {
        guard let id = chat ?? current else { return }
        if let d = queued.removeValue(forKey: id) { giveBack(d, id) }
        Task {
            do {
                let _: [String: Bool] = try await API.send("POST", "api/conversations/\(id)/stop")
            } catch {
                errors[id] = error.localizedDescription
            }
        }
    }

    /// A chat was deleted: forget it, and leave it if it's the one open.
    func forget(_ id: Int) {
        conversations.removeAll { $0.id == id }
        queued[id] = nil
        if current == id { newChat() }
        drafts[id] = nil
    }
}

struct ChatView: View {
    let bot: Bot
    @EnvironmentObject private var root: RootModel
    @EnvironmentObject private var helpers: HelperStore
    @Environment(\.theme) private var t
    @ObservedObject var model: ChatModel
    @Environment(\.openWindow) private var openWindow
    private static var sentArg = false

    /// The Quick Bar is getting a reply in this chat: Stop stops that one.
    private var quickReply: Bool { !model.replying && model.current.flatMap { helpers.live[$0] }?.quick == true }

    /// Another bot's hand-off, a task run or the Quick Bar getting a reply in this chat.
    private var helper: RootModel.HelperLive? {
        guard let cur = model.current else { return nil }
        return helpers.live[cur] ?? (model.ending?.chat == cur ? model.ending?.live : nil)
    }

    /// The chat's messages with the replies in progress among them: a helper's under the question it answers, ours last.
    private var rows: [ChatRow] {
        // Only the last reply can be asked again, and not a task's run: that has Run now.
        let last = model.messages.last
        let asked = last?.role == "assistant" ? model.messages.dropLast().last { $0.role == "user" && $0.runPrompt == nil } : nil
        // What each reply answered, for asking it again with another skill.
        var question: Message?
        var out = model.messages.map { m in
            if m.role == "user" { question = m.runPrompt == nil ? m : nil }
            return ChatRow(id: model.rowIDs[m.id] ?? m.id, bot: bot, message: m, retry: m.id == last?.id ? asked : nil, asked: bot.isMaster && m.delegations?.isEmpty == false ? question : nil)
        }
        let waiting = root.waiting(bot.id)
        if let h = helper {
            let at = h.after.flatMap { a in model.messages.firstIndex { $0.id == a } }.map { $0 + 1 } ?? out.count
            out.insert(ChatRow(id: h.row, bot: bot, message: h.message, live: true, waiting: waiting, startedAt: h.startedAt), at: at)
        }
        if let r = model.reply, let row = r.row {
            let m = Message(id: row, role: "assistant", content: r.streaming, tasks: r.tasks, shell: r.shell, steps: r.steps, plan: r.plan)
            out.append(ChatRow(id: row, bot: bot, message: m, live: true, waiting: waiting, startedAt: r.startedAt))
        }
        return out
    }

    /// Where the question being answered starts in the chat, the chat's visible height, and the question already scrolled to.
    @State private var turnTop: CGFloat = 0
    @State private var viewport: CGFloat = 0
    @State private var placed: Int?

    /// Questions and OKs Gork is stopped on here.
    private var asks: Int { approvalsHere.count + (model.reply?.shell ?? []).filter { $0.status == "pending" }.count }

    /// Approvals this chat shows inline: its own (when it isn't streaming them itself) and those of the chats it handed work to.
    private var approvalsHere: [Approval] {
        guard let cur = model.current else { return [] }
        let theirs = Set(((model.reply?.live ?? []) + (helpers.live[cur]?.handoffs ?? [])).map(\.conversation_id) + (job?.helpers ?? []).map(\.id))
        return root.approvals.filter { a in a.conversation_id == cur ? !model.replying : theirs.contains(a.conversation_id) }
    }

    /// The open job as the Jobs list has it.
    private var job: Conversation? { model.current.flatMap { root.known[$0] } }
    /// Being worked on: here, or by a run or another device.
    private var busy: Bool { model.replying || helper != nil || model.current.map(root.running) == true || job?.state == "working" }
    /// The skill Gork put on it last, as in the Jobs list; Gork while it's done it all itself.
    private var skill: Bot {
        let now = model.reply?.live.last?.bot ?? helper?.handoffs.last?.bot
        let before = model.messages.last(where: { $0.delegations?.isEmpty == false })?.delegations?.last?.bot
        return (now ?? before).flatMap(root.bot) ?? bot
    }
    /// Its checklist: as it stands while it's working, else the last one it kept.
    private var plan: [PlanStep] {
        let now = model.reply?.plan ?? (busy ? job?.plan : nil) ?? []
        return now.isEmpty ? model.messages.last(where: { $0.plan?.isEmpty == false })?.plan ?? [] : now
    }

    /// Under the job's name: "Step 2 of 4, waiting for you", "Started 9:58 AM, working", "Started 9:58 AM".
    private var status: String {
        let now = asks > 0 ? "waiting for you" : busy ? "working" : ""
        if !now.isEmpty, let at = plan.firstIndex(where: { $0.status != "done" }) { return "Step \(at + 1) of \(plan.count), \(now)" }
        let created = job?.created_at ?? model.conversations.first(where: { $0.id == model.current })?.created_at
        let from: String? = if let task = job?.task { "Started by “\(task.title)”" }
            else if let d = created.flatMap({ Message.utc.date(from: $0) }) { "Started \(Calendar.current.isDateInToday(d) ? d.formatted(date: .omitted, time: .shortened) : friendlyTime(d))" }
            else { nil }
        guard let from else { return now.prefix(1).uppercased() + now.dropFirst() }
        return now.isEmpty ? from : "\(from), \(now)"
    }

    @State private var width: CGFloat = 0
    /// The job's sheet stays beside the chat when there's room; narrower, it opens over it.
    @AppStorage("jobSheet") private var showsSheet = true
    @State private var sheetOver = false
    private var roomy: Bool { width >= 860 }
    private var started: Bool { !model.messages.isEmpty || model.replying }

    private var sheet: some View {
        let cards = model.messages.flatMap { $0.shell ?? [] } + (model.reply?.shell ?? [])
        var files: [FileRef] = []
        for f in model.messages.flatMap({ $0.files ?? [] }) where !files.contains(where: { $0.url == f.url }) { files.append(f) }
        return JobSheet(plan: plan, waiting: asks > 0, cards: cards, files: files, skill: skill, chat: bot,
                        asked: bot.isMaster && !busy ? model.messages.last { $0.role == "user" && $0.runPrompt == nil } : nil)
    }

    var body: some View {
        HStack(spacing: 0) {
        VStack(spacing: 0) {
            header
            if model.incognito {
                Label("Incognito: this chat isn't saved, and it's erased when you close it.", systemImage: "eye.slash")
                    .font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted)
                    .frame(maxWidth: .infinity).padding(.vertical, 8)
            }
            // An empty chat sits at the top; the scroll view below is pinned to the bottom for replies.
            if model.loading && model.messages.isEmpty && !model.replying {
                Spinner().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if model.messages.isEmpty && !model.replying && model.error == nil && model.current.flatMap({ helpers.live[$0] }) == nil && !(bot.isMaster && !root.liveRuns.isEmpty) {
                EmptyChat(bot: bot).frame(maxHeight: .infinity, alignment: .top)
            } else {
            ScrollViewReader { proxy in
                ScrollView {
                    // Not lazy: a lazy stack pinned to the bottom draws blank until it has measured its rows. Pages keep it small.
                    VStack(alignment: .leading, spacing: 18) {
                        if model.loadingOlder { Spinner().frame(maxWidth: .infinity) }
                        // One list, so a reply keeps its row when it's saved.
                        ForEach(rows) { r in
                            r.equatable()
                                .onGeometryChange(for: CGFloat?.self) { [turn = model.turn] g in r.id == turn ? g.frame(in: .named("chat")).minY : nil } action: { y in
                                    guard let y else { return }
                                    turnTop = y
                                    guard let turn = model.turn, placed != turn else { return }
                                    placed = turn
                                    Task { proxy.scrollTo(turn, anchor: .top) } // once the room below it is laid out
                                }
                        }
                        if let r = model.reply {
                            ForEach(r.live) { d in
                                HandoffCard(botId: d.bot, task: d.task, status: d.status, conversation: d.conversation_id, stop: { model.stop() })
                                    .padding(.leading, Reply.indent)
                            }
                        }
                        // Scheduled tasks running now, handed off like a delegation: Watch opens the run's chat.
                        if bot.isMaster {
                            ForEach(root.liveRuns) { r in
                                HandoffCard(botId: r.bot, task: r.title, status: "working", conversation: r.id, heading: "Scheduled task",
                                            stop: { Task { let _: [String: Bool]? = try? await API.send("POST", "api/conversations/\(r.id)/stop") } })
                                    .padding(.leading, Reply.indent)
                            }
                        }
                        // What the Quick Bar's reply handed on.
                        if !model.replying, let h = helper {
                            ForEach(h.handoffs) { d in
                                HandoffCard(botId: d.bot, task: d.task, status: d.status, conversation: d.conversation_id, stop: { model.stop() })
                                    .padding(.leading, Reply.indent)
                            }
                        }
                        // A run this chat isn't streaming itself (a scheduled task, a handoff) waiting on your OK: ask here too.
                        if model.current != nil {
                            ForEach(approvalsHere) { a in AskCard(ask: a).padding(.leading, Reply.indent) }
                        }
                        if let error = model.error {
                            Label(error, systemImage: "exclamationmark.triangle")
                                .font(.ui(size: TextSize.label))
                                .textSelection(.enabled)
                                .foregroundStyle(t.attentionText)
                                .padding(.leading, Reply.indent)
                        }
                        Color.clear.frame(height: 17).id("bottom") // the space under the last message: scrolling here is the very bottom
                    }
                    .padding(.horizontal, 24).padding(.top, 20)
                    .coordinateSpace(.named("chat"))
                    // Room for the question to sit at the top: the reply fills it, and nothing moves as it grows.
                    .frame(minHeight: model.turn == nil ? nil : turnTop + viewport - 12, alignment: .top)
                    .frame(maxWidth: Reply.column + 48) // the column and its side padding
                    .frame(maxWidth: .infinity)
                }
                .thinScrollbar() // drawn over the edge: a scroller gutter would shift messages off the composer's edges
                // Open at the latest message. While a reply is written the chat holds still, so you can read it as it comes.
                .defaultScrollAnchor(.bottom)
                .defaultScrollAnchor(model.turn == nil ? .bottom : .top, for: .sizeChanges)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { viewport = $0 }
                .onChange(of: model.current) { if model.turn == nil { proxy.scrollTo("bottom", anchor: .bottom) } }
                .onChange(of: model.messages.last?.id) { if model.turn == nil { proxy.scrollTo("bottom", anchor: .bottom) } } // new messages, not older pages
                .onChange(of: model.turn) { if model.turn == nil { placed = nil } } // so a chat you come back to mid-reply is placed again
                // Something that needs you may be below the fold: bring it into view.
                .onChange(of: asks) { old, new in if new > old { proxy.scrollTo("bottom") } }
                .onChange(of: model.error) { if model.error != nil { proxy.scrollTo("bottom") } }
                .onChange(of: model.scrollTarget, initial: true) {
                    guard let id = model.scrollTarget else { return }
                    model.scrollTarget = nil
                    // After the bottom-pinning of the newly opened chat has run.
                    Task { try? await Task.sleep(for: .milliseconds(150)); withAnimation { proxy.scrollTo(id, anchor: .top) } }
                }
                // Near the top: fetch the page before. Older messages go in above; the bottom anchor keeps your place.
                .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y < 300 } action: { _, near in if near { model.loadOlder() } }
                // With no reply to read, anything that grows the chat keeps it at the bottom, if it was there before it grew: scrolled up to read, it stays put. The anchor above doesn't always hold on its own.
                .onScrollGeometryChange(for: ChatGeometry.self) { g in
                    ChatGeometry(height: g.contentSize.height, gap: g.contentSize.height - g.contentOffset.y - g.containerSize.height)
                } action: { old, new in
                    if model.turn == nil, new.height > old.height, old.gap < 80 { proxy.scrollTo("bottom", anchor: .bottom) }
                }
            }
            }
            let quick = quickReply
            VStack(alignment: .leading, spacing: 10) {
                if bot.isMaster && model.messages.isEmpty && !model.replying && !quick && !model.loading {
                    HStack(spacing: 8) {
                        ForEach(["Summarize my inbox", "Plan my week", "Book a table for Friday"], id: \.self) { s in
                            Button(s) { model.input = s; model.send() }.buttonStyle(ChipButton())
                        }
                    }
                }
                if let w = model.waiting {
                    HStack(spacing: 8) {
                        Image(systemName: "clock").foregroundStyle(t.muted)
                        Text("Sends when Gork finishes:").foregroundStyle(t.muted).fixedSize()
                        Text(w.text.isEmpty ? w.files.map(\.name).joined(separator: ", ") : w.text).lineLimit(1).help(w.text)
                        Spacer(minLength: 0)
                        Button(action: model.unqueue) { Image(systemName: "pencil") }
                            .buttonStyle(IconButton(size: 22)).help("Put it back in the box").accessibilityLabel("Put the waiting message back in the box")
                    }
                    .font(.ui(size: TextSize.meta)).padding(.horizontal, 12)
                }
                Composer(placeholder: started ? "Reply, or change what this job should do" : bot.isMaster ? "What do you need? Type @ to choose a skill…" : "What do you need?", skills: bot.isMaster ? root.skills : [], text: $model.input, files: $model.attachments, uploading: model.uploading, attach: model.attach, busy: model.replying || quick, history: model.messages.filter { $0.role == "user" }.map(\.content), send: model.send, stop: { model.stop() })
            }
            .padding(.horizontal, 24).padding(.bottom, 16).padding(.top, 4)
            .frame(maxWidth: Reply.column + 48)
            .frame(maxWidth: .infinity)
        }
        if roomy, showsSheet, started {
            ScrollView { sheet.padding(18) }.thinScrollbar()
                .frame(width: 280)
                .overlay(alignment: .leading) { Rectangle().fill(t.line).frame(width: 1) }
        }
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onChange(of: root.chatsTick) { Task { await model.refresh() } }
        // Which chat is on screen, for the Jobs list.
        .onChange(of: model.current, initial: true) { root.openChat = model.current }
        .task {
            model.root = root
            // Coming back to a chat mid-reply keeps it as it is; otherwise load the latest.
            if !model.replying || root.pendingConversation != nil {
                await model.load(prefer: root.pendingConversation)
            }
            root.pendingConversation = nil
            if let m = root.pendingMessage { root.pendingMessage = nil; await model.reveal(m) }
            // `Gork -send "text"` sends a message on open (for screenshots); argument-domain only, never saved.
            if !Self.sentArg, let text = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)["send"] as? String {
                Self.sentArg = true
                model.newChat()
                model.input = text
                model.send()
            }
        }
        // A helper started here: show its question. It finished: show its saved reply, in the row it was written in.
        .onChange(of: HelperHere(chat: model.current, live: model.current.flatMap { helpers.live[$0] })) { old, new in
            guard let id = new.chat, old.chat == id, (old.live == nil) != (new.live == nil) else { return }
            if let h = old.live { model.ending = (id, h) }
            Task { await model.open(id) }
        }
        .onChange(of: root.pendingConversation) {
            guard let id = root.pendingConversation, root.route == .chat(bot.id) else { return }
            root.pendingConversation = nil
            let message = root.pendingMessage
            root.pendingMessage = nil
            Task {
                await model.load(prefer: id)
                if let message { await model.reveal(message) }
            }
        }
    }

    /// Above the chat: the skill on the job, its name, how it stands, then what you can do with it.
    private var header: some View {
        HStack(spacing: 8) {
            SkillIcon(bot: skill, size: 34).help(skill.isMaster ? "" : "This job uses the \(skill.name) skill")
            VStack(alignment: .leading, spacing: 0) {
                Text(model.title).font(.ui(size: TextSize.subhead, weight: .semibold)).lineLimit(1).help(model.title)
                Text(status).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
            }
            .padding(.leading, 4)
            .accessibilityElement(children: .combine)
            if root.bot(bot.id)?.auto_mode == true {
                HStack(spacing: 3) {
                    Image(systemName: "bolt.fill").font(.ui(size: TextSize.glyph, weight: .bold))
                    Text("Auto").font(.ui(size: TextSize.meta, weight: .semibold))
                }
                .frame(height: 22)
                .padding(.horizontal, 7)
                .background(Theme.attention.opacity(0.12), in: Capsule())
                .foregroundStyle(t.attentionText)
                .fixedSize()
                .help("Auto mode: runs commands without asking. Change it on this skill's page.")
            }
            // Empty header drags the window, like a title bar.
            Color.clear.frame(minWidth: 8, maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle()).gesture(WindowDragGesture())
            // There while this job has a page open; the menu opens the browser any time.
            if let page = chatPage {
                Button { browser(page) } label: { HStack(spacing: 6) { Image(systemName: "globe"); Text("Browser"); if model.replying { PulseDot() } } }
                    .buttonStyle(SecondaryButton(height: 30)).fixedSize()
            }
            if busy, model.current != nil {
                Button { model.stop() } label: { Label("Stop", systemImage: "stop") }.buttonStyle(SecondaryButton(height: 30)).fixedSize().help("Stop this job")
            }
            if started {
                Button { if roomy { showsSheet.toggle() } else { sheetOver = true } } label: { Image(systemName: "sidebar.right").font(.system(size: 14, weight: .medium)) }
                    .buttonStyle(IconButton(size: 30))
                    .help(roomy && showsSheet ? "Hide the plan, files and skill" : "Plan, files and skill").accessibilityLabel("About this job")
                    .popover(isPresented: $sheetOver, arrowEdge: .bottom) {
                        ScrollView { sheet.padding(18) }.frame(width: 300).frame(maxHeight: 480).background(t.card)
                            .foregroundStyle(t.ink).environment(\.theme, t).environmentObject(root)
                    }
            }
            Menu {
                Button(model.incognito ? "Close incognito chat" : "Incognito chat", action: model.toggleIncognito).disabled(model.replying)
                Button("Browser") { browser(chatPage) }
                Divider()
                Button(bot.isMaster ? "Edit Gork" : "Edit the \(bot.name) skill") { root.edit(bot) }
            } label: {
                Image(systemName: "ellipsis").font(.ui(size: TextSize.body, weight: .semibold))
            }
            .menuStyle(.button)
            .buttonStyle(IconButton(size: 30))
            .menuIndicator(.hidden)
            .fixedSize()
            .help("Incognito, browser, edit")
            .accessibilityLabel("Job menu")
            .pointerCursor()
        }
        .padding(.leading, 20).padding(.trailing, 12)
        .frame(height: 60)
        .overlay(alignment: .bottom) { Rectangle().fill(t.line).frame(height: 1) }
    }

    /// The browser tab this job has open.
    private var chatPage: BrowserLive? { model.pageChat == model.current ? model.page : nil }
    private func browser(_ page: BrowserLive?) {
        if let page { BrowserViewer.shared.show(page, nil) }
        Task { await BrowserViewer.shared.loadTabs(prefer: page?.conversation_id) }
        openWindow(id: "browser")
    }
}

/// Beside a job: its plan, what it paid or wants to, its files, the skill on it and the commands it ran, from the messages loaded so far.
private struct JobSheet: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let plan: [PlanStep]
    let waiting: Bool
    let cards: [ShellCard]
    let files: [FileRef]
    let skill: Bot
    let chat: Bot
    /// What to ask again with another skill; nil while that isn't on offer.
    let asked: Message?
    @State private var switching = false

    var body: some View {
        let money = cards.filter { $0.kind == "payment" && ["pending", "running", "done"].contains($0.status) }
        let ran = cards.filter { $0.kind == nil && $0.status != "pending" }
        VStack(alignment: .leading, spacing: 24) {
            if !plan.isEmpty {
                part("Plan") { ForEach(Array(plan.enumerated()), id: \.offset) { _, s in step(s) } }
            }
            if !money.isEmpty {
                part("Money") {
                    ForEach(money) { c in
                        VStack(alignment: .leading, spacing: 0) {
                            Text(c.command.split(separator: "\n").first.map(String.init) ?? c.command).font(.ui(size: TextSize.label, weight: .medium)).lineLimit(3)
                            Text(c.status == "done" ? c.output ?? "Done" : c.status == "pending" ? "Waiting for you" : "Paying…")
                                .font(.ui(size: TextSize.meta)).foregroundStyle(c.status == "pending" ? t.attentionText : t.muted).lineLimit(2)
                        }
                    }
                }
            }
            if !files.isEmpty {
                part("Files") {
                    ForEach(files, id: \.url) { f in
                        Button { if let u = API.fileURL(f) { NSWorkspace.shared.open(u) } } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "doc").font(.system(size: 13)).foregroundStyle(t.muted).frame(width: 16)
                                Text(f.name).font(.ui(size: TextSize.label)).foregroundStyle(t.link).lineLimit(1).truncationMode(.middle)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).pointerCursor().help("Open \(f.name)")
                    }
                }
            }
            part("Skill") {
                HStack(spacing: 10) {
                    SkillIcon(bot: skill)
                    Text(skill.isMaster ? "None, just Gork" : skill.name).font(.ui(size: TextSize.label, weight: .medium)).lineLimit(1)
                    Spacer(minLength: 0)
                    if let asked {
                        Button("Change") { switching = true }.buttonStyle(SecondaryButton(height: 28)).help("Ask again with a different skill")
                            .popover(isPresented: $switching, arrowEdge: .bottom) {
                                SkillSwitch(used: skill.isMaster ? nil : skill, asked: asked, chat: chat, open: $switching).environment(\.theme, t).environmentObject(root)
                            }
                    }
                }
            }
            if !ran.isEmpty {
                part("What it ran") {
                    ForEach(ran.suffix(20)) { c in
                        let ok = c.status == "done" && c.exit_code == 0
                        HStack(spacing: 8) {
                            Image(systemName: ok ? "checkmark" : c.status == "running" ? "ellipsis" : "xmark").font(.system(size: 10, weight: .bold))
                                .foregroundStyle(ok ? t.okText : t.muted).frame(width: 14).accessibilityLabel(ok ? "Done" : c.status == "running" ? "Running" : "Didn't finish")
                            Text(c.command.split(separator: "\n").first.map(String.init) ?? c.command).font(.code(size: TextSize.meta)).lineLimit(1).truncationMode(.tail)
                        }
                        .help(c.command)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func part<C: View>(_ title: String, @ViewBuilder _ content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            Text(title).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted).accessibilityAddTraits(.isHeader)
            content()
        }
    }

    private func step(_ s: PlanStep) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 9) {
            Group {
                switch s.status {
                case "done": Image(systemName: "checkmark").fontWeight(.bold).foregroundStyle(t.okText)
                case "doing": Image(systemName: "circle.fill").foregroundStyle(waiting ? Theme.attention : Theme.ok)
                default: Image(systemName: "circle").foregroundStyle(t.muted)
                }
            }
            .font(.system(size: 11)).frame(width: 14)
            Text(s.title).font(.ui(size: TextSize.label, weight: s.status == "doing" ? .semibold : .regular)).foregroundStyle(s.status == "pending" ? t.muted : t.ink)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(s.title), \(s.status == "done" ? "done" : s.status == "doing" ? "now" : "to do")")
    }
}

private struct EmptyChat: View {
    @Environment(\.theme) private var t
    let bot: Bot
    var body: some View {
        VStack(spacing: 14) {
            AvatarView(size: 128, botId: bot.id)
            Text("Hi, I'm Gork.").font(.ui(size: TextSize.display, weight: .bold)).tracking(-0.5)
            Text(bot.isMaster ? "Tell me what you need in plain words. I'll pick the right skill." : "Tell me what you need. I'll use the \(bot.name) skill.")
                .font(.ui(size: TextSize.lead))
                .foregroundStyle(t.muted)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 72)
    }
}

private struct HelperHere: Equatable { let chat: Int?; let live: RootModel.HelperLive? }

/// One message, saved or being written. Equatable, so a streaming reply doesn't rebuild the others on every update.
private struct ChatRow: View, Equatable, Identifiable {
    let id: Int
    let bot: Bot
    let message: Message
    var live = false
    var waiting = false
    var startedAt: Date? = nil
    var retry: Message? = nil
    var asked: Message? = nil
    var body: some View {
        let m = message
        if let p = m.runPrompt { RunPrompt(text: p) } else {
            MessageRow(bot: bot, role: m.role, text: m.content, files: m.files ?? [], delegations: m.delegations ?? [], tasks: m.tasks ?? [], shell: m.shell ?? [], steps: m.steps ?? [], plan: m.plan ?? [], stopped: m.stopped ?? false, working: live, waiting: waiting, startedAt: startedAt, time: live ? nil : m.time, retry: retry, asked: asked)
        }
    }
}

/// What a scheduled run was told, folded: you come for what it found.
private struct RunPrompt: View {
    @Environment(\.theme) private var t
    let text: String
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(Motion.hover) { open.toggle() } } label: {
                HStack(spacing: 6) {
                    Image(systemName: open ? "chevron.down" : "chevron.right").font(.system(size: 10, weight: .semibold))
                    Text("What this repeat was told").font(.ui(size: TextSize.meta, weight: .medium))
                }
                .foregroundStyle(t.muted).contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerCursor()
            .accessibilityValue(open ? "Expanded" : "Collapsed")
            if open {
                Text(text).font(.ui(size: TextSize.label)).lineSpacing(3).textSelection(.enabled)
                    .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                    .background(t.selected, in: RoundedRectangle(cornerRadius: 12))
            }
        }
        .padding(.leading, Reply.indent)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Copy, and on the last reply Try again. They show while the pointer is on the reply; VoiceOver always finds them.
private struct ReplyActions: View {
    @EnvironmentObject private var root: RootModel
    let bot: Bot
    let text: String
    let retry: Message?
    let shown: Bool
    @State private var copied = false

    var body: some View {
        HStack(spacing: 2) {
            if !text.isEmpty {
                Button {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(text, forType: .string)
                    copied = true
                    Task { try? await Task.sleep(for: .seconds(1.5)); copied = false }
                } label: { Image(systemName: copied ? "checkmark" : "doc.on.doc").font(.system(size: 11)) }
                    .help("Copy").accessibilityLabel("Copy reply")
            }
            if let retry {
                Button { root.chat(for: bot).retry(retry) } label: { Image(systemName: "arrow.clockwise").font(.system(size: 11)) }
                    .help("Ask this again").accessibilityLabel("Ask this again")
            }
        }
        .buttonStyle(IconButton(size: 20))
        .opacity(shown || copied ? 1 : 0)
    }
}

private struct MessageRow: View {
    @Environment(\.theme) private var t
    let bot: Bot
    let role: String
    let text: String
    var files: [FileRef] = []
    var delegations: [Delegation] = []
    var tasks: [TaskCard] = []
    var shell: [ShellCard] = []
    var steps: [Step] = []
    var plan: [PlanStep] = []
    var stopped = false
    var working = false
    /// Stopped on a yes or no from the user: the avatar rests instead of working.
    var waiting = false
    var startedAt: Date? = nil // set while the reply is live
    var time: String? = nil // shown beside the name; nil while the reply is live
    var retry: Message? = nil // the message to send again, on a reply that offers it
    var asked: Message? = nil // the question behind a reply that used a skill
    @State private var hovered = false

    private enum Piece { case text(String), card(ShellCard), done([ShellCard]) }

    /// The reply's text cut at each card's offset, with the cards in between.
    private var pieces: [Piece] {
        let utf16 = text.utf16
        var out: [Piece] = [], from = 0
        func add(_ to: Int) {
            guard to > from, let a = utf16.index(utf16.startIndex, offsetBy: from, limitedBy: utf16.endIndex),
                  let b = utf16.index(utf16.startIndex, offsetBy: to, limitedBy: utf16.endIndex) else { return }
            let s = String(text[a..<b]).trimmingCharacters(in: .whitespacesAndNewlines)
            if !s.isEmpty { out.append(.text(s)) }
            from = to
        }
        for c in shell.sorted(by: { ($0.at ?? .max) < ($1.at ?? .max) }) {
            add(min(c.at ?? utf16.count, utf16.count))
            // Finished ones in a row fold into one list; one waiting for an OK or still running shows in full.
            if c.status == "pending" || c.status == "running" { out.append(.card(c)) }
            else if case .done(let run)? = out.last { out[out.count - 1] = .done(run + [c]) }
            else { out.append(.done([c])) }
        }
        add(utf16.count)
        return out
    }

    var body: some View {
        let mine = role == "user"
        HStack(alignment: .top, spacing: Reply.gap) {
            if mine {
                Image(systemName: "person.fill").font(.system(size: 13)).foregroundStyle(t.muted)
                    .frame(width: Reply.face, height: Reply.face).background(t.selected, in: RoundedRectangle(cornerRadius: 7)).accessibilityHidden(true)
            } else {
                AvatarView(size: Reply.face, working: working && !waiting, waiting: waiting, idle: false, botId: bot.id)
            }
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 8) {
                    Text(mine ? "You" : "Gork").font(.ui(size: TextSize.label, weight: .semibold))
                    if let time { Text(time).font(.ui(size: TextSize.meta)).monospacedDigit().foregroundStyle(t.muted) }
                    if !mine, startedAt == nil { ReplyActions(bot: bot, text: text, retry: retry, shown: hovered) }
                }
                .frame(minHeight: Reply.face)
                if mine { said } else { reply }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .contentShape(Rectangle())
        .onHover { hovered = $0 }
    }

    /// What you wrote, and the files with it.
    private var said: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !text.isEmpty { Text(text).font(.ui(size: TextSize.label)).lineSpacing(3).textSelection(.enabled).fixedSize(horizontal: false, vertical: true) }
            ForEach(files, id: \.url) { f in
                FileChip(file: f).tappable { if let u = API.fileURL(f) { NSWorkspace.shared.open(u) } }.pointerCursor()
            }
        }
    }

    private var reply: some View {
        VStack(alignment: .leading, spacing: 10) {
            if !plan.isEmpty { PlanView(plan: plan) }
            if !steps.isEmpty { StepsView(steps: steps, live: working) }
            // Text and call cards in the order they happened: the text after a call shows below its card.
            ForEach(Array(pieces.enumerated()), id: \.offset) { _, p in
                switch p {
                case .text(let s): MarkdownText(text: working ? MarkdownBlock.settled(s) : s)
                case .card(let c): ShellCardView(card: c)
                case .done(let cs): CommandList(cards: cs)
                }
            }
            let photos = files.filter { $0.url.hasPrefix("/api/photos/") }
            if !photos.isEmpty { PhotoGrid(photos: photos) }
            // Files a tool made (a converted picture, a PDF, a zip…): open like an attachment.
            ForEach(files.filter { !$0.url.hasPrefix("/api/photos/") }, id: \.url) { f in
                FileChip(file: f).tappable { if let u = API.fileURL(f) { NSWorkspace.shared.open(u) } }.pointerCursor()
            }
            ForEach(delegations) { d in
                HandoffCard(botId: d.bot, task: d.task, status: d.result.hasPrefix("Error") ? "error" : "done", conversation: d.conversation_id)
            }
            if startedAt == nil, let asked, let d = delegations.first { UsedSkill(skill: d.bot, asked: asked, chat: bot) }
            ForEach(tasks) { TaskChip(card: $0) }
            if let startedAt {
                ActivityLine(since: startedAt, phase: !text.isEmpty ? "Writing" : steps.contains { $0.status == "running" } ? "Working" : "Thinking")
            }
            if stopped {
                Label("Stopped", systemImage: "stop.circle").font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted)
            }
        }
    }
}

/// Photos a bot found in Immich (gorkd serves them at /api/photos/:id): square thumbnails; click for a bigger one.
private struct PhotoGrid: View {
    @Environment(\.theme) private var t
    let photos: [FileRef]

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 6), count: 4), spacing: 6) {
            ForEach(photos, id: \.url) { p in
                Color.clear.aspectRatio(1, contentMode: .fit)
                    .overlay { AsyncImage(url: API.fileURL(p)) { $0.resizable().scaledToFill() } placeholder: { t.soft } }
                    .clipShape(RoundedRectangle(cornerRadius: Radius.md))
                    .contentShape(RoundedRectangle(cornerRadius: Radius.md))
                    .tappable { if let u = API.fileURL(FileRef(name: p.name, url: p.url + "?size=preview", size: p.size)) { NSWorkspace.shared.open(u) } }
                    .pointerCursor()
                    .help(p.name)
                    .accessibilityLabel(p.name)
            }
        }
        .frame(maxWidth: Reply.cardWidth)
        .padding(.top, 4)
    }
}

/// Gork using a skill: which one, on what, and its latest steps while it works.
/// Click it to see everything it did; Stop stops the work.
private struct HandoffCard: View {
    @EnvironmentObject private var root: RootModel
    @EnvironmentObject private var helpers: HelperStore
    @Environment(\.theme) private var t
    let botId: String
    let task: String
    let status: String
    let conversation: Int
    var heading: String? = nil
    var stop: (() -> Void)? = nil

    var body: some View {
        let bot = root.bot(botId), name = bot?.name ?? botId, working = status == "working"
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                if let bot { SkillIcon(bot: bot, size: 28) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(heading.map { "\($0) · \(name)" } ?? name).font(.ui(size: TextSize.label, weight: .semibold)).lineLimit(1)
                    Text(task).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
                }
                Spacer(minLength: 8)
                if working, let stop {
                    Button("Stop", action: stop).buttonStyle(SecondaryButton(height: 24)).help("Stop \(name)")
                } else if !working {
                    let failed = status == "error"
                    HStack(spacing: 4) {
                        Image(systemName: failed ? "exclamationmark" : "checkmark").font(.system(size: 10, weight: .bold))
                        Text(failed ? "Failed" : "Done").font(.ui(size: TextSize.meta))
                    }
                    .foregroundStyle(failed ? t.dangerText : t.okText)
                }
            }
            if working, let h = helpers.live[conversation] {
                StepList(steps: h.steps, writing: !h.text.isEmpty).padding(.leading, 36)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .frame(maxWidth: Reply.compact, alignment: .leading)
        .background(t.card, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(t.line))
        .contentShape(RoundedRectangle(cornerRadius: 8))
        .onTapGesture { root.open(bot: botId, conversation: conversation) }
        .pointerCursor()
        .help("See what the \(name) skill did")
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction(named: "See what the \(name) skill did") { root.open(bot: botId, conversation: conversation) }
    }
}

/// The helper's latest steps, three at most: done ones ticked green, the current one in line after them.
private struct StepList: View {
    @Environment(\.theme) private var t
    let steps: [Step]
    let writing: Bool

    var body: some View {
        // Between tool calls the bot is thinking (or writing its answer): show that as the current step.
        let busy = steps.last?.status == "running" ? steps : steps + [Step(id: "thinking-\(steps.count)", label: writing ? "Writing the answer…" : "Thinking…", status: "running")]
        VStack(alignment: .leading, spacing: 3) {
            ForEach(busy.suffix(3), id: \.id) { s in
                HStack(spacing: 6) {
                    Group {
                        switch s.status {
                        case "running": Color.clear
                        case "error": Image(systemName: "exclamationmark").foregroundStyle(t.dangerText)
                        default: Image(systemName: "checkmark").foregroundStyle(Theme.ok)
                        }
                    }
                    .font(.system(size: 9, weight: .bold)).frame(width: 12, height: 12)
                    Text(s.label).lineLimit(1)
                }
                .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .animation(.spring(duration: 0.4), value: busy.map(\.id))
    }
}

/// "Used Mail ▾" under a reply: a wrong pick is put right here, once or for every question like it.
private struct UsedSkill: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let skill: String
    let asked: Message
    let chat: Bot
    @State private var open = false

    var body: some View {
        let used = root.bot(skill)
        Button { open = true } label: {
            HStack(spacing: 6) {
                if let used { SkillIcon(bot: used, size: 18) }
                Text("Used \(used?.name ?? skill)").font(.ui(size: TextSize.meta, weight: .medium))
                Image(systemName: "chevron.down").font(.system(size: 9, weight: .semibold)).foregroundStyle(t.muted)
            }
            .padding(.horizontal, 8).frame(height: 26)
            .background(t.card, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(t.line))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
        .help("Use a different skill")
        .popover(isPresented: $open, arrowEdge: .bottom) {
            SkillSwitch(used: used, asked: asked, chat: chat, open: $open).environment(\.theme, t).environmentObject(root)
        }
    }
}

/// The menu under "Used Mail ▾". A view of its own, so each opening starts with nothing picked.
private struct SkillSwitch: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let used: Bot?
    let asked: Message
    let chat: Bot
    @Binding var open: Bool
    @State private var picked: Bot?
    @State private var remember = false
    @State private var failed: String?

    var body: some View {
        let others = root.skills.filter { $0.isOn && $0.id != used?.id }
        VStack(alignment: .leading, spacing: 2) {
            Text("Use a different skill").font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted).padding(8)
            ForEach(others) { b in
                Button { picked = b } label: {
                    HStack(spacing: 0) {
                        SkillLine(skill: b)
                        Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).opacity(picked?.id == b.id ? 1 : 0).padding(.trailing, 10)
                    }
                    .background(picked?.id == b.id ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).pointerCursor()
                .accessibilityAddTraits(picked?.id == b.id ? .isSelected : [])
            }
            if others.isEmpty { Text("No other skill is turned on.").font(.ui(size: TextSize.label)).padding(8) }
            Rectangle().fill(t.line).frame(height: 1).padding(.vertical, 6)
            Toggle("Use \(picked?.name ?? "it") for questions like this", isOn: $remember).toggleStyle(.checkbox)
                .font(.ui(size: TextSize.meta)).disabled(picked == nil).padding(.horizontal, 8)
            if let failed { Text(failed).font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText).padding(.horizontal, 8) }
            HStack {
                if let used { Button("Edit \(used.name)") { open = false; root.edit(used) }.buttonStyle(SecondaryButton(height: 28)) }
                Spacer()
                Button("Ask again\(picked.map { " with \($0.name)" } ?? "")", action: again).buttonStyle(PrimaryButton(height: 28)).disabled(picked == nil)
            }
            .padding(8)
        }
        .padding(8).frame(width: 420)
        .foregroundStyle(t.ink).background(t.card)
    }

    private func again() {
        guard let to = picked else { return }
        Task {
            if remember {
                // Kept with the other things Gork remembers, so it's listed and can be forgotten like any of them.
                let like = Mention.swap(asked.content, to: to, of: root.skills).dropFirst(to.name.count + 2).prefix(200)
                do { let _: Remembered = try await API.send("POST", "api/memory", body: ["text": "For questions like “\(like)”, use the \(to.name) skill."]) }
                catch { failed = "Couldn't remember that: \(error.localizedDescription)"; return }
            }
            open = false
            root.chat(for: chat).retry(Message(id: asked.id, role: "user", content: Mention.swap(asked.content, to: to, of: root.skills), files: asked.files))
        }
    }
    private struct Remembered: Decodable { let id: Int }
}

private struct Composer: View {
    @Environment(\.theme) private var t
    @FocusState private var focused: Bool
    let placeholder: String
    /// What an "@" offers; none in a chat that belongs to one skill.
    let skills: [Bot]
    let text: Binding<String>
    let files: Binding<[FileRef]>
    let uploading: Int
    let attach: ([URL]) -> Void
    let busy: Bool
    let history: [String] // this chat's sent messages, oldest first
    let send: () -> Void
    let stop: () -> Void
    @State private var recalled: Int? // index into history while browsing with ↑/↓

    /// ↑ on an empty box (or while browsing) recalls older messages, ↓ newer ones; otherwise arrows move the caret.
    private func recall(_ step: Int) -> KeyPress.Result {
        let browsing = recalled.map { history.indices.contains($0) && history[$0] == text.wrappedValue } ?? false
        guard browsing || (step < 0 && text.wrappedValue.isEmpty), !history.isEmpty else { return .ignored }
        let next = (browsing ? recalled! : history.count) + step
        if next >= history.count { recalled = nil; text.wrappedValue = ""; return .handled }
        recalled = max(0, next)
        text.wrappedValue = history[recalled!]
        return .handled
    }

    private func pick() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        if panel.runModal() == .OK { attach(panel.urls) }
    }

    private var suggestions: [Bot] { Mention.matches(text.wrappedValue, skills) }
    private func pick(_ b: Bot) { text.wrappedValue = Mention.complete(text.wrappedValue, b) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !suggestions.isEmpty { SkillPicker(skills: suggestions, pick: pick) }
            box
        }
    }

    private var box: some View {
        VStack(alignment: .leading, spacing: 8) {
            if !files.wrappedValue.isEmpty || uploading > 0 {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(files.wrappedValue, id: \.url) { f in
                            FileChip(file: f) { files.wrappedValue.removeAll { $0.url == f.url } }
                        }
                        if uploading > 0 { Spinner().padding(.horizontal, 6) }
                    }
                }
            }
            row
        }
        // 48pt at one line; it grows as the text wraps.
        .padding(.leading, 10).padding(.trailing, 9).padding(.vertical, 9)
        .background(t.card, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(t.line))
        .shadow(color: .black.opacity(t.isDark ? 0 : 0.04), radius: 1, y: 1)
    }

    private var row: some View {
        HStack(alignment: .bottom, spacing: 6) {
            Button(action: pick) {
                Image(systemName: "paperclip")
                    .font(.ui(size: TextSize.label, weight: .semibold))
                    .frame(width: 28, height: 28)
                    .foregroundStyle(t.muted)
            }
            .buttonStyle(.plain).pointerCursor()
            .help("Attach files (or drop them anywhere in the window)")
            .accessibilityLabel("Attach files")
            TextField("", text: text, prompt: Text(placeholder).foregroundStyle(t.muted), axis: .vertical)
                .textFieldStyle(.plain)
                .font(.ui(size: TextSize.label))
                .foregroundStyle(t.ink)
                .lineLimit(1...8)
                .focused($focused)
                .fieldScrollbar(focused)
                .padding(.vertical, 6)
                .onSubmit { if let b = suggestions.first { pick(b) } else { recalled = nil; send() } }
                .onKeyPress(.tab) { guard let b = suggestions.first else { return .ignored }; pick(b); return .handled }
                .onKeyPress(.upArrow) { recall(-1) }
                .onKeyPress(.downArrow) { recall(1) }
                .onAppear { focused = true }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture { focused = true }
                .onHover { inside in inside ? NSCursor.iBeam.push() : NSCursor.pop() }
            let empty = text.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && files.wrappedValue.isEmpty || uploading > 0
            // While a reply runs there's Stop; type a follow-up and Send joins it (it waits for the reply).
            if busy && !empty {
                Button(action: send) {
                    Image(systemName: "arrow.up")
                        .font(.ui(size: TextSize.label, weight: .bold))
                        .frame(width: 30, height: 30)
                        .background(t.accent, in: RoundedRectangle(cornerRadius: 8)).foregroundStyle(.white)
                }
                .buttonStyle(.plain).pointerCursor()
                .help("Send when the reply is done (↩)").accessibilityLabel("Send when the reply is done")
            }
            Button(action: busy ? stop : send) {
                Image(systemName: busy ? "stop.fill" : "arrow.up")
                    .font(.ui(size: busy ? TextSize.caption : TextSize.label, weight: .bold))
                    .frame(width: 30, height: 30)
                    .background(busy ? t.ink : t.accent, in: RoundedRectangle(cornerRadius: 8))
                    .foregroundStyle(busy ? t.bg : .white)
            }
            .buttonStyle(.plain).pointerCursor()
            .disabled(!busy && empty)
            .opacity(!busy && empty ? 0.5 : 1)
            .keyboardShortcut(busy ? .cancelAction : nil)
            .help(busy ? "Stop (Esc)" : "Send")
            .accessibilityLabel(busy ? "Stop" : "Send")
        }
    }
}

/// A file as a small card: icon, name and size; with an ✕ when it can be removed.
private struct FileChip: View {
    @Environment(\.theme) private var t
    let file: FileRef
    var remove: (() -> Void)? = nil

    private var icon: String {
        switch (file.name as NSString).pathExtension.lowercased() {
        case "pdf": "doc.richtext"
        case "png", "jpg", "jpeg", "gif", "heic", "webp", "avif", "tiff": "photo"
        case "mp4", "mov", "mkv", "webm": "film"
        case "mp3", "m4a", "wav", "ogg", "opus", "aac": "waveform"
        case "zip": "doc.zipper"
        case "xlsx", "xls": "tablecells"
        case "txt", "md", "csv", "json", "log": "doc.text"
        default: "doc"
        }
    }

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: icon)
                .font(.ui(size: TextSize.label, weight: .semibold))
                .frame(width: 28, height: 28)
                .background(t.accent.opacity(0.14), in: RoundedRectangle(cornerRadius: Radius.sm))
                .foregroundStyle(t.link)
            VStack(alignment: .leading, spacing: 1) {
                Text(file.name).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.ink).lineLimit(1).truncationMode(.middle)
                Text(ByteCountFormatter.string(fromByteCount: Int64(file.size), countStyle: .file)).font(.ui(size: TextSize.caption)).foregroundStyle(t.muted)
            }
            if let remove {
                Button(action: remove) { Image(systemName: "xmark").font(.ui(size: TextSize.micro, weight: .bold)).foregroundStyle(t.muted) }
                    .buttonStyle(.plain).pointerCursor().accessibilityLabel("Remove \(file.name)")
            }
        }
        .padding(.leading, 6).padding(.trailing, 10).padding(.vertical, 6)
        .frame(maxWidth: 240, alignment: .leading)
        .background(t.card, in: RoundedRectangle(cornerRadius: Radius.lg))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg).strokeBorder(t.line))
    }
}

/// "Pay rent · Monthly on the 1st" when a bot schedules something: one 32pt line. View opens it in Repeats.
private struct TaskChip: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let card: TaskCard

    var body: some View {
        Button { root.open(task: card.id) } label: {
            Hovering { hover in
                HStack(spacing: 8) {
                    Image(systemName: card.action == "remind" ? "bell" : "clock").font(.system(size: 12)).foregroundStyle(t.muted)
                    Text(card.title).fontWeight(.semibold).foregroundStyle(t.ink).lineLimit(1)
                    Text(card.when).foregroundStyle(t.muted).lineLimit(1)
                    Spacer(minLength: 8)
                    Text("View").fontWeight(.medium).foregroundStyle(t.ink)
                }
                .font(.ui(size: TextSize.meta))
                .padding(.horizontal, 10).frame(height: 32)
                .frame(maxWidth: Reply.compact, alignment: .leading)
                .background(hover ? t.soft : t.card, in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(t.line))
                .contentShape(RoundedRectangle(cornerRadius: 8))
            }
        }
        .buttonStyle(.plain).pointerCursor()
        .accessibilityLabel("\(card.title), \(card.when). View it in Repeats")
    }
}

/// A run this chat isn't streaming itself (a hand-off, a scheduled task) waiting on your OK, asked in line,
/// on the yellow that means "needs you" everywhere.
private struct AskCard: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let ask: Approval

    var body: some View {
        // What it wants, first; then the exact command or the details, and the answers.
        let pay = ask.command.hasPrefix("Pay "), question = ask.kind == "question"
        let title = ask.kind == nil ? "Run this?" : question ? ask.command : pay ? "\(ask.asks)?" : ask.reason.isEmpty ? "\(ask.bot_name) needs your OK" : ask.reason
        let detail = question ? "" : pay ? ask.command.split(separator: "\n").dropFirst().joined(separator: "\n") : ask.kind == nil ? ask.reason : ask.command
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(title).font(.ui(size: TextSize.subhead, weight: .semibold)).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 8)
                if let b = root.bot(ask.bot_id), !b.isMaster { Text(b.name).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1) }
            }
            if ask.kind == nil { CommandText(command: ask.command, pending: true) }
            if !detail.isEmpty { Text(detail).font(.ui(size: TextSize.label)).foregroundStyle(t.muted).lineLimit(14).textSelection(.enabled) }
            ApprovalButtons(id: ask.id, kind: ask.kind, options: ask.options, allowOther: ask.allow_other == true, height: 30)
        }
        .padding(.horizontal, Reply.padH).padding(.vertical, Reply.padV)
        .frame(maxWidth: Reply.cardWidth, alignment: .leading)
        .background(t.warn, in: RoundedRectangle(cornerRadius: Radius.lg))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg).strokeBorder(Theme.attention.opacity(0.5)))
    }
}

/// A command a bot ran or wants to run. While it waits for a yes, it shows Run it / Don't run.
struct ShellCardView: View {
    @Environment(\.theme) private var t
    let card: ShellCard
    @State private var showOutput = false

    private var email: Bool { card.kind != nil } // an email/calendar/browser action rather than a command
    private var status: (String, Color) {
        switch card.status {
        case "pending": return ("Waiting for your OK", t.attentionText)
        case "running": return (card.pay_url != nil ? "Waiting for your payment…" : email ? "Working…" : "Running…", t.muted)
        case "denied": return (email ? "Not done — you said no" : "Not run — you said no", t.muted)
        case "stopped": return ("Stopped by you", t.muted)
        default:
            if email { return (card.output ?? "Done", t.okText) }
            guard let code = card.exit_code else { return ("Stopped: took too long", t.attentionText) }
            return code == 0 ? ("Done", t.okText) : ("Finished with exit code \(code)", t.attentionText)
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: Reply.gap) {
                Image(systemName: ["calendar": "calendar", "email": "envelope", "browser": "globe", "handoff": "hand.raised", "payment": "creditcard", "phone": "iphone", "bots": "sparkles", "skill": "sparkles", "files": "folder"][card.kind ?? ""] ?? "terminal")
                    .font(.ui(size: TextSize.label, weight: .semibold))
                    .frame(width: Reply.icon, height: Reply.icon)
                    .background(t.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: Radius.md))
                    .foregroundStyle(t.link)
                VStack(alignment: .leading, spacing: 2) {
                    Text(card.reason.isEmpty ? "Run a command" : card.reason).font(.ui(size: TextSize.label, weight: .semibold))
                    Text(status.0).font(.ui(size: TextSize.meta)).foregroundStyle(status.1)
                }
                Spacer(minLength: 8)
                if card.status == "running" { Spinner() }
                if card.status == "done", !email, let out = card.output, !out.isEmpty {
                    Button(showOutput ? "Hide output" : "Output") { showOutput.toggle() }
                        .buttonStyle(.plain).pointerCursor()
                        .font(.ui(size: TextSize.meta, weight: .medium))
                        .foregroundStyle(t.link)
                }
            }
            CommandText(command: card.command, email: email, pending: card.status == "pending")
            if card.status == "running", let url = card.pay_url, let qr = QRCode.image(url) {
                Image(nsImage: qr).interpolation(.none).resizable().frame(width: 180, height: 180)
                    .padding(10).background(.white, in: RoundedRectangle(cornerRadius: Radius.md))
                    .accessibilityLabel("UPI payment QR code")
            }
            if showOutput, let out = card.output {
                ScrollView {
                    Text(out)
                        .font(.code(size: TextSize.meta))
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(10)
                }
                .frame(maxHeight: 260)
                .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.sm))
            }
            if card.status == "pending", let id = card.approval { ApprovalButtons(id: id, kind: card.kind, options: card.options, allowOther: card.allow_other == true, draft: card.draft) }
        }
        .padding(.horizontal, Reply.padH).padding(.vertical, Reply.padV)
        .frame(maxWidth: Reply.cardWidth, alignment: .leading)
        .background(card.status == "pending" ? t.warn : t.card, in: RoundedRectangle(cornerRadius: Radius.lg))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg).strokeBorder(card.status == "pending" ? Theme.attention.opacity(0.5) : t.line))
    }
}

/// Finished commands and actions, one line each: what ran and how it went. Click a line for the whole command and its output.
struct CommandList: View {
    @Environment(\.theme) private var t
    let cards: [ShellCard]
    @State private var open: Set<String> = []
    @State private var all = false
    private static let shown = 5

    var body: some View {
        let commands = cards.allSatisfy { $0.kind == nil }
        VStack(alignment: .leading, spacing: 2) {
            Text(commands ? "Ran \(cards.count) command\(cards.count == 1 ? "" : "s")" : "\(cards.count) action\(cards.count == 1 ? "" : "s")")
                .font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
                .padding(.bottom, 4)
            ForEach(all ? cards : Array(cards.prefix(Self.shown)), id: \.id) { row($0) }
            if !all && cards.count > Self.shown {
                Button("Show \(cards.count - Self.shown) more") { all = true }
                    .buttonStyle(.plain).pointerCursor()
                    .font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.link)
                    .padding(.top, 4)
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .frame(maxWidth: Reply.cardWidth, alignment: .leading)
        .background(t.card, in: RoundedRectangle(cornerRadius: Radius.lg))
        .overlay(RoundedRectangle(cornerRadius: Radius.lg).strokeBorder(t.line))
    }

    private func row(_ c: ShellCard) -> some View {
        let isOpen = open.contains(c.id), email = c.kind != nil
        let ok = c.status == "done" && (email || c.exit_code == 0)
        let line = c.command.split(separator: "\n", maxSplits: 1).first.map(String.init) ?? c.command
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Circle().fill(ok ? Theme.ok : c.status == "done" ? Theme.attention : t.muted).frame(width: 6, height: 6)
                    .help(ok ? "Done" : c.status == "denied" ? "Not run: you said no" : c.status == "stopped" ? "Stopped" : c.exit_code.map { "Exit code \($0)" } ?? "Took too long")
                Text(line)
                    .font(email ? .ui(size: TextSize.label) : .code(size: TextSize.meta))
                    .lineLimit(1).truncationMode(.tail)
                    .foregroundStyle(c.status == "denied" || c.status == "stopped" ? t.muted : t.ink)
                Spacer(minLength: 8)
                Image(systemName: "chevron.right").font(.system(size: 9, weight: .semibold)).foregroundStyle(t.muted)
                    .rotationEffect(.degrees(isOpen ? 90 : 0))
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
            .tappable { if isOpen { open.remove(c.id) } else { open.insert(c.id) } }
            .pointerCursor()
            .help(c.reason.isEmpty ? c.command : c.reason)
            .accessibilityValue(isOpen ? "Expanded" : "Collapsed")
            if isOpen {
                if !c.reason.isEmpty { Text(c.reason).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted) }
                CommandText(command: c.command, email: email)
                if let out = c.output, !out.isEmpty, !email {
                    ScrollView {
                        Text(out).font(.code(size: TextSize.meta)).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(10)
                    }
                    .frame(maxHeight: 200)
                    .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.sm))
                }
            }
        }
    }
}

struct CommandText: View {
    @Environment(\.theme) private var t
    let command: String
    var email = false
    var pending = false // on the amber card, whatever the theme
    var body: some View {
        Text(command)
            .font(email ? .ui(size: TextSize.label) : .code(size: TextSize.meta))
            .textSelection(.enabled)
            .lineLimit(email ? 14 : 6)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 10).padding(.vertical, 8)
            .background(pending ? Theme.attention.opacity(0.12) : t.soft, in: RoundedRectangle(cornerRadius: Radius.sm))
    }
}

/// The chat's height and how far its bottom is below the view: enough to tell growth from the user scrolling.
private struct ChatGeometry: Equatable { var height: CGFloat; var gap: CGFloat }

/// Yes / no for a pending command or email action. Used in chat and the quick bar.
struct ApprovalButtons: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let id: String
    var kind: String?
    var options: [String]? = nil // a question: one button per choice
    var allowOther = false
    /// A drafted skill: Edit opens it on its own page instead of saving it as it is.
    var draft: SkillDraft? = nil
    var height: CGFloat = 32
    @State private var answered = false
    @State private var failed: String?
    @State private var other = ""

    private var labels: (String, String) {
        switch kind {
        case nil: return ("Run it", "Don't run")
        case "handoff": return ("I'm done", "Cancel")
        case "payment": return ("Pay", "Don't pay")
        case "email": return ("Send", "Don't send")
        case "skill": return ("Save skill", "Don't save")
        default: return ("Approve", "Don't")
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if kind == "question" { question } else { yesNo }
            if failed != nil { problem }
        }
    }

    private var problem: some View {
        Text("Couldn't send your answer: \(failed ?? "")")
            .font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText).help(failed ?? "")
    }

    /// Sends the answer; if it doesn't get through, the buttons come back so you can try again.
    private func send(_ yes: Bool, _ choice: String? = nil) {
        answered = true
        failed = nil
        Task {
            failed = await root.answer(id, yes, answer: choice)
            if failed != nil { answered = false }
        }
    }

    /// ask_user: the bot waits for one of these, or the user's own words.
    private var question: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(options ?? [], id: \.self) { o in
                Button(o) { send(true, o) }.buttonStyle(SecondaryButton(height: 32))
            }
            if allowOther {
                HStack(spacing: 6) {
                    TextField("Something else…", text: $other).textFieldStyle(.roundedBorder)
                        .onSubmit { if !other.trimmingCharacters(in: .whitespaces).isEmpty { send(true, other) } }
                    Button("Send") { send(true, other) }
                        .buttonStyle(PrimaryButton(height: 32)).disabled(other.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            Button("Skip") { send(false) }.buttonStyle(.plain).foregroundStyle(.secondary).pointerCursor()
        }
        .disabled(answered)
    }

    private var yesNo: some View {
        let yes = Button(labels.0) {
            guard kind == "payment" else { return send(true) }
            answered = true
            Task { // money: Touch ID first
                if await confirmWithTouchID("approve this payment") { send(true) } else { answered = false }
            }
        }.buttonStyle(PrimaryButton(height: height))
        let no = Button(labels.1) { send(false) }.buttonStyle(SecondaryButton(height: height))
        return HStack(spacing: 8) {
            yes
            if let draft { Button("Edit") { send(false); root.edit(nil, draft: draft) }.buttonStyle(SecondaryButton(height: height)) }
            no
        }
        .disabled(answered)
    }
}

/// What a bot did during a reply. Live: every step shows as it happens, and stays open once it's saved, so the text
/// below doesn't jump. A chat opened later has them folded to "N steps".
private struct StepsView: View {
    @Environment(\.theme) private var t
    let steps: [Step]
    let live: Bool
    @State private var open: Bool

    init(steps: [Step], live: Bool) {
        self.steps = steps
        self.live = live
        _open = State(initialValue: live)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
                HStack(spacing: 5) {
                    Image(systemName: "chevron.right").font(.ui(size: TextSize.micro, weight: .bold)).rotationEffect(.degrees(open ? 90 : 0))
                    Text("\(steps.count) step\(steps.count == 1 ? "" : "s")").font(.ui(size: TextSize.meta, weight: .medium))
                }
                .foregroundStyle(t.muted)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerCursor()
            if open {
                ForEach(steps) { s in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Group {
                            switch s.status {
                            case "running": Spinner(size: 11).frame(width: 14, height: 14)
                            case "error": Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Theme.attention)
                            default: Image(systemName: "checkmark.circle.fill").foregroundStyle(Theme.ok)
                            }
                        }
                        .font(.ui(size: TextSize.meta))
                        .frame(width: 14)
                        Text(s.label).font(.ui(size: TextSize.label, weight: .medium)).foregroundStyle(s.status == "running" ? t.ink : t.ink.opacity(0.8))
                        if let d = s.detail, !d.isEmpty {
                            Text(d).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1).truncationMode(.middle)
                        }
                    }
                    .textSelection(.enabled)
                }
            }
        }
        .padding(.top, 4)
    }
}

/// A bot's checklist for a long job: done ticked, the current one with a spinner, the rest as open circles.
private struct PlanView: View {
    @Environment(\.theme) private var t
    let plan: [PlanStep]

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            ForEach(Array(plan.enumerated()), id: \.offset) { _, s in
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Group {
                        switch s.status {
                        case "done": Image(systemName: "checkmark.square.fill").foregroundStyle(Theme.ok)
                        case "doing": Spinner(size: 11).frame(width: 14, height: 14)
                        default: Image(systemName: "square").foregroundStyle(t.muted)
                        }
                    }
                    .font(.ui(size: TextSize.meta))
                    .frame(width: 14)
                    Text(s.title)
                        .font(.ui(size: TextSize.label, weight: s.status == "doing" ? .semibold : .medium))
                        .foregroundStyle(s.status == "done" ? t.muted : t.ink)
                        .strikethrough(s.status == "done", color: t.muted)
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 10)
        .background(t.ink.opacity(0.04), in: RoundedRectangle(cornerRadius: 10))
        .accessibilityElement(children: .combine)
        .accessibilityLabel("Plan: \(plan.filter { $0.status == "done" }.count) of \(plan.count) done")
    }
}

/// "Thinking · 12s" under a live reply.
private struct ActivityLine: View {
    @Environment(\.theme) private var t
    let since: Date
    let phase: String

    var body: some View {
        TimelineView(.periodic(from: since, by: 1)) { ctx in
            let s = max(0, Int(ctx.date.timeIntervalSince(since)))
            HStack(spacing: 6) {
                Spinner(size: 11)
                Text("\(phase) · \(s < 60 ? "\(s)s" : "\(s / 60)m \(s % 60)s")")
                    .font(.ui(size: TextSize.meta, weight: .medium))
                    .foregroundStyle(t.muted)
                    .monospacedDigit()
            }
        }
        .padding(.top, 2)
    }
}

/// A small green dot that pulses: something is live right now.
private struct PulseDot: View {
    @State private var on = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    var body: some View {
        Circle().fill(Theme.ok).frame(width: 7, height: 7)
            .opacity(on ? 0.35 : 1)
            .onAppear { if !reduceMotion { withAnimation(.easeInOut(duration: 0.8).repeatForever()) { on = true } } }
    }
}

/// What the browser window shows: the bot's tab from whichever chat opened it.
@MainActor
final class BrowserViewer: ObservableObject {
    static let shared = BrowserViewer()
    @Published var page: BrowserLive?
    @Published var image: NSImage?
    /// Every open tab, last used first (one per chat that used the browser).
    @Published var tabs: [BrowserLive] = []
    func show(_ p: BrowserLive, _ i: NSImage?) {
        if page?.conversation_id != p.conversation_id { image = nil }
        page = p
        if let i { image = i }
    }
    /// Refresh the tab list; keep the shown tab if it's still open, else show the one used last (or none).
    func loadTabs(prefer: Int? = nil) async {
        guard let t: [BrowserLive] = try? await API.get("api/browser") else { return }
        tabs = t
        let want = prefer ?? page?.conversation_id
        if let p = t.first(where: { $0.conversation_id == want }) ?? t.first { show(p, nil) } else { page = nil; image = nil }
    }
}

/// The bot's browser, live: the tab edge to edge in a hairline-bordered window. Click, type and scroll go straight into
/// the tab (a login, a captcha), and the picture refreshes a few times a second while it's open. ⌘W or the × closes it.
struct BrowserWindow: View {
    @EnvironmentObject private var v: BrowserViewer
    @Environment(\.dismissWindow) private var dismiss
    @Environment(\.appearsActive) private var appearsActive
    @State private var hover = false
    @State private var scroll: CGFloat = 0
    @State private var scrolling: Task<Void, Never>?
    @State private var etag: String?
    @State private var stillTicks = 0
    @FocusState private var focused: Bool

    var body: some View {
        Group {
            if let image = v.image {
                Image(nsImage: image).resizable().interpolation(.high).antialiased(true).aspectRatio(contentMode: .fit)
                    .overlay(GeometryReader { g in
                        Color.clear.contentShape(Rectangle())
                            .onTapGesture(coordinateSpace: .local) { p in
                                focused = true
                                input(.init(type: "click", x: p.x / g.size.width, y: p.y / g.size.height))
                            }
                    })
            } else if v.page == nil {
                VStack(spacing: 8) {
                    Image(systemName: "globe").font(.system(size: 28)).foregroundStyle(.white.opacity(0.5))
                    Text("The browser is closed").font(.system(size: 14, weight: .semibold)).foregroundStyle(.white)
                    Text("It opens when Gork needs it, and closes after 15 minutes unused.").font(.system(size: 12)).foregroundStyle(.white.opacity(0.6))
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                Spinner().frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .frame(minWidth: 640, maxWidth: .infinity, minHeight: 430, maxHeight: .infinity) // exactly the window, never its own size
        .background(.black)
        // On hover: one bar along the top with where it is, the tabs (when there are several) and close.
        .overlay(alignment: .top) {
            if hover {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(v.page.map { $0.title.isEmpty ? "Browser" : $0.title } ?? "Browser").font(.system(size: 12, weight: .semibold)).lineLimit(1)
                        if let u = v.page?.url { Text(u).font(.system(size: 11)).opacity(0.7).lineLimit(1).truncationMode(.middle) }
                    }
                    Spacer(minLength: 12)
                    if v.tabs.count > 1 {
                        Menu {
                            ForEach(v.tabs, id: \.conversation_id) { tab in
                                Button(tab.title.isEmpty ? tab.url : tab.title) { v.show(tab, nil) }
                            }
                        } label: {
                            Label("\(v.tabs.count) tabs", systemImage: "square.on.square").font(.system(size: 11, weight: .semibold))
                        }
                        .menuStyle(.button).buttonStyle(.plain).fixedSize().pointerCursor()
                    }
                    Button { dismiss(id: "browser") } label: {
                        Image(systemName: "xmark").font(.system(size: 10, weight: .bold)).frame(width: 22, height: 22)
                            .background(.white.opacity(0.15), in: Circle())
                    }
                    .buttonStyle(.plain).pointerCursor().help("Close (⌘W)").accessibilityLabel("Close")
                }
                .foregroundStyle(.white)
                .padding(.horizontal, 14).padding(.top, 10).padding(.bottom, 22)
                .background(LinearGradient(colors: [.black.opacity(0.7), .black.opacity(0)], startPoint: .top, endPoint: .bottom))
                .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.15), value: hover)
        .onHover { hover = $0 }
        .background(BareWindow())
        .ignoresSafeArea()
        .focusable().focusEffectDisabled().focused($focused)
        .onAppear { focused = true }
        .onKeyPress(phases: .down) { k in key(k) }
        .onScrollWheel { dy in
            scroll += dy
            guard scrolling == nil else { return }
            scrolling = Task { // a trackpad sends dozens of tiny scrolls: send them together
                try? await Task.sleep(for: .milliseconds(120))
                let dy = scroll; scroll = 0; scrolling = nil
                if dy != 0 { input(.init(type: "scroll", dy: dy)) }
            }
        }
        // Live while open: 0.7 s while changing, backing off to 2 s when still and 4 s when in the background.
        .task(id: v.page?.conversation_id) {
            etag = nil
            stillTicks = 0
            var n = 0
            while !Task.isCancelled {
                if n % 4 == 0 { await v.loadTabs() }
                let changed = await refresh()
                stillTicks = changed ? 0 : min(stillTicks + 1, 60)
                n += 1
                let delayMs = stillTicks < 3 ? 700 : (appearsActive ? 2_000 : 4_000)
                try? await Task.sleep(for: .milliseconds(delayMs))
            }
        }
        .onDisappear { v.image = nil; etag = nil } // closed: don't hold the last picture (the next open fetches a fresh one)
    }

    /// Text, not a control or function key (those are U+0000–001F, U+007F and Apple's private U+F700–F8FF).
    private static func typeable(_ u: Unicode.Scalar) -> Bool { !(u.value < 0x20 || u.value == 0x7F || (0xF700...0xF8FF).contains(u.value)) }

    private func key(_ k: KeyPress) -> KeyPress.Result {
        let shift = k.modifiers.contains(.shift)
        if k.modifiers.contains(.command) {
            // ⌘V pastes, ⌘A selects all, ⌘Z / ⇧⌘Z undo and redo, ⌘← ⌘→ go to the line's start and end, ⌘↑ ⌘↓ to the
            // top and bottom. ControlOrMeta: the bot's Chrome may be on Linux (homelab), where those are Control.
            switch (k.key, k.characters.lowercased()) {
            case (_, "v"):
                guard let text = NSPasteboard.general.string(forType: .string) else { return .ignored }
                input(.init(type: "type", text: text))
            case (_, "a"): input(.init(type: "key", key: "ControlOrMeta+a"))
            case (_, "z"): input(.init(type: "key", key: shift ? "ControlOrMeta+Shift+z" : "ControlOrMeta+z"))
            case (.leftArrow, _): input(.init(type: "key", key: shift ? "Shift+Home" : "Home"))
            case (.rightArrow, _): input(.init(type: "key", key: shift ? "Shift+End" : "End"))
            case (.upArrow, _): input(.init(type: "key", key: shift ? "ControlOrMeta+Shift+Home" : "ControlOrMeta+Home"))
            case (.downArrow, _): input(.init(type: "key", key: shift ? "ControlOrMeta+Shift+End" : "ControlOrMeta+End"))
            default: return .ignored // ⌘W and the rest stay the app's
            }
            return .handled
        }
        let named: [KeyEquivalent: String] = [.return: "Enter", .deleteForward: "Delete", .tab: "Tab", .escape: "Escape",
            .upArrow: "ArrowUp", .downArrow: "ArrowDown", .leftArrow: "ArrowLeft", .rightArrow: "ArrowRight", .pageUp: "PageUp", .pageDown: "PageDown", .home: "Home", .end: "End"]
        // A Mac's Backspace sends DEL (0x7F) and forward-delete a function-key character: neither is a KeyEquivalent match.
        let byChar: [String: String] = ["\u{7F}": "Backspace", "\u{8}": "Backspace", "\u{F728}": "Delete", "\r": "Enter", "\u{3}": "Enter", "\u{1B}": "Escape", "\t": "Tab", "\u{19}": "Tab"]
        if let name = named[k.key] ?? byChar[k.characters] {
            // Shift+Tab goes back a field, Shift+arrows select, ⌥+arrows move by word, ⌥⌫ deletes a word.
            let mods = (shift ? "Shift+" : "") + (k.modifiers.contains(.option) ? "Alt+" : "") + (k.modifiers.contains(.control) ? "Control+" : "")
            input(.init(type: "key", key: mods + name))
        } else {
            let text = String(String.UnicodeScalarView(k.characters.unicodeScalars.filter(Self.typeable)))
            guard !text.isEmpty, !k.modifiers.contains(.control) else { return .ignored }
            input(.init(type: "type", text: text))
        }
        return .handled
    }

    struct Input: Encodable { var type: String; var x: Double? = nil; var y: Double? = nil; var dy: Double? = nil; var text: String? = nil; var key: String? = nil }
    /// Inputs go one after another, in order: typed fast, separate requests could land out of order.
    @State private var sending: Task<Void, Never>?
    private func input(_ body: Input) {
        guard let id = v.page?.conversation_id else { return }
        stillTicks = 0
        let before = sending
        sending = Task {
            await before?.value
            let _: [String: Bool]? = try? await API.send("POST", "api/browser/\(id)/input", body: body)
            Task { _ = await refresh() } // not in the queue: the next key shouldn't wait for a screenshot
        }
    }

    @discardableResult
    private func refresh() async -> Bool {
        guard let id = v.page?.conversation_id,
              let res = try? await API.dataIfModified("api/browser/\(id)?fresh=1", etag: etag),
              v.page?.conversation_id == id else { return false }
        switch res {
        case .notModified:
            return false
        case .modified(let data, let newTag):
            guard let img = NSImage(data: data) else { return false }
            etag = newTag
            v.image = img
            return true
        }
    }
}

/// Hides the window's traffic lights: the browser view is just the page (⌘W, or the × on hover, closes it).
private struct BareWindow: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView {
        let v = NSView()
        DispatchQueue.main.async {
            guard let w = v.window else { return }
            for b in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] { w.standardWindowButton(b)?.isHidden = true }
            w.backgroundColor = .black
            w.contentAspectRatio = NSSize(width: 1280, height: 860) // the page's shape: resizing never adds black bars
            w.title = "Browser"
            w.makeKey()
        }
        return v
    }
    func updateNSView(_ v: NSView, context: Context) {}
}

/// Scroll-wheel and trackpad scrolls over a view, as vertical points (down is positive, like a page).
private struct ScrollWheel: NSViewRepresentable {
    let onScroll: (CGFloat) -> Void
    func makeNSView(context: Context) -> NSView { V(onScroll) }
    func updateNSView(_ v: NSView, context: Context) { (v as? V)?.onScroll = onScroll }
    final class V: NSView {
        var onScroll: (CGFloat) -> Void
        init(_ f: @escaping (CGFloat) -> Void) { onScroll = f; super.init(frame: .zero) }
        required init?(coder: NSCoder) { nil }
        override func scrollWheel(with e: NSEvent) { onScroll(-e.scrollingDeltaY * (e.hasPreciseScrollingDeltas ? 1 : 40)) }
        override func hitTest(_ p: NSPoint) -> NSView? { NSApp.currentEvent?.type == .scrollWheel ? self : nil } // clicks pass through
    }
}

private extension View {
    func onScrollWheel(_ f: @escaping (CGFloat) -> Void) -> some View { overlay(ScrollWheel(onScroll: f)) }
}

/// A QR code for a link (a UPI payment), drawn by Core Image.
enum QRCode {
    static func image(_ text: String) -> NSImage? {
        guard let f = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        f.setValue(Data(text.utf8), forKey: "inputMessage")
        f.setValue("M", forKey: "inputCorrectionLevel")
        guard let out = f.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8)) else { return nil }
        let rep = NSCIImageRep(ciImage: out)
        let img = NSImage(size: rep.size)
        img.addRepresentation(rep)
        return img
    }
}
