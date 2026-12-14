import AppKit
import SwiftUI

// MARK: - Google (Settings › Google): OAuth client + connected accounts for Calendar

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
            let r: [String: String] = try await API.send("POST", "api/google/connect")
            if let s = r["url"], let url = URL(string: s) { NSWorkspace.shared.open(url) }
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
                            .foregroundStyle(a.needs_reconnect == true ? Color(hex: "#D08A2E") : t.muted)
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
                Text(e).font(.ui(size: 12)).foregroundStyle(Color(hex: "#D08A2E")).textSelection(.enabled)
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
