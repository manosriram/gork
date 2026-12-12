import SwiftUI

// MARK: - Chat

@MainActor
final class ChatModel: ObservableObject {
    let bot: Bot
    weak var root: RootModel?
    @Published var conversations: [Conversation] = []
    @Published var current: Int?
    @Published var messages: [Message] = []
    @Published var streaming = ""
    @Published var live: [LiveDelegation] = []
    @Published var liveText: [String: String] = [:]
    @Published var liveTasks: [TaskCard] = []
    @Published var sending = false
    @Published var input = ""
    @Published var error: String?

    init(bot: Bot) { self.bot = bot }

    var title: String { conversations.first(where: { $0.id == current })?.title ?? "New chat" }

    func load(prefer: Int? = nil) async {
        do {
            conversations = try await API.get("api/bots/\(bot.id)/conversations")
            if let id = prefer ?? conversations.first?.id { await open(id) }
        } catch {
            self.error = error.localizedDescription
        }
    }

    func open(_ id: Int) async {
        do {
            messages = try await API.get("api/conversations/\(id)/messages")
            current = id
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    func newChat() {
        current = nil
        messages = []
        error = nil
    }

    func send() {
        let text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !sending else { return }
        input = ""
        error = nil
        sending = true
        streaming = ""
        root?.working.insert(bot.id)
        Task {
            defer {
                sending = false
                streaming = ""
                for d in live { root?.working.remove(d.bot) }
                live = []
                liveText = [:]
                liveTasks = []
                root?.working.remove(bot.id)
            }
            do {
                if current == nil {
                    let c: Conversation = try await API.send("POST", "api/bots/\(bot.id)/conversations")
                    current = c.id
                }
                for try await event in API.chat(conversation: current!, content: text) {
                    if let m = event.user { messages.append(m) }
                    if let d = event.delta { streaming += d }
                    if let d = event.delegate {
                        live.removeAll { $0.id == d.id }
                        live.append(d)
                        if d.status == "working" { root?.working.insert(d.bot) } else { root?.working.remove(d.bot) }
                    }
                    if let d = event.delegateDelta { liveText[d.id, default: ""] += d.delta }
                    if let r = event.rewind { streaming = r }
                    if let card = event.task { liveTasks.append(card) }
                    if let m = event.done {
                        messages.append(m)
                        live = []
                        liveTasks = []
                        streaming = ""
                    }
                    if let e = event.error { error = e }
                }
                conversations = try await API.get("api/bots/\(bot.id)/conversations")
            } catch {
                if messages.contains(where: { $0.role == "user" && $0.content == text }), let id = current {
                    // The message reached gorkd, which keeps working without us. Show whatever it has saved.
                    await open(id)
                    if messages.last?.role != "assistant" {
                        self.error = "Lost the connection to gorkd. \(bot.name) keeps working; reopen this chat in a bit to see the reply."
                    }
                } else {
                    self.error = error.localizedDescription
                    input = text // give the text back: it never reached the server
                }
            }
        }
    }
}

struct ChatView: View {
    let bot: Bot
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @StateObject private var model: ChatModel

    init(bot: Bot) {
        self.bot = bot
        _model = StateObject(wrappedValue: ChatModel(bot: bot))
    }

    private var subtitle: String {
        if bot.isMaster {
            let helpers = root.bots.filter { !$0.isMaster }.map(\.name)
            return helpers.isEmpty ? "Your main assistant" : "Your main assistant · hands work to \(ListFormatter.localizedString(byJoining: helpers))"
        }
        return bot.skills.isEmpty ? "Chat directly" : bot.skills.map(\.capitalized).joined(separator: ", ")
    }

    var body: some View {
        VStack(spacing: 0) {
            header
            Rectangle().fill(t.line).frame(height: 1)
            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 18) {
                        if model.messages.isEmpty && !model.sending {
                            EmptyChat(bot: bot)
                        }
                        ForEach(model.messages) { m in
                            MessageRow(bot: bot, role: m.role, text: m.content, delegations: m.delegations ?? [], tasks: m.tasks ?? [])
                        }
                        if model.sending {
                            ForEach(model.live) { d in
                                HandoffCard(botId: d.bot, task: d.task, detail: model.liveText[d.id] ?? "", status: d.status, conversation: d.conversation_id)
                                    .padding(.leading, 40)
                            }
                            ForEach(model.liveTasks) { TaskChip(card: $0).padding(.leading, 40) }
                            MessageRow(bot: bot, role: "assistant", text: model.streaming.isEmpty ? "…" : model.streaming, working: true)
                        }
                        if let error = model.error {
                            Label(error, systemImage: "exclamationmark.triangle")
                                .font(.system(size: 13))
                                .textSelection(.enabled)
                                .foregroundStyle(Color(hex: "#E8590C"))
                                .padding(.leading, 40)
                        }
                        Color.clear.frame(height: 1).id("bottom")
                    }
                    .padding(.horizontal, 40).padding(.vertical, 28)
                    .frame(maxWidth: 820)
                    .frame(maxWidth: .infinity)
                }
                .onChange(of: model.messages.count) { proxy.scrollTo("bottom") }
                .onChange(of: model.streaming) { proxy.scrollTo("bottom") }
                .onChange(of: model.live.count) { proxy.scrollTo("bottom") }
            }
            VStack(alignment: .leading, spacing: 10) {
                if bot.isMaster && model.messages.isEmpty && !model.sending {
                    HStack(spacing: 8) {
                        ForEach(["Summarize my inbox", "Plan my week", "Book a table for Friday"], id: \.self) { s in
                            Button(s) { model.input = s; model.send() }.buttonStyle(ChipButton())
                        }
                    }
                }
                Composer(placeholder: "Ask \(bot.name) anything…", text: $model.input, busy: model.sending, send: model.send)
            }
            .padding(.horizontal, 40).padding(.bottom, 24).padding(.top, 8)
            .frame(maxWidth: 820)
            .frame(maxWidth: .infinity)
        }
        .task {
            model.root = root
            await model.load(prefer: root.pendingConversation)
            root.pendingConversation = nil
        }
        .onChange(of: root.pendingConversation) {
            guard let id = root.pendingConversation, root.route == (bot.isMaster ? .home : .chat(bot.id)) else { return }
            root.pendingConversation = nil
            Task { await model.load(prefer: id) }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            AvatarView(bot: bot, size: 34, working: root.working.contains(bot.id))
            VStack(alignment: .leading, spacing: 1) {
                Text(bot.name).font(.system(size: 15, weight: .semibold))
                Text(subtitle).font(.system(size: 12)).foregroundStyle(t.muted).lineLimit(1)
            }
            Spacer(minLength: 16)
            if model.current != nil {
                Text(model.title)
                    .font(.system(size: 12)).foregroundStyle(t.muted).lineLimit(1)
                    .frame(maxWidth: 220, alignment: .trailing)
            }
            Menu {
                ForEach(model.conversations) { c in
                    Button(c.title) { Task { await model.open(c.id) } }
                }
            } label: {
                Image(systemName: "clock")
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .tint(t.muted)
            .frame(width: 32, height: 32)
            .disabled(model.conversations.isEmpty)
            .help("Past chats")
            Button(action: model.newChat) { Image(systemName: "square.and.pencil") }
                .buttonStyle(IconButton()).help("New chat").keyboardShortcut("n")
            Button { root.editor = .init(bot: bot) } label: { Image(systemName: "slider.horizontal.3") }
                .buttonStyle(IconButton()).help("Edit \(bot.name)")
        }
        .padding(.leading, 28).padding(.trailing, 20)
        .frame(height: 64)
        .padding(.top, 8) // title-bar strip
    }
}

