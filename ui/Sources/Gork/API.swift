import Foundation
import PDFKit
import UniformTypeIdentifiers

struct Bot: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let persona: String
    let tone: String
    let shape: String
    let mood: String
    let character: String
    let skills: [String]
    let autonomy: String
    let auto_mode: Bool
    let model: String?
    /// On an agent CLI's model, the CLI may also use its own tools (files, shell). Missing from an older gorkd.
    var native_tools: Bool? = nil
    // Since 0.14. Missing from an older gorkd.
    var use_for: String? = nil
    var enabled: Bool? = nil
    var color: String? = nil
    var icon: String? = nil
    let is_master: Int
    var isMaster: Bool { is_master == 1 }
}

/// How much a skill asks before acting, by gorkd's autonomy ids.
let autonomies: [(id: String, label: String, hint: String)] = [
    ("ask", "Ask me first", "Checks with you before every action."),
    ("balanced", "Balanced", "Acts on its own, asks before anything big."),
    ("auto", "Just do it", "Gets it done. Only asks before paying."),
]
func beforeActing(_ id: String) -> String { autonomies.first { $0.id == id }?.label ?? id }

/// A skill as Gork drafted it, not saved: from one line, or from a chat.
struct SkillDraft: Codable, Hashable {
    let name: String
    let persona: String
    var use_for: String? = nil
    var icon: String? = nil
    var color: String? = nil
    var skills: [String]? = nil
    var autonomy: String? = nil
}

/// A skill with a change worked in ("never pick red-eyes"), not saved, and what Gork says it changed.
struct SkillRevision: Decodable {
    let persona, use_for, autonomy, said: String
    let skills: [String]
}

/// Fields sent when creating or updating a skill (a bot, to gorkd).
struct BotDraft: Encodable, Equatable {
    var name = ""
    var persona = ""
    var use_for = ""
    var enabled = true
    var color: String? = nil // nil for Gork, which keeps its own look
    var icon: String? = nil
    var skills: [String] = []
    var autonomy = "balanced"
    var auto_mode = false
    var model: String? = nil
    var native_tools = false
    // Only for a new one: its face in the Android app, from its name.
    var tone: String? = nil, shape: String? = nil, mood: String? = nil

    init() {}
    init(_ b: Bot) {
        name = b.name; persona = b.persona; use_for = b.use_for ?? ""; enabled = b.isOn
        if !b.isMaster { color = b.color; icon = b.icon }
        skills = b.skills; autonomy = b.autonomy; auto_mode = b.auto_mode; model = b.model; native_tools = b.native_tools ?? false
    }

    enum CodingKeys: String, CodingKey { case name, persona, use_for, enabled, color, icon, skills, autonomy, auto_mode, model, native_tools, tone, shape, mood }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name); try c.encode(persona, forKey: .persona); try c.encode(use_for, forKey: .use_for)
        try c.encode(enabled, forKey: .enabled); try c.encodeIfPresent(color, forKey: .color); try c.encodeIfPresent(icon, forKey: .icon)
        try c.encode(skills, forKey: .skills); try c.encode(autonomy, forKey: .autonomy); try c.encode(auto_mode, forKey: .auto_mode)
        try c.encode(model, forKey: .model) // explicit null clears its own model
        try c.encode(native_tools, forKey: .native_tools)
        try c.encodeIfPresent(tone, forKey: .tone); try c.encodeIfPresent(shape, forKey: .shape); try c.encodeIfPresent(mood, forKey: .mood)
    }
}

struct Delegation: Codable, Hashable, Identifiable {
    let id: String
    let bot: String
    let task: String
    let conversation_id: Int
    let result: String
}

/// A handoff in progress, as streamed by the server.
struct LiveDelegation: Decodable, Identifiable, Equatable {
    let id: String
    let bot: String
    let task: String
    let conversation_id: Int
    let result: String
    let status: String // working | done | error
}

struct Conversation: Codable, Identifiable, Hashable {
    let id: Int
    let bot_id: String
    let title: String
    var created_at: String? = nil // UTC, "2026-12-14 07:18:53"
    /// The Jobs list only: when its latest message came (UTC), and the chats Gork handed work to from it.
    var last_at: String? = nil
    var helpers: [Helper]? = nil
    /// How it stands (waiting | working | done | failed), one line on where it's got to, the repeat that started it, and its
    /// checklist while it's working. Missing from an older gorkd.
    var state: String? = nil
    var note: String? = nil
    var task: Repeat? = nil
    var plan: [PlanStep]? = nil

