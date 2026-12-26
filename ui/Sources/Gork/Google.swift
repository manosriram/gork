import AppKit
import Network
import SwiftUI

// MARK: - Google (Integrations › Google): OAuth client + connected accounts for Calendar and Drive

private struct GoogleState: Codable {
    struct Account: Codable, Hashable, Identifiable { let email: String; var needs_reconnect: Bool? = nil; var drive: Bool? = nil; var storage: String? = nil; var id: String { email } }
    let client_id: String?
    let accounts: [Account]
}

@MainActor
final class GoogleModel: ObservableObject {
    @Published fileprivate var state: GoogleState?
    @Published var clientId = ""
    @Published var clientSecret = ""
    @Published var editingClient = false
    @Published var busy = false
    @Published var error: String?
    @Published var removing: String?

    func load() async {
        do { state = try await API.get("api/google") } catch { self.error = error.localizedDescription }
    }

    func saveClient() async {
        do {
            let _: [String: Bool] = try await API.send("PUT", "api/google/client", body: ["client_id": clientId, "client_secret": clientSecret])
            clientId = ""; clientSecret = ""; editingClient = false; error = nil
            await load()
        } catch { self.error = error.localizedDescription }
    }

    /// Opens Google's sign-in in the browser; gorkd finishes it and sends google_changed.
    func connect() async {
        busy = true
        defer { busy = false }
        do {
            // Google returns the sign-in to 127.0.0.1 on this Mac; gorkd may be on another machine, so catch it here and pass it on.
            let relay = try SignInRelay(name: "google", host: "127.0.0.1")
            let r: [String: String] = try await API.send("POST", "api/google/connect", body: ["redirect": relay.redirect])
            if let s = r["url"], let url = URL(string: s) { relay.start(); NSWorkspace.shared.open(url) } else { relay.stop() }
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    func remove(_ email: String) async {
        do {
            let _: [String: Bool] = try await API.send("DELETE", "api/google/accounts/\(email)")
            await load()
        } catch { self.error = error.localizedDescription }
    }
}

struct GoogleSettings: View {
    @Environment(\.theme) private var t
    @EnvironmentObject private var root: RootModel
    @StateObject private var m = GoogleModel()

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Google").font(.ui(size: TextSize.subhead, weight: .semibold))
                    Text("Calendar and Drive for Gork and its skills. Inviting people, deleting events and moving files ask you first, unless Auto mode is on. Deleting files and making public links always ask.")
                        .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                }
                .textSelection(.enabled)
                Spacer(minLength: 16)
                if m.state?.client_id != nil && !m.editingClient {
                    Button { Task { await m.connect() } } label: { Label(m.busy ? "Opening…" : "Connect Google", systemImage: "plus") }
                        .buttonStyle(PrimaryButton(height: 34))
                        .disabled(m.busy)
                }
            }
            ForEach(m.state?.accounts ?? []) { a in
                HStack(spacing: 12) {
                    Image(systemName: "calendar")
                        .font(.ui(size: TextSize.label))
                        .frame(width: 32, height: 32)
                        .background(t.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: Radius.md))
                        .foregroundStyle(t.link)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(a.email).font(.ui(size: TextSize.body, weight: .semibold))
                        Text(a.needs_reconnect == true ? "Signed out by Google — connect again" : a.drive == true ? "Calendar and Drive" + (a.storage.map { " · \($0)" } ?? "") : "Calendar only. Reconnect and tick the Drive box to add Drive.")
                            .font(.ui(size: TextSize.meta))
                            .foregroundStyle(a.needs_reconnect == true ? Theme.attention : t.muted)
                    }
                    Spacer()
                    if a.needs_reconnect == true || a.drive != true {
                        Button("Reconnect") { Task { await m.connect() } }.buttonStyle(SecondaryButton(height: 30))
                    }
                    Button { m.removing = a.email } label: { Image(systemName: "trash") }
                        .buttonStyle(IconButton()).help("Disconnect \(a.email)")
                }
                .padding(10)
                .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg))
            }
            if m.state != nil && (m.state?.client_id == nil || m.editingClient) {
                clientForm
            } else if let id = m.state?.client_id {
                HStack(spacing: 6) {
                    Text("OAuth client: \(id.prefix(18))…").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                    Button("Change") { m.editingClient = true }.buttonStyle(.plain).pointerCursor().font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.link).pointerCursor()
                }
            }
            if let e = m.error {
                Text(e).font(.ui(size: TextSize.meta)).foregroundStyle(t.attentionText).textSelection(.enabled)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(t)
        .task { await m.load() }
        .onChange(of: root.googleTick) { Task { await m.load() } }
        .confirm($m.removing, title: { "Disconnect \($0)?" }, message: { _ in "Gork's access to this Google account is revoked. Your calendar and files aren't changed." }, action: "Disconnect") { email in
            Task { await m.remove(email) }
        }
    }

    private var clientForm: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                field("Client ID") { FieldBox { TextField("", text: $m.clientId, prompt: Text("…apps.googleusercontent.com").foregroundStyle(t.muted)) } }
                field("Client secret") { FieldBox { SecureField("", text: $m.clientSecret) } }
                    .frame(maxWidth: 260)
            }
            Text("From Google Cloud › Google Auth Platform › Clients (a Desktop app client). For Drive, also enable the Google Drive, Drive MCP, Google Docs and Google Sheets APIs there. Stored in your Keychain.")
                .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).textSelection(.enabled)
            HStack(spacing: 8) {
                Button("Save") { Task { await m.saveClient() } }
                    .buttonStyle(PrimaryButton(height: 34))
                    .disabled(m.clientId.isEmpty || m.clientSecret.isEmpty)
                if m.editingClient {
                    Button("Cancel") { m.editingClient = false }.buttonStyle(SecondaryButton(height: 34))
                }
            }
        }
        .padding(14)
        .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg))
    }

    private func field<C: View>(_ label: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
            content()
        }
    }
}

