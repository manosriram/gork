import SwiftUI

// MARK: - Settings

@MainActor
final class SettingsModel: ObservableObject {
    @Published var settings: ModelSettings?
    @Published var apiKey = ""
    @Published var pendingModel: ModelOption? // waiting for the user to confirm the switch
    @Published var status: String?

    func load() async {
        do {
            settings = try await API.get("api/settings")
            status = settings?.modelsError
        } catch {
            status = "Can't reach gorkd: \(error.localizedDescription)"
        }
    }

    func update(_ body: [String: String], done: String) async {
        do {
            let _: [String: Bool] = try await API.send("PUT", "api/settings", body: body)
            await load()
            status = done
        } catch {
            status = error.localizedDescription
        }
    }

    func saveKey() async {
        guard !apiKey.isEmpty else { return }
        await update(["apiKey": apiKey], done: "API key saved")
        if status == "API key saved" { apiKey = "" }
    }
}

struct SettingsPage: View {
    @Environment(\.theme) private var t
    @AppStorage(API.serverKey) private var serverURL = "http://127.0.0.1:7777"
    @AppStorage("appearance") private var appearance = "system"

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Settings").font(.ui(size: 28, weight: .bold)).tracking(-0.6)
                    Text("This Mac app. The AI model, accounts and connected services are in Integrations.")
                        .font(.ui(size: 15)).foregroundStyle(t.muted)
                }
                .textSelection(.enabled)
                HStack(alignment: .top, spacing: 18) {
                    look
                    server
                }
                .fixedSize(horizontal: false, vertical: true) // both cards take the taller one's height
            }
            .padding(.horizontal, 44).padding(.top, 52).padding(.bottom, 36)
            .frame(maxWidth: 1100, alignment: .leading)
        }
    }

    private var server: some View {
        SettingsSection("Gork server", "Where gorkd runs. Use its Tailscale name to reach another machine.") {
            FieldBox { TextField("", text: $serverURL, prompt: Text("http://127.0.0.1:7777").foregroundStyle(t.muted)) }
            RemoteStatus()
        }
    }

    private var look: some View {
        SettingsSection("Appearance", nil) {
            HStack(spacing: 10) {
                ForEach([("light", "Light"), ("dark", "Dark"), ("system", "System")], id: \.0) { id, label in
                    Button { appearance = id } label: {
                        VStack(alignment: .leading, spacing: 8) {
                            ThemeSwatch(mode: id, accent: Color(hex: id == "dark" ? "#F4F4F5" : "#141416"))
                            Text(label).font(.ui(size: 13, weight: .medium)).foregroundStyle(t.ink)
                        }
                        .padding(8)
                        .background(t.card, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(appearance == id ? t.accent : t.line, lineWidth: 2))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).pointerCursor()
                }
            }
        }
    }
}

/// The AI model every bot thinks with (gorkd's settings). Shown in Integrations.
struct BrainSettings: View {
    @Environment(\.theme) private var t
    @StateObject private var m = SettingsModel()

    var body: some View {
        SettingsSection("Brain", "The AI model your bots think with.") {
            if let st = m.settings {
                HStack(alignment: .top, spacing: 12) {
                    Labeled("Provider") {
                        Dropdown(options: st.providers.map { ($0.id, $0.name) }, selected: st.provider) { id in
                            Task { await m.update(["provider": id], done: "Saved") }
                        }
                    }
                    .frame(maxWidth: 220)
                    Labeled("Default model") {
                        Dropdown(options: st.models.map { ($0.id, $0.name) }, selected: st.model, placeholder: "No models available") { id in
                            if id != st.model { m.pendingModel = st.models.first { $0.id == id } }
                        }
                    }
                    .frame(maxWidth: 280)
                    Labeled("API key") {
                        HStack(spacing: 10) {
                            FieldBox {
                                SecureField("", text: $m.apiKey, prompt: Text(st.hasApiKey ? "Saved — type to replace" : "Paste your OpenCode Go key").foregroundStyle(t.muted))
                                    .onSubmit { Task { await m.saveKey() } }
                            }
                            Button("Save key") { Task { await m.saveKey() } }
                                .buttonStyle(PrimaryButton(height: 40))
                                .disabled(m.apiKey.isEmpty)
                        }
                    }
                }
            }
            Text(m.status ?? "Each bot can use a different model in its own settings.")
                .font(.ui(size: 12)).foregroundStyle(t.muted)
                .textSelection(.enabled)
        }
        .alert(
            "Switch to \(m.pendingModel?.name ?? "")?",
            isPresented: Binding(get: { m.pendingModel != nil }, set: { if !$0 { m.pendingModel = nil } }),
            presenting: m.pendingModel
        ) { model in
            Button("Switch") { Task { await m.update(["model": model.id], done: "Now using \(model.name)") } }
            Button("Cancel", role: .cancel) {}
        } message: { model in
            Text(modelSwitchWarning(model.name))
        }
        .task { await m.load() }
    }
}