private struct EmptyChat: View {
    @Environment(\.theme) private var t
    let bot: Bot
    var body: some View {
        VStack(spacing: 14) {
            AvatarView(bot: bot, size: 92)
            Text("Hi, I'm \(bot.name).").font(.system(size: 26, weight: .bold)).tracking(-0.5)
            Text(bot.isMaster ? "Tell me what you need in plain words. I'll bring in the right helper." : "Tell me what you need in plain words.")
                .font(.system(size: 15))
                .foregroundStyle(t.muted)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 90)
    }
}

private struct MessageRow: View {
    @Environment(\.theme) private var t
    let bot: Bot
    let role: String
    let text: String
    var delegations: [Delegation] = []
    var tasks: [TaskCard] = []
    var working = false

    var body: some View {
        if role == "user" {
            HStack {
                Spacer(minLength: 160)
                Text(text)
                    .font(.system(size: 14))
                    .lineSpacing(4)
                    .textSelection(.enabled)
                    .padding(.horizontal, 15).padding(.vertical, 11)
                    .background(t.accent, in: UnevenRoundedRectangle(topLeadingRadius: 16, bottomLeadingRadius: 16, bottomTrailingRadius: 4, topTrailingRadius: 16))
                    .foregroundStyle(t.onAccent)
            }
        } else {
            HStack(alignment: .top, spacing: 12) {
                AvatarView(bot: bot, size: 28, working: working)
                VStack(alignment: .leading, spacing: 10) {
                    if !text.isEmpty {
                        Text(LocalizedStringKey(text)) // renders inline markdown
                            .font(.system(size: 14))
                            .lineSpacing(4)
                            .textSelection(.enabled)
                            .padding(.top, 4)
                    }
                    ForEach(delegations) { d in
                        HandoffCard(botId: d.bot, task: d.task, detail: d.result, status: "done", conversation: d.conversation_id)
                    }
                    ForEach(tasks) { TaskChip(card: $0) }
                }
                Spacer(minLength: 80)
            }
        }
    }
}