    struct Repeat: Codable, Hashable { let id: Int; let title: String }

    struct Helper: Codable, Identifiable, Hashable {
        let id: Int
        let bot_id: String
        let title: String
    }

    /// For the Jobs list: the time of its latest message, or the day once that's before yesterday.
    var clock: String {
        guard let s = last_at ?? created_at, let d = Message.utc.date(from: s) else { return "" }
        return group == "Earlier" ? d.formatted(.dateTime.month(.abbreviated).day()) : d.formatted(date: .omitted, time: .shortened)
    }

    /// For the Jobs list's groups: "Today", "Yesterday" or "Earlier", by its latest message.
    var group: String {
        guard let s = last_at ?? created_at, let d = Message.utc.date(from: s) else { return "Earlier" }
        return Calendar.current.isDateInToday(d) ? "Today" : Calendar.current.isDateInYesterday(d) ? "Yesterday" : "Earlier"
    }

    /// When it was started: "Today", or the day ("Dec 18").
    var day: String {
        guard let s = created_at, let d = Message.utc.date(from: s) else { return "" }
        return Calendar.current.isDateInToday(d) ? "Today" : d.formatted(.dateTime.month(.abbreviated).day())
    }
}

/// GET /api/today: tasks due in the next week, and the runs that finished since midnight.
struct Today: Codable {
    let upcoming: [GorkTask]
    let done: [TaskRun]
}

struct Message: Codable, Identifiable, Hashable {
    let id: Int
    let role: String
    let content: String
    var delegations: [Delegation]? = nil
    var tasks: [TaskCard]? = nil
    var shell: [ShellCard]? = nil
    var steps: [Step]? = nil
    var stopped: Bool? = nil
    var files: [FileRef]? = nil
    var plan: [PlanStep]? = nil
    var created_at: String? = nil // UTC, "2026-12-14 07:18:53"

    /// A scheduled run's instructions, when this message is them (gorkd's runPrompt writes both lines matched here).
    var runPrompt: String? {
        guard role == "user", content.hasPrefix("Scheduled task \"") || content.hasPrefix("Watch task \""),
              let end = content.range(of: "\n\nNo one is watching this run") else { return nil }
        return String(content[..<end.lowerBound])
    }

    /// When it was sent, shown beside its sender: "3:42 PM" today, with the day before it otherwise.
    var time: String? {
        guard let s = created_at else { return nil }
        // Parsed and formatted once per message: rows redraw often while a reply streams. Keyed by day too, so "today" rolls over.
        let key = "\(s)|\(Calendar.current.startOfDay(for: Date()).timeIntervalSince1970)"
        if let hit = Self.times.object(forKey: key as NSString) { return hit as String }
        guard let d = Self.utc.date(from: s) else { return nil }
        let r = Calendar.current.isDateInToday(d) ? d.formatted(date: .omitted, time: .shortened) : friendlyTime(d)
        Self.times.setObject(r as NSString, forKey: key as NSString)
        return r
    }
    private static let times: NSCache<NSString, NSString> = { let c = NSCache<NSString, NSString>(); c.countLimit = 5000; return c }() // bounded, thread-safe
    static let utc: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyy-MM-dd HH:mm:ss"
        return f
    }()
}

/// A file attached to a chat message, stored on gorkd at `url` (/api/files/…).
struct FileRef: Codable, Hashable {
    let name: String
    let url: String
    let size: Int
}

/// One thing a bot did during a reply ("Searched all inboxes · 12 messages").
struct Step: Codable, Hashable, Identifiable {
    let id: String
    let label: String
    let status: String // running | done | error
    var detail: String? = nil
}

/// One line of a bot's checklist for a long job (update_plan).
struct PlanStep: Codable, Hashable {
    let title: String
    let status: String // pending | doing | done
}

