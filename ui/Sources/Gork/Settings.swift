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

/// Settings is its own window, opened with ⌘, or the toolbar's gear, with icon tabs on top as Mac apps do it.
/// It is for this Mac app; the AI model, accounts and connected services are in Integrations.
struct SettingsWindow: View {
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        let t = Theme(dark: scheme == .dark)
        TabView {
            GeneralSettings().tabItem { Label("General", systemImage: "gearshape") }
            ServerSettings().tabItem { Label("Server", systemImage: "server.rack") }
            ShortcutSettings().tabItem { Label("Shortcuts", systemImage: "command") }
        }
        .frame(width: 620)
        .foregroundStyle(t.ink)
        .tint(t.accent)
        .environment(\.theme, t)
    }
}

private struct GeneralSettings: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @AppStorage("appearance") private var appearance = "system"
    @State private var editing: Bot?

    var body: some View {
        SettingsForm {
            SettingsGroup("Appearance") {
                SettingsRow("Theme") {
                    Segmented(options: [("system", "System"), ("light", "Light"), ("dark", "Dark")], selected: $appearance)
                }
                if let gork = root.master {
                    SettingsRow("Gork") {
                        HStack(spacing: 10) {
                            AvatarView(bot: gork, size: 28, idle: false)
                            Button("Edit") { editing = gork }
                                .buttonStyle(SecondaryButton(height: 28))
                                .accessibilityLabel("Edit Gork")
                        }
                    }
                }
            }
            if !root.bots.isEmpty { ToolbarBotsPicker() }
        }
        // Over this window, not the main one (root.editor), so saving or cancelling comes back to Settings.
        .sheet(item: $editing) { bot in
            BotEditor(bot: bot) { saved in
                editing = nil
                if saved != nil { Task { await root.load() } }
            }
            .environment(\.theme, t)
            .scrollIndicators(.never) // as in the main window
        }
    }
}

/// Pick which bots have a tab in the toolbar. The list keeps its height and its order: it scrolls, and a ticked bot doesn't move.
private struct ToolbarBotsPicker: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @AppStorage(ToolbarBots.key) private var chosen: String?
    @State private var query = ""

    var body: some View {
        let (tabs, rest) = ToolbarBots.split(root.bots, chosen: chosen)
        let full = tabs.count >= ToolbarBots.max
        let found = (tabs.filter(\.isMaster) + root.bots.filter { !$0.isMaster }).filter { $0.matches(query) }
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text("Bots in the toolbar").font(.ui(size: TextSize.meta, weight: .semibold))
                Spacer()
                Text("\(tabs.count) of \(ToolbarBots.max)").font(.ui(size: TextSize.meta, weight: .medium))
            }
            .foregroundStyle(t.muted)
            Text(rest.isEmpty ? "Every bot is in the toolbar." : full ? "The toolbar is full. Turn one off to add another."
                 : "You can add \(ToolbarBots.max - tabs.count) more. The rest stay under More.")
                .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                .padding(.top, 6).padding(.bottom, 10)
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Image(systemName: "magnifyingglass").foregroundStyle(t.muted).accessibilityHidden(true)
                    TextField("Find a bot", text: $query).textFieldStyle(.plain)
                        .onExitCommand { query = "" }
                }
                .font(.ui(size: TextSize.label))
                .padding(.horizontal, 14).frame(height: 36)
                Rectangle().fill(t.line).frame(height: 1)
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(found) { bot in
                            let on = tabs.contains { $0.id == bot.id }
                            row(bot, on: on).disabled(bot.isMaster || (full && !on))
                        }
                    }
                    if found.isEmpty {
                        Text("No bots match “\(query)”").font(.ui(size: TextSize.label)).foregroundStyle(t.muted).padding(20)
                    }
                }
                .frame(height: 240)
            }
            .clipShape(RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(t.line))
        }
    }

    private func row(_ bot: Bot, on: Bool) -> some View {
        Toggle(isOn: Binding(get: { on }, set: { _ in chosen = ToolbarBots.toggle(bot, in: root.bots, chosen: chosen) })) {
            HStack(spacing: 12) {
                Disc(bot: bot, size: 43)
                Text(bot.name).font(.ui(size: TextSize.label, weight: .medium)).lineLimit(1)
                Text(bot.role).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
                Spacer(minLength: 0)
                if bot.isMaster { Text("Always shown").font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted) }
            }
            .padding(.leading, 6)
            .contentShape(Rectangle())
        }
        .toggleStyle(.checkbox)
        .padding(.horizontal, 14).frame(height: 44)
        .overlay(alignment: .bottom) { Rectangle().fill(t.isDark ? t.line : t.soft).frame(height: 1) }
    }
}