/// Shows Gork handing a task to another bot; click to open that bot's side of the conversation.
private struct HandoffCard: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let botId: String
    let task: String
    let detail: String
    let status: String
    let conversation: Int

    var body: some View {
        let bot = root.bot(botId)
        VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    if let bot { AvatarView(bot: bot, size: 24, working: status == "working") }
                    Text("\(bot?.name ?? botId) · \(task)")
                        .font(.system(size: 13, weight: .semibold))
                        .lineLimit(1)
                    Spacer(minLength: 8)
                    Button(status == "working" ? "Watch" : "Open") { root.open(bot: botId, conversation: conversation) }
                        .buttonStyle(.plain)
                        .font(.system(size: 12, weight: .medium))
                        .foregroundStyle(t.accent)
                        .help("Open \(bot?.name ?? botId)'s side of this")
                }
                HStack(alignment: .top, spacing: 8) {
                    switch status {
                    case "working": Circle().fill(Color(hex: "#E8590C")).frame(width: 8, height: 8).padding(.top, 5)
                    case "error": Image(systemName: "exclamationmark.triangle.fill").font(.system(size: 11)).foregroundStyle(Color(hex: "#E8590C")).padding(.top, 2)
                    default: Image(systemName: "checkmark").font(.system(size: 11, weight: .bold)).foregroundStyle(Color(hex: "#2F9E44")).padding(.top, 2)
                    }
                    Text(detail.isEmpty ? "Working on it…" : detail)
                        .font(.system(size: 13))
                        .foregroundStyle(t.muted)
                        .lineLimit(status == "working" ? 3 : nil)
                        .multilineTextAlignment(.leading)
                        .textSelection(.enabled)
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 14)
            .frame(maxWidth: 540, alignment: .leading)
            .background(t.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(t.line))
    }
}

private struct Composer: View {
    @Environment(\.theme) private var t
    @FocusState private var focused: Bool
    let placeholder: String
    let text: Binding<String>
    let busy: Bool
    let send: () -> Void

    var body: some View {
        HStack(alignment: .bottom, spacing: 10) {
            TextField("", text: text, prompt: Text(placeholder).foregroundStyle(t.muted), axis: .vertical)
                .textFieldStyle(.plain)
                .font(.system(size: 15))
                .foregroundStyle(t.ink)
                .lineLimit(1...8)
                .padding(.vertical, 10)
                .focused($focused)
                .onSubmit(send)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .onTapGesture { focused = true }
                .onHover { inside in inside ? NSCursor.iBeam.push() : NSCursor.pop() }
            Button(action: send) {
                Image(systemName: "arrow.up")
                    .font(.system(size: 15, weight: .bold))
                    .frame(width: 40, height: 40)
                    .background(t.accent, in: RoundedRectangle(cornerRadius: 12))
                    .foregroundStyle(t.onAccent)
            }
            .buttonStyle(.plain)
            .disabled(busy || text.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .opacity(busy || text.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? 0.5 : 1)
            .accessibilityLabel("Send")
        }
        .padding(.leading, 16).padding(.trailing, 8).padding(.vertical, 8)
        .background(t.card, in: RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(t.line))
        .shadow(color: .black.opacity(t.isDark ? 0 : 0.04), radius: 8, y: 2)
    }
}

/// "Pay rent · Repeats monthly…" card shown when a bot schedules something. Opens the Tasks page.
private struct TaskChip: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let card: TaskCard

    var body: some View {
        Button { root.route = .tasks } label: {
            HStack(spacing: 12) {
                Image(systemName: card.action == "remind" ? "bell.fill" : "clock.arrow.circlepath")
                    .font(.system(size: 14, weight: .semibold))
                    .frame(width: 34, height: 34)
                    .background(t.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
                    .foregroundStyle(t.accent)
                VStack(alignment: .leading, spacing: 2) {
                    Text(card.title).font(.system(size: 13, weight: .semibold))
                    Text(card.when).font(.system(size: 12)).foregroundStyle(t.muted)
                }
                Spacer(minLength: 12)
                Text("View").font(.system(size: 12, weight: .medium)).foregroundStyle(t.accent)
            }
            .padding(.horizontal, 14).padding(.vertical, 10)
            .frame(maxWidth: 380, alignment: .leading)
            .background(t.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(t.line))
            .contentShape(RoundedRectangle(cornerRadius: 14))
        }
        .buttonStyle(.plain)
    }
}
