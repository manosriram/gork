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

/// Settings, a page like the others: three short groups (there are only a handful of settings, so no tabs),
/// labels right-aligned next to their controls as macOS forms do. The AI model and accounts are in Integrations.
struct SettingsPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @AppStorage("appearance") private var appearance = "system"
    @AppStorage(API.serverKey) private var serverURL = "http://127.0.0.1:7777"

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Settings").font(.ui(size: TextSize.title, weight: .semibold)).frame(height: 28)
                VStack(alignment: .leading, spacing: 20) {
                    SettingsGroup("Gork server") {
                        SettingsRow("Address") {
                            VStack(alignment: .leading, spacing: 4) {
                                TextField("", text: $serverURL, prompt: Text("http://127.0.0.1:7777"))
                                    .font(.code(size: TextSize.label)).boxed().frame(width: 280)
                                ServerStatus(url: serverURL)
                            }
                        }
                        RemoteAccess()
                    }
                    SettingsGroup("Appearance") {
                        SettingsRow("Theme") {
                            Segmented(options: [("system", "System"), ("light", "Light"), ("dark", "Dark")], selected: $appearance).fixedSize()
                                .padding(.top, 3)
                        }
                        if let gork = root.master {
                            SettingsRow("Gork") {
                                HStack(spacing: 10) {
                                    AvatarView(bot: gork, size: 28, idle: false)
                                    Button("Change Gork's look") { root.editor = .init(bot: gork) }.buttonStyle(SecondaryButton(height: 28))
                                }
                                .padding(.top, 1)
                            }
                        }
                    }
                    SettingsGroup("Shortcuts") {
                        shortcut("Quick bar", "⌥ Space", "Opens the quick bar from any app")
                        shortcut("Find", "⌘ K", "Opens the quick bar from inside Gork")
                        shortcut("New chat", "⌘ N", "Starts a new chat with the open bot")
                        shortcut("Incognito chat", "⇧ ⌘ N", "A chat that isn't saved")
                        shortcut("Theme", "⇧ ⌘ L", "Switches between light and dark")
                        shortcut("Settings", "⌘ ,", "Opens this page")
                    }
                }
                .frame(maxWidth: 640, alignment: .leading)
            }
            .padding(.horizontal, 32).padding(.vertical, 40)
            .frame(maxWidth: 880 + 64, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .thinScrollbar()
    }

    private func shortcut(_ name: String, _ keys: String, _ what: String) -> some View {
        SettingsRow(name) {
            HStack(spacing: 8) {
                Text(keys).font(.code(size: TextSize.meta, weight: .medium))
                    .padding(.horizontal, 6).padding(.vertical, 3)
                    .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(t.line))
                Text(what).font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
            }
            .padding(.top, 4)
        }
    }
}

/// A heading in small muted type, then its rows.
private struct SettingsGroup<C: View>: View {
    @Environment(\.theme) private var t
    let title: String
    let content: C
    init(_ title: String, @ViewBuilder content: () -> C) { self.title = title; self.content = content() }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(title).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted).accessibilityAddTraits(.isHeader)
            content
        }
    }
}

/// The label right-aligned in a 150pt column, so it sits next to its control; a hairline under the row.
private struct SettingsRow<C: View>: View {
    @Environment(\.theme) private var t
    let label: String
    let content: C
    init(_ label: String, @ViewBuilder content: () -> C) { self.label = label; self.content = content() }
    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            Text(label).font(.ui(size: TextSize.label, weight: .medium)).frame(width: 150, alignment: .trailing).padding(.top, 7)
            content.frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 10)
        .overlay(alignment: .bottom) { Rectangle().fill(t.isDark ? t.line : t.soft).frame(height: 1) }
    }
}

/// Under the address: whether gorkd answers there, and its version. Checked again shortly after the address is edited.
private struct ServerStatus: View {
    struct Health: Decodable { let version: String?; let build: String? }
    @Environment(\.theme) private var t
    let url: String
    @State private var health: Health?
    @State private var checked = false

    var body: some View {
        let app = Bundle.main.infoDictionary
        let mine = "This app: Gork \(app?["CFBundleShortVersionString"] as? String ?? "dev") (build \(app?["CFBundleVersion"] as? String ?? "?"))"
        HStack(spacing: 6) {
            Circle().fill(health != nil ? Theme.ok : checked ? Theme.danger : t.muted).frame(width: 7, height: 7)
            Text(health.map { "Connected, version \($0.version ?? "?")" } ?? (checked ? "Can't reach gorkd" : "Checking…"))
        }
        .font(.ui(size: TextSize.meta))
        .foregroundStyle(health != nil ? t.okText : checked ? t.dangerText : t.muted)
        .help(health.map { "gorkd \($0.version ?? "?") (build \($0.build ?? "?")). \(mine)" } ?? mine)
        .task(id: url) {
            if checked { try? await Task.sleep(for: .milliseconds(700)) }
            guard !Task.isCancelled else { return }
            health = try? await API.get("api/health")
            checked = true
        }
    }
}

/// Where your other devices (the phone app, another Mac) can reach this gorkd: over Tailscale, or only from here.
private struct RemoteAccess: View {
    struct Info: Decodable { let enabled: Bool; let url: String?; let owner: String? }
    @Environment(\.theme) private var t
    @State private var info: Info?

    var body: some View {
        SettingsRow("Remote access") {
            VStack(alignment: .leading, spacing: 4) {
                if let info, info.enabled, let url = info.url {
                    Text("Reachable over your tailnet at ").font(.ui(size: TextSize.label)) + Text(url).font(.code(size: TextSize.meta))
                    Text("Only devices signed in to Tailscale as \(info.owner ?? "you") get in.").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                } else {
                    Text(info == nil ? "Unknown" : "Only this computer can reach it. Start Tailscale and restart gorkd to use it from your phone.")
                        .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                }
            }
            .padding(.top, 7)
            .textSelection(.enabled)
        }
        .task { info = try? await API.get("api/remote") }
    }
}

/// The Mac's small segmented control, as the toolbar's page switcher draws it: a white pill on grey.
struct Segmented: View {
    @Environment(\.theme) private var t
    let options: [(String, String)]
    @Binding var selected: String
    /// Stretch to the width offered, the options sharing it evenly (a form field's width).
    var fill = false

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options, id: \.0) { id, label in
                let on = selected == id
                Button { selected = id } label: {
                    Text(label)
                        .font(.ui(size: TextSize.meta, weight: .medium))
                        .foregroundStyle(on ? t.ink : t.muted)
                        .padding(.horizontal, 10).frame(maxWidth: fill ? .infinity : nil, minHeight: 24, maxHeight: 24)
                        .background {
                            if on { RoundedRectangle(cornerRadius: 5).fill(t.isDark ? t.soft : .white).shadow(color: .black.opacity(0.08), radius: 1, y: 1) }
                        }
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain).pointerCursor()
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(2)
        .background(t.selected, in: RoundedRectangle(cornerRadius: 7))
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