/// A titled card, the building block of Settings and Integrations.
struct SettingsSection<C: View>: View {
    @Environment(\.theme) private var t
    let title: String
    let sub: String?
    let content: C
    init(_ title: String, _ sub: String?, @ViewBuilder content: () -> C) { self.title = title; self.sub = sub; self.content = content() }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.ui(size: 16, weight: .semibold))
                if let sub { Text(sub).font(.ui(size: 13)).foregroundStyle(t.muted) }
            }
            .textSelection(.enabled) // headings and descriptions can be copied
            content
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .card(t)
    }
}

struct Labeled<C: View>: View {
    @Environment(\.theme) private var t
    let label: String
    let content: C
    init(_ label: String, @ViewBuilder content: () -> C) { self.label = label; self.content = content() }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.ui(size: 12, weight: .semibold)).foregroundStyle(t.muted)
            content
        }
    }
}

/// Mini window preview for the theme picker.
private struct ThemeSwatch: View {
    let mode: String
    let accent: Color

    var body: some View {
        let light = Color(hex: "#F7F7F8"), dark = Color(hex: "#111113")
        ZStack(alignment: .topLeading) {
            if mode == "system" {
                HStack(spacing: 0) { light; dark }
            } else {
                mode == "dark" ? dark : light
            }
            VStack(alignment: .leading, spacing: 6) {
                Capsule().fill(accent).frame(width: 52, height: 6)
                Capsule().fill(mode == "dark" ? Color(hex: "#26262B") : Color(hex: "#E1E1E5")).frame(width: 70, height: 6)
            }
            .padding(9)
        }
        .frame(width: 110, height: 58)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color(hex: "#E1E1E5")))
    }
}

/// Where your other devices (the phone app, another Mac) can reach this gorkd over Tailscale.
private struct RemoteStatus: View {
    struct Info: Decodable { let enabled: Bool; let url: String?; let owner: String? }
    struct Health: Decodable { let version: String?; let build: String? }
    @Environment(\.theme) private var t
    @State private var info: Info?
    @State private var health: Health?

    private var versions: String {
        let app = Bundle.main.infoDictionary
        let mine = "Gork \(app?["CFBundleShortVersionString"] as? String ?? "dev") (build \(app?["CFBundleVersion"] as? String ?? "?"))"
        guard let v = health?.version else { return mine }
        return mine + " · gorkd \(v) (build \(health?.build ?? "?"))"
    }

    var body: some View {
        Group {
            if let info, info.enabled, let url = info.url {
                HStack(spacing: 8) {
                    Circle().fill(Color(hex: "#2B8A3E")).frame(width: 8, height: 8)
                    Text("Your other devices can reach it at ").font(.ui(size: 13)).foregroundStyle(t.muted)
                        + Text(url).font(.system(size: 13, design: .monospaced)).foregroundStyle(t.ink)
                }
                .textSelection(.enabled)
                Text("Only devices signed in to Tailscale as \(info.owner ?? "you") get in.").font(.ui(size: 12)).foregroundStyle(t.muted)
            } else if info != nil {
                Text("Only this computer can reach it. Start Tailscale and restart gorkd to use it from your phone.")
                    .font(.ui(size: 13)).foregroundStyle(t.muted)
            }
            Text(versions).font(.ui(size: 12)).foregroundStyle(t.muted).textSelection(.enabled)
        }
        .task { info = try? await API.get("api/remote"); health = try? await API.get("api/health") }
    }
}