/// A command a bot ran or wants to run. `approval` is set while it waits for a yes.
struct ShellCard: Codable, Hashable, Identifiable {
    let id: String
    let command: String
    let reason: String
    let status: String // pending | running | done | denied
    var approval: String? = nil
    var exit_code: Int? = nil
    var output: String? = nil
    var kind: String? = nil // "email" for email actions; "question" for ask_user
    var options: [String]? = nil // question: the choices
    var allow_other: Bool? = nil // question: the user may write their own answer
    var at: Int? = nil // where in the reply's text the call happened (UTF-16 offset); nil = after the text
    var draft: SkillDraft? = nil // skill: a drafted one, for Edit
    var pay_url: String? = nil // a UPI payment: a upi:// link, shown as a QR while it's waiting
}

/// A command waiting for the user's yes or no.
struct Approval: Codable, Hashable, Identifiable {
    let id: String
    let bot_id: String
    let bot_name: String
    let command: String
    let reason: String
    let conversation_id: Int
    let created_at: Double
    var kind: String? = nil
    var options: [String]? = nil // a question (ask_user): answered with one of these
    var allow_other: Bool? = nil
}

/// Shown in chat when a bot schedules something.
struct TaskCard: Codable, Hashable, Identifiable {
    let id: Int
    let title: String
    let action: String // remind | run
    let when: String
}

/// Server times are unix milliseconds.
func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }

struct TaskRun: Codable, Hashable, Identifiable {
    let id: Int
    let task_id: Int
    let started_at: Double
    let finished_at: Double?
    let status: String // running | ok | error
    var outcome: String? = nil // partly | failed: it finished, but its bot says the job isn't (all) done
    let summary: String
    let conversation_id: Int?
    var message_id: Int? = nil // where the run starts in its chat
    var quiet: Int? = nil // 1: a watch check that found nothing new, so no notification
    /// For its dot: ok, partial (finished, job not done), error or running.
    var state: String { status == "ok" && outcome != nil ? "partial" : status }
    // Present in /api/today's "done" list.
    var title: String? = nil
    var bot_id: String? = nil
    var action: String? = nil
}

struct GorkTask: Codable, Hashable, Identifiable {
    let id: Int
    let bot_id: String
    let title: String
    let prompt: String
    let action: String // remind | run
    let cron: String?
    let run_at: Double?
    let next_run_at: Double?
    let enabled: Int
    let when: String
    let last: TaskRun?
    let running: Bool
    /// How its last ten runs went, oldest first: running | done | quiet (nothing new) | partly | failed. Missing from an older gorkd.
    var recent: [String]? = nil

    var isOn: Bool { enabled == 1 }
    var repeats: Bool { cron != nil }
    /// A one-time task that has already fired.
    var finished: Bool { cron == nil && next_run_at == nil && last != nil }
}

/// One event from GET /api/events.
struct GorkEvent: Decodable {
    let type: String // task_run | task_progress | tasks_changed | approval | approval_done
    let task: GorkTask?
    let run: TaskRun?
    let approval: Approval?
    let id: String?
    // task_progress: a running task's bot at work in this chat.
    let conversation_id: Int?
    let delta: String?
    let rewind: String?
    let step: Step?
    // notify: a bot telling the user something now.
    var title: String? = nil
    var body: String? = nil
    var urgent: Bool? = nil
    var bot_id: String? = nil
}

struct ModelOption: Codable, Hashable {
    let id: String
    let name: String
    /// Which agent CLI runs it ("claude-code", "agy"); nil for the provider's own models.
    var provider: String? = nil

    /// The name, with the CLI it runs on.
    var label: String {
        switch provider {
        case "claude-code": "\(name) · Claude Code"
        case "agy": "\(name) · Antigravity"
        default: name
        }
    }
}

/// True for a model an agent CLI runs ("claude-code:sonnet", "agy:…").
func isAgentModel(_ id: String?) -> Bool { id.map { $0.hasPrefix("claude-code:") || $0.hasPrefix("agy:") } ?? false }

/// An agent CLI on the server, as gorkd found it.
struct AgentCLI: Codable, Hashable, Identifiable {
    let id: String
    let name: String
    let installed: Bool
    var version: String? = nil
    var signedIn: Bool? = nil
    var error: String? = nil

    var ready: Bool { installed && error == nil && signedIn != false }
    var summary: String {
        if !installed { return "Not installed" }
        if let error { return error }
        return "Ready" + (version.map { " · \($0)" } ?? "")
    }
}

