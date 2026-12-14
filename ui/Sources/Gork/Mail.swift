import SwiftUI

// MARK: - Email accounts (Settings › Email)

struct MailServer: Codable, Hashable { let host: String; let port: Int }
struct MailProvider: Codable, Hashable, Identifiable { let id: String; let name: String; let imap: MailServer; let smtp: MailServer; let help: String }
struct MailAccount: Codable, Hashable, Identifiable { let id: String; let email: String; let label: String; let provider: String; let username: String; let imap: MailServer; let smtp: MailServer }
private struct MailState: Codable { let providers: [MailProvider]; let accounts: [MailAccount] }

@MainActor
final class MailModel: ObservableObject {
    @Published var providers: [MailProvider] = []
    @Published var accounts: [MailAccount] = []
    @Published var adding = false
    @Published var busy = false
    @Published var error: String?
    @Published var removing: MailAccount?
    // New-account form
    @Published var provider = "gmail"
    @Published var email = ""
    @Published var password = ""
    @Published var label = ""
    @Published var username = ""
    @Published var imapHost = ""
    @Published var imapPort = "993"
    @Published var smtpHost = ""
    @Published var smtpPort = "465"

    var current: MailProvider? { providers.first { $0.id == provider } }
    var canConnect: Bool {
        !email.isEmpty && !password.isEmpty && (provider != "custom" || (!imapHost.isEmpty && !smtpHost.isEmpty && Int(imapPort) != nil && Int(smtpPort) != nil))
    }

    func load() async {
        do {
            let s: MailState = try await API.get("api/mail")
            providers = s.providers
            accounts = s.accounts
        } catch {
            self.error = error.localizedDescription
        }
    }

    func connect() async {
        struct Body: Encodable { let provider, email, password, label, username, imap_host, smtp_host: String; let imap_port, smtp_port: Int }
        busy = true
        error = nil
        defer { busy = false }
        do {
            let _: MailAccount = try await API.send("POST", "api/mail/accounts", body: Body(
                provider: provider, email: email, password: password, label: label, username: username,
                imap_host: imapHost, smtp_host: smtpHost, imap_port: Int(imapPort) ?? 0, smtp_port: Int(smtpPort) ?? 0))
            adding = false
            email = ""; password = ""; label = ""; username = ""; imapHost = ""; smtpHost = ""
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }

    func remove(_ a: MailAccount) async {
        do {
            let _: [String: Bool] = try await API.send("DELETE", "api/mail/accounts/\(a.id)")
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct EmailSettings: View {
    @Environment(\.theme) private var t
    @StateObject private var m = MailModel()

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Email").font(.ui(size: 16, weight: .semibold))
                    Text("Accounts your bots can read, draft and send from. Sending always shows you the message first, unless Auto mode is on and you've written to that person before.")
                        .font(.ui(size: 13)).foregroundStyle(t.muted)
                }
                .textSelection(.enabled)
                Spacer(minLength: 16)
                if !m.adding {
                    Button { m.adding = true; m.error = nil } label: { Label("Add account", systemImage: "plus") }
                        .buttonStyle(PrimaryButton(height: 34))
                }
            }
            ForEach(m.accounts) { a in
                HStack(spacing: 12) {
                    Image(systemName: "envelope.fill")
                        .font(.ui(size: 13))
                        .frame(width: 32, height: 32)
                        .background(t.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 9))
                        .foregroundStyle(t.accent)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(a.email).font(.ui(size: 14, weight: .semibold))
                        Text("\(a.label) · \(a.imap.host)").font(.ui(size: 12)).foregroundStyle(t.muted)
                    }
                    Spacer()
                    Button { m.removing = a } label: { Image(systemName: "trash") }
                        .buttonStyle(IconButton()).help("Disconnect \(a.email)")
                }
                .padding(10)
                .background(t.soft, in: RoundedRectangle(cornerRadius: 12))
            }
            if m.accounts.isEmpty && !m.adding {
                Text("No accounts yet.").font(.ui(size: 13)).foregroundStyle(t.muted)
            }
            if m.adding { form }
            if let e = m.error {
                Text(e).font(.ui(size: 12)).foregroundStyle(Color(hex: "#D08A2E")).textSelection(.enabled)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(t)
        .task { await m.load() }
        .alert("Disconnect \(m.removing?.email ?? "")?", isPresented: Binding(get: { m.removing != nil }, set: { if !$0 { m.removing = nil } }), presenting: m.removing) { a in
            Button("Disconnect", role: .destructive) { Task { await m.remove(a) } }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("Bots won't be able to use it. Your mail stays on the server.")
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 12) {
                field("Provider") {
                    Dropdown(options: m.providers.map { ($0.id, $0.name) }, selected: m.provider) { id in
                        m.provider = id
                        if let p = m.current { m.imapPort = String(p.imap.port); m.smtpPort = String(p.smtp.port) }
                    }
                }
                .frame(maxWidth: 200)
                field("Email address") { FieldBox { TextField("", text: $m.email, prompt: Text("you@example.com").foregroundStyle(t.muted)) } }
                field(m.provider == "custom" ? "Password" : "App password") { FieldBox { SecureField("", text: $m.password) } }
                field("Name (optional)") { FieldBox { TextField("", text: $m.label, prompt: Text(m.current?.name ?? "").foregroundStyle(t.muted)) } }
                    .frame(maxWidth: 170)
            }
            if m.provider == "custom" {
                HStack(alignment: .top, spacing: 12) {
                    field("IMAP server") { FieldBox { TextField("", text: $m.imapHost, prompt: Text("imap.example.com").foregroundStyle(t.muted)) } }
                    field("Port") { FieldBox { TextField("", text: $m.imapPort) } }.frame(width: 80)
                    field("SMTP server") { FieldBox { TextField("", text: $m.smtpHost, prompt: Text("smtp.example.com").foregroundStyle(t.muted)) } }
                    field("Port") { FieldBox { TextField("", text: $m.smtpPort) } }.frame(width: 80)
                    field("Username (if not the email)") { FieldBox { TextField("", text: $m.username) } }
                }
            }
            if let help = m.current?.help { Text(help).font(.ui(size: 12)).foregroundStyle(t.muted).textSelection(.enabled) }
            HStack(spacing: 8) {
                Button(m.busy ? "Checking sign-in…" : "Connect") { Task { await m.connect() } }
                    .buttonStyle(PrimaryButton(height: 34))
                    .disabled(!m.canConnect || m.busy)
                Button("Cancel") { m.adding = false; m.error = nil }
                    .buttonStyle(SecondaryButton(height: 34))
                if m.busy { ProgressView().controlSize(.small) }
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