private struct ServerSettings: View {
    @Environment(\.theme) private var t
    @AppStorage(API.serverKey) private var serverURL = "http://127.0.0.1:7777"

    var body: some View {
        SettingsForm {
            SettingsGroup("Gork server") {
                SettingsRow("Address") {
                    VStack(alignment: .leading, spacing: 4) {
                        TextField("", text: $serverURL, prompt: Text("http://127.0.0.1:7777"))
                            .textFieldStyle(.roundedBorder)
                            .font(.code(size: 13))
                            .frame(width: 280)
                        Text("Where gorkd runs. Use its Tailscale name to reach another machine.")
                            .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                    }
                }
                RemoteStatus()
            }
        }
    }
}

private struct ShortcutSettings: View {
    @Environment(\.theme) private var t

    var body: some View {
        SettingsForm {
            SettingsGroup("Shortcuts") {
                shortcut("Quick bar", "⌥ Space", "Opens the quick bar from any app")
                shortcut("Find", "⌘ K", "Opens the quick bar from inside Gork")
                shortcut("New chat", "⌘ N", "Starts a new chat with the open bot")
                shortcut("Incognito chat", "⇧ ⌘ N", "A chat that isn't saved")
                shortcut("Theme", "⇧ ⌘ L", "Switches between light and dark")
                shortcut("Settings", "⌘ ,", "Opens this window")
            }
        }
    }

    private func shortcut(_ name: String, _ keys: String, _ what: String) -> some View {
        SettingsRow(name) {
            HStack(spacing: 8) {
                Text(keys).font(.code(size: 12, weight: .medium))
                    .padding(.horizontal, 6).padding(.vertical, 3)
                    .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(t.line))
                Text(what).font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
            }
        }
    }
}

/// The settings page body: groups down the page, 20 by 24 from the window's edges.
private struct SettingsForm<C: View>: View {
    @Environment(\.theme) private var t
    @ViewBuilder let content: C
    var body: some View {
        VStack(alignment: .leading, spacing: 20) { content }
            .padding(.horizontal, 24).padding(.vertical, 20)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .background(t.card)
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
            Text(title).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted).padding(.bottom, 2)
            content
        }
    }
}

/// A label in a 120pt column, its control beside it, and a hairline under the row.
struct SettingsRow<C: View>: View {
    @Environment(\.theme) private var t
    let label: String
    let content: C
    init(_ label: String, @ViewBuilder content: () -> C) { self.label = label; self.content = content() }
    var body: some View {
        HStack(alignment: .center, spacing: 16) {
            Text(label).font(.ui(size: TextSize.label, weight: .medium)).frame(width: 120, alignment: .leading)
            content.frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 10)
        .overlay(alignment: .bottom) { Rectangle().fill(t.isDark ? t.line : t.soft).frame(height: 1) }
    }
}

/// The Mac's small segmented control, as the toolbar's page switcher draws it: a white pill on grey.
struct Segmented: View {
    @Environment(\.theme) private var t
    let options: [(String, String)]
    @Binding var selected: String

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options, id: \.0) { id, label in
                let on = selected == id
                Button { selected = id } label: {
                    Text(label)
                        .font(.ui(size: TextSize.meta, weight: .medium))
                        .foregroundStyle(on ? t.ink : t.muted)
                        .padding(.horizontal, 10).frame(height: 24)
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
            SettingsRow("Status") {
                HStack(spacing: 6) {
                    Circle().fill(health == nil ? Theme.danger : Theme.ok).frame(width: 7, height: 7)
                    Text(health == nil ? "Can't reach gorkd" : "Connected").font(.ui(size: TextSize.meta))
                }
            }
            SettingsRow("Remote access") {
                VStack(alignment: .leading, spacing: 4) {
                    if let info, info.enabled, let url = info.url {
                        Text("Reachable over your tailnet at ").font(.ui(size: TextSize.label)) + Text(url).font(.code(size: 12))
                        Text("Only devices signed in to Tailscale as \(info.owner ?? "you") get in.").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                    } else {
                        Text(info == nil ? "Unknown" : "Only this computer can reach it. Start Tailscale and restart gorkd to use it from your phone.")
                            .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                    }
                }
                .textSelection(.enabled)
            }
            SettingsRow("Version") {
                Text(versions).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).textSelection(.enabled)
            }
        }
        .task { info = try? await API.get("api/remote"); health = try? await API.get("api/health") }
    }
}
