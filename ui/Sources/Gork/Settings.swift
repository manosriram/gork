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
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @AppStorage(API.serverKey) private var serverURL = "http://127.0.0.1:7777"
    @AppStorage("appearance") private var appearance = "system"

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Settings").font(.ui(size: TextSize.display, weight: .bold)).tracking(-0.6)
                    Text("This Mac app. The AI model, accounts and connected services are in Integrations.")
                        .font(.ui(size: TextSize.lead)).foregroundStyle(t.muted)
                }
                .textSelection(.enabled)
                look
                server
            }
            .padding(.horizontal, 44).padding(.top, 52).padding(.bottom, 36)
            .frame(maxWidth: 820, alignment: .leading)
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
            HStack {
                Text("Theme").font(.ui(size: TextSize.body)).foregroundStyle(t.muted)
                Spacer()
                HStack(spacing: 0) {
                    ForEach([("light", "Light"), ("dark", "Dark"), ("system", "System")], id: \.0) { id, label in
                        let on = appearance == id
                        Button { appearance = id } label: {
                            Text(label)
                                .font(.ui(size: TextSize.label, weight: on ? .semibold : .medium))
                                .padding(.horizontal, 14).frame(height: 30)
                                .background(on ? t.card : .clear, in: RoundedRectangle(cornerRadius: Radius.sm))
                                .shadow(color: .black.opacity(on ? 0.08 : 0), radius: 2, y: 1)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).pointerCursor()
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                }
                .padding(3)
                .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg))
            }
            if let gork = root.bots.first(where: \.isMaster) {
                HStack(spacing: 10) {
                    Text("Gork").font(.ui(size: TextSize.body)).foregroundStyle(t.muted)
                    Spacer()
                    AvatarView(bot: gork, size: 36)
                    Text("\(Clay.gork.name) · Circle · Attentive, its own look").font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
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
                    Labeled("Pictures") {
                        Dropdown(options: [("auto", st.visionModel == true ? "Auto (model sees them)" : "Auto (text only)"), ("on", "Always send"), ("off", "Never send")], selected: st.vision ?? "auto") { id in
                            Task { await m.update(["vision": id], done: id == "off" ? "Bots won't get pictures" : "Saved") }
                        }
                    }
                    .frame(maxWidth: 200)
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
                .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                .textSelection(.enabled)
        }
        .confirm($m.pendingModel, title: { "Switch to \($0.name)?" }, message: { modelSwitchWarning($0.name) }, action: "Switch", destructive: false) { model in
            Task { await m.update(["model": model.id], done: "Now using \(model.name)") }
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
                Text(title).font(.ui(size: TextSize.subhead, weight: .semibold))
                if let sub { Text(sub).font(.ui(size: TextSize.label)).foregroundStyle(t.muted) }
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
            Text(label).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted)
            content
        }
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
                    Text("Your other devices can reach it at ").font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                        + Text(url).font(.code(size: 13)).foregroundStyle(t.ink)
                }
                .textSelection(.enabled)
                Text("Only devices signed in to Tailscale as \(info.owner ?? "you") get in.").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
            } else if info != nil {
                Text("Only this computer can reach it. Start Tailscale and restart gorkd to use it from your phone.")
                    .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
            }
            Text(versions).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).textSelection(.enabled)
        }
        .task { info = try? await API.get("api/remote"); health = try? await API.get("api/health") }
    }
}