struct ModelSettings: Codable {
    var provider: String
    var providers: [ModelOption]
    var model: String
    var models: [ModelOption]
    var modelsError: String?
    var hasApiKey: Bool
    /// auto | on | off: whether bots get pictures (browser screenshots, attached photos). Auto follows the model.
    var vision: String? = nil
    var visionModel: Bool? = nil
    /// "opencode": OpenCode Go models run on `opencode serve` when it's installed; "direct": gorkd calls the API itself.
    var engine: String? = nil
    var agents: [AgentCLI]? = nil
}

/// Shown whenever a model is switched: chats aren't lost, but their history is sent again to the new model.
func modelSwitchWarning(_ name: String) -> String {
    "Existing chats will be sent to \(name) as fresh context the next time they continue, which can use more tokens."
}

/// One `data:` event from POST /api/conversations/:id/messages.
struct StreamEvent: Decodable {
    let user: Message?
    let delta: String?
    let done: Message?
    let error: String?
    let delegate: LiveDelegation?
    let delegateDelta: DelegateDelta?
    /// A round's stream broke and is being re-run: reset the streamed text to this.
    let rewind: String?
    let task: TaskCard?
    let shell: ShellCard?
    let step: Step?
    let browser: BrowserLive?
    /// A bot's checklist, whole, each time it changes.
    let plan: [PlanStep]?

    struct DelegateDelta: Decodable {
        let id: String
        let delta: String
    }
}

/// The bot's browser tab changed: a new screenshot is at api/browser/<conversation_id>.
struct BrowserLive: Decodable, Equatable {
    let conversation_id: Int
    let url: String
    let title: String
    let v: Double
}

struct APIError: LocalizedError {
    let message: String
    var errorDescription: String? { message }
}

enum API {
    static let serverKey = "serverURL"
    static var base: URL {
        URL(string: serverAddress(UserDefaults.standard.string(forKey: serverKey) ?? "") ?? "") ?? URL(string: LocalServer.url)!
    }

    /// A server address as typed ("100.64.0.5", "my-mac:7777", "https://gork.example.com/") made into a base URL
    /// ("http://100.64.0.5:7777"), or nil when it isn't one. No scheme means http; http without a port means gorkd's 7777.
    static func serverAddress(_ typed: String) -> String? {
        var s = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !s.isEmpty else { return nil }
        if !s.contains("://") { s = "http://" + s }
        guard var c = URLComponents(string: s), let scheme = c.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = c.host, !host.isEmpty else { return nil }
        c.scheme = scheme
        if c.port == nil, scheme == "http" { c.port = 7777 }
        c.path = ""; c.query = nil; c.fragment = nil; c.user = nil; c.password = nil
        return c.string
    }

    private static func request(_ method: String, _ path: String, body: Encodable? = nil) throws -> URLRequest {
        // appendingPathComponent would escape a "?", so paths with a query are resolved as a relative URL.
        var req = URLRequest(url: path.contains("?") ? URL(string: path, relativeTo: base)!.absoluteURL : base.appendingPathComponent(path))
        req.httpMethod = method
        if let body {
            req.setValue("application/json", forHTTPHeaderField: "content-type")
            req.httpBody = try JSONEncoder().encode(body)
        }
        return req
    }