/// One-shot loopback listener for a sign-in's return (Google, Swiggy): forwards the query to gorkd's
/// /api/<name>/callback and shows the browser gorkd's answer. Closes after one sign-in, or after 15 minutes.
final class SignInRelay {
    private let listener: NWListener
    private let name: String
    let redirect: String
    private var keep: SignInRelay?

    /// `host` is what the redirect says: Google wants 127.0.0.1, Swiggy wants localhost. Either way it listens on 127.0.0.1.
    init(name: String, host: String) throws {
        self.name = name
        let port = try Self.freePort()
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
        listener = try NWListener(using: params)
        redirect = "http://\(host):\(port)/\(name)"
    }

    /// The URL has to be known before Google's page opens, so ask the system for a free loopback port up front.
    private static func freePort() throws -> UInt16 {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(fd) }
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        var len = socklen_t(MemoryLayout<sockaddr_in>.size)
        let ok = withUnsafeMutablePointer(to: &addr) { p in
            p.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, len) == 0 && getsockname(fd, $0, &len) == 0 }
        }
        guard ok, addr.sin_port != 0 else { throw APIError(message: "Couldn't open a local port for the sign-in") }
        return UInt16(bigEndian: addr.sin_port)
    }

    func start() {
        listener.newConnectionHandler = { [weak self] conn in
            conn.start(queue: .main)
            conn.receive(minimumIncompleteLength: 1, maximumLength: 16384) { data, _, _, _ in
                let line = data.flatMap { String(decoding: $0, as: UTF8.self).split(separator: "\r\n").first } ?? ""
                let parts = line.split(separator: " ")
                let reply = { (status: String, body: Data) in
                    var out = Data("HTTP/1.1 \(status)\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8)
                    out.append(body)
                    conn.send(content: out, completion: .contentProcessed { _ in conn.cancel() })
                }
                guard let name = self?.name else { return reply("404 Not Found", Data()) }
                // Only the sign-in return itself: GET /<name>?state=…&code=… (browsers also ask for /favicon.ico).
                guard parts.count >= 2, parts[0] == "GET", parts[1].hasPrefix("/\(name)?") else { return reply("404 Not Found", Data()) }
                let query = parts[1].dropFirst("/\(name)".count)
                let done = { self?.stop() }
                Task { @MainActor in
                    let page = (try? await API.data("api/\(name)/callback\(query)")) ?? Data("<p>Couldn't reach Gork to finish the sign-in. Click Connect again.</p>".utf8)
                    reply("200 OK", page)
                    done()
                }
            }
        }
        listener.start(queue: .main)
        keep = self // stays alive until the sign-in comes back or times out
        DispatchQueue.main.asyncAfter(deadline: .now() + 15 * 60) { [weak self] in self?.stop() }
    }

    func stop() { listener.cancel(); keep = nil }
}
