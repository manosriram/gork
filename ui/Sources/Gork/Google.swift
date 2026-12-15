import AppKit
import Network
import SwiftUI

// MARK: - Google (Integrations › Google): OAuth client + connected accounts for Calendar

private struct GoogleState: Codable {
    struct Account: Codable, Hashable, Identifiable { let email: String; var needs_reconnect: Bool? = nil; var id: String { email } }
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
            let relay = try GoogleRelay()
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
                    Text("Google").font(.ui(size: 16, weight: .semibold))
                    Text("Calendar for your bots. Inviting people or deleting events asks you first, unless Auto mode is on.")
                        .font(.ui(size: 13)).foregroundStyle(t.muted)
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
                        .font(.ui(size: 13))
                        .frame(width: 32, height: 32)
                        .background(t.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 9))
                        .foregroundStyle(t.accent)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(a.email).font(.ui(size: 14, weight: .semibold))
                        Text(a.needs_reconnect == true ? "Signed out by Google — connect again" : "Google Calendar")
                            .font(.ui(size: 12))
                            .foregroundStyle(a.needs_reconnect == true ? Theme.attention : t.muted)
                    }
                    Spacer()
                    if a.needs_reconnect == true {
                        Button("Reconnect") { Task { await m.connect() } }.buttonStyle(SecondaryButton(height: 30))
                    }
                    Button { m.removing = a.email } label: { Image(systemName: "trash") }
                        .buttonStyle(IconButton()).help("Disconnect \(a.email)")
                }
                .padding(10)
                .background(t.soft, in: RoundedRectangle(cornerRadius: 12))
            }
            if m.state != nil && (m.state?.client_id == nil || m.editingClient) {
                clientForm
            } else if let id = m.state?.client_id {
                HStack(spacing: 6) {
                    Text("OAuth client: \(id.prefix(18))…").font(.ui(size: 12)).foregroundStyle(t.muted)
                    Button("Change") { m.editingClient = true }.buttonStyle(.plain).pointerCursor().font(.ui(size: 12, weight: .medium)).foregroundStyle(t.accent).pointerCursor()
                }
            }
            if let e = m.error {
                Text(e).font(.ui(size: 12)).foregroundStyle(Theme.attention).textSelection(.enabled)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(t)
        .task { await m.load() }
        .onChange(of: root.googleTick) { Task { await m.load() } }
        .alert("Disconnect \(m.removing ?? "")?", isPresented: Binding(get: { m.removing != nil }, set: { if !$0 { m.removing = nil } }), presenting: m.removing) { email in
            Button("Disconnect", role: .destructive) { Task { await m.remove(email) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Gork's access to this Google account is revoked. Your calendar isn't changed.")
        }
    }

    private var clientForm: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                field("Client ID") { FieldBox { TextField("", text: $m.clientId, prompt: Text("…apps.googleusercontent.com").foregroundStyle(t.muted)) } }
                field("Client secret") { FieldBox { SecureField("", text: $m.clientSecret) } }
                    .frame(maxWidth: 260)
            }
            Text("From Google Cloud › Google Auth Platform › Clients (a Desktop app client). Stored in your Keychain.")
                .font(.ui(size: 12)).foregroundStyle(t.muted).textSelection(.enabled)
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
        .background(t.soft, in: RoundedRectangle(cornerRadius: 12))
    }

    private func field<C: View>(_ label: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.ui(size: 12, weight: .semibold)).foregroundStyle(t.muted)
            content()
        }
    }
}

/// One-shot loopback listener for Google's sign-in return: forwards the query to gorkd's /api/google/callback and
/// shows the browser gorkd's answer. Closes after one sign-in, or after 15 minutes.
final class GoogleRelay {
    private let listener: NWListener
    let redirect: String
    private var keep: GoogleRelay?

    init() throws {
        let port = try Self.freePort()
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port)!)
        listener = try NWListener(using: params)
        redirect = "http://127.0.0.1:\(port)/google"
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
        guard ok, addr.sin_port != 0 else { throw APIError(message: "Couldn't open a local port for the Google sign-in") }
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
                // Only the sign-in return itself: GET /google?state=…&code=… (browsers also ask for /favicon.ico).
                guard parts.count >= 2, parts[0] == "GET", parts[1].hasPrefix("/google?") else { return reply("404 Not Found", Data()) }
                let query = parts[1].dropFirst("/google".count)
                let done = { self?.stop() }
                Task { @MainActor in
                    let page = (try? await API.data("api/google/callback\(query)")) ?? Data("<p>Couldn't reach Gork to finish the sign-in. Click Connect Google again.</p>".utf8)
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