    private static func check(_ data: Data, _ response: URLResponse) throws {
        guard let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) else { return }
        let msg = (try? JSONDecoder().decode([String: String].self, from: data))?["error"]
        throw APIError(message: msg ?? "Server error (\(http.statusCode))")
    }

    static func data(_ path: String) async throws -> Data {
        let (data, resp) = try await URLSession.shared.data(for: request("GET", path))
        try check(data, resp)
        return data
    }

    /// Fetches binary data with ETag conditional request; returns `.notModified` on HTTP 304 so callers skip decoding.
    enum ConditionalData { case modified(Data, String?), notModified }
    static func dataIfModified(_ path: String, etag: String?) async throws -> ConditionalData {
        var req = try request("GET", path)
        if let etag { req.setValue(etag, forHTTPHeaderField: "If-None-Match") }
        let (data, resp) = try await URLSession.shared.data(for: req)
        if let http = resp as? HTTPURLResponse, http.statusCode == 304 { return .notModified }
        try check(data, resp)
        return .modified(data, (resp as? HTTPURLResponse)?.value(forHTTPHeaderField: "ETag"))
    }

    static func get<T: Decodable>(_ path: String) async throws -> T {
        let (data, resp) = try await URLSession.shared.data(for: request("GET", path))
        try check(data, resp)
        return try JSONDecoder().decode(T.self, from: data)
    }

    @discardableResult
    static func send<T: Decodable>(_ method: String, _ path: String, body: Encodable? = nil) async throws -> T {
        let (data, resp) = try await URLSession.shared.data(for: request(method, path, body: body))
        try check(data, resp)
        return try JSONDecoder().decode(T.self, from: data)
    }

    /// gorkd's event stream. Ends when the connection drops; the caller reconnects.
    static func events() -> AsyncThrowingStream<GorkEvent, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    var req = try request("GET", "api/events")
                    req.timeoutInterval = 60 // gorkd pings every 15s
                    let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                    if let http = resp as? HTTPURLResponse, http.statusCode != 200 { throw APIError(message: "Events: HTTP \(http.statusCode)") }
                    for try await line in bytes.lines where line.hasPrefix("data: ") {
                        if let e = try? JSONDecoder().decode(GorkEvent.self, from: Data(line.dropFirst(6).utf8)) { continuation.yield(e) }
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    /// Uploads a file to attach. PDFs go with their text, read here, so the bot can read them.
    static func upload(_ file: URL) async throws -> FileRef {
        let bytes = try Data(contentsOf: file)
        let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
        let text = file.pathExtension.lowercased() == "pdf" ? PDFDocument(url: file)?.string : nil
        let boundary = "gork-\(UUID().uuidString)"
        var body = Data()
        func part(_ header: String, _ data: Data) {
            body.append("--\(boundary)\r\n\(header)\r\n\r\n".data(using: .utf8)!)
            body.append(data)
            body.append("\r\n".data(using: .utf8)!)
        }
        let name = file.lastPathComponent.replacingOccurrences(of: "\"", with: "")
        part("Content-Disposition: form-data; name=\"file\"; filename=\"\(name)\"\r\nContent-Type: \(mime)", bytes)
        if let text, !text.isEmpty { part("Content-Disposition: form-data; name=\"text\"", Data(text.utf8)) }
        body.append("--\(boundary)--\r\n".data(using: .utf8)!)
        var req = try request("POST", "api/files")
        req.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "content-type")
        req.httpBody = body
        let (data, resp) = try await URLSession.shared.data(for: req)
        try check(data, resp)
        return try JSONDecoder().decode(FileRef.self, from: data)
    }

    /// The full address of a gorkd file link.
    static func fileURL(_ ref: FileRef) -> URL? {
        URL(string: base.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + ref.url)
    }

    private struct ChatBody: Encodable { let content: String; let attachments: [FileRef]; var fresh: Bool? = nil }

    /// fresh: the model's context starts at this message (the quick bar's first ask); the chat keeps the earlier ones.
    static func chat(conversation: Int, content: String, files: [FileRef] = [], fresh: Bool = false) -> AsyncThrowingStream<StreamEvent, Error> {
        AsyncThrowingStream { continuation in
            let task = Task {
                do {
                    var req = try request("POST", "api/conversations/\(conversation)/messages", body: ChatBody(content: content, attachments: files, fresh: fresh ? true : nil))
                    req.timeoutInterval = 300 // idle limit; gorkd sends a heartbeat every 15s during long work
                    let (bytes, resp) = try await URLSession.shared.bytes(for: req)
                    if let http = resp as? HTTPURLResponse, http.statusCode != 200 {
                        var data = Data()
                        for try await b in bytes { data.append(b) }
                        try check(data, resp)
                    }
                    for try await line in bytes.lines where line.hasPrefix("data: ") {
                        let event = try JSONDecoder().decode(StreamEvent.self, from: Data(line.dropFirst(6).utf8))
                        continuation.yield(event)
                    }
                    continuation.finish()
                } catch {
                    continuation.finish(throwing: error)
                }
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }
}

/// How a skill id reads in the app. "machines" is the shell tool.
/// A tool group a skill can use (gorkd calls these a bot's skills).
func toolName(_ id: String) -> String { ["machines": "Shell", "google": "Google Workspace", "tools": "Utilities"][id] ?? id.capitalized }
