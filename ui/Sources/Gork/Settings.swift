import SwiftUI

// MARK: - Settings

@MainActor
final class SettingsModel: ObservableObject {
    @Published var settings: ModelSettings?
    @Published var selectedSource: String?
    @Published var apiKey = ""
    @Published var pendingModel: ModelOption? // waiting for the user to confirm the switch
    @Published var status: String?

    var stillChecking: Bool {
        settings?.agents?.contains { $0.error == "Still checking…" } == true
    }

    func load() async {
        do {
            let loaded: ModelSettings = try await API.get("api/settings")
            settings = loaded
            if selectedSource == nil {
                selectedSource = modelSource(loaded.model, fallback: loaded.provider)
            }
            status = loaded.modelsError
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

/// The half of Settings about Gork itself: how it looks, where it runs, its own instructions, what it remembers and the shortcuts.
struct GorkSettings: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @AppStorage("appearance") private var appearance = "system"
    @AppStorage("lightTheme") private var lightTheme = "sky"
    @AppStorage("darkTheme") private var darkTheme = "sky"
    @AppStorage(API.serverKey) private var serverURL = LocalServer.url
    @AppStorage("otherServer") private var otherServer = "" // the last address that wasn't this Mac
    @State private var remote = false // "Another computer" picked; the app moves only once an address is connected
    @State private var address = "" // as typed, until Connect
    @State private var facts: [Fact]?
    @State private var looking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SettingRow("Appearance", "Follows your Mac on System") {
                Segmented(options: [("system", "System"), ("light", "Light"), ("dark", "Dark")], selected: $appearance)
            }
            VStack(alignment: .leading, spacing: 14) {
                ThemePicker(title: "Light theme", dark: false, picked: $lightTheme)
                ThemePicker(title: "Dark theme", dark: true, picked: $darkTheme)
            }
            .padding(.vertical, 12).hairline(t)
            SettingRow("Runs on", remote ? "A Gork server on another computer" : "Built into this app. Keeps going when you quit it; after restarting your Mac, open Gork to start it again.") {
                Segmented(options: [("here", "This Mac"), ("there", "Another computer")], selected: Binding { remote ? "there" : "here" } set: { place.wrappedValue = $0 == "there" })
            }
            if remote { addressBox }
            SettingRow("Server", nil) { ServerStatus(url: serverURL) }
            RemoteAccess().id(serverURL)
            if let gork = root.master {
                SettingRow("Gork itself", "Its instructions, model and how much it asks") {
                    Button("Change") { root.edit(gork) }.buttonStyle(SecondaryButton(height: 30))
                }
            }
            if let facts {
                SettingRow("What Gork remembers", facts.isEmpty ? "Nothing yet. Tell it something to keep in mind." : "\(facts.count) fact\(facts.count == 1 ? "" : "s"), kept for every chat") {
                    Button("Look through") { looking = true }.buttonStyle(SecondaryButton(height: 30)).disabled(facts.isEmpty)
                }
            }
            Text("Shortcuts").font(.ui(size: TextSize.subhead, weight: .semibold)).padding(.top, 28).padding(.bottom, 4).accessibilityAddTraits(.isHeader)
            shortcut("Quick bar", "From any app", "⌥ Space")
            shortcut("Quick bar", "While Gork is in front", "⌘ K")
            shortcut("New job", "Type @ to choose a skill", "⌘ N")
            shortcut("New incognito chat", "Not saved, and erased when you close it", "⇧ ⌘ N")
            shortcut("Light or dark", "Switches between your two themes", "⇧ ⌘ L")
            shortcut("Stop", "Stops the job that's open", "Esc")
        }
        .onAppear {
            remote = serverURL != LocalServer.url
            address = remote ? (API.serverAddress(serverURL) ?? serverURL) : otherServer
        }
        .task(id: serverURL) { facts = try? await API.get("api/memory") }
        .sheet(isPresented: $looking) { FactsSheet(facts: Binding { facts ?? [] } set: { facts = $0 }).environment(\.theme, t) }
    }

    /// The other computer's address, typed and then connected to.
    private var addressBox: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                TextField("", text: $address, prompt: Text("100.x.y.z:7777").foregroundStyle(t.muted))
                    .font(.code(size: TextSize.meta)).boxed().accessibilityLabel("Address")
                    .onSubmit(connect)
                Button("Connect", action: connect).buttonStyle(PrimaryButton(height: 30))
                    .disabled(API.serverAddress(address).map { $0 == serverURL || $0 == LocalServer.url } ?? true)
            }
            if !address.isEmpty, API.serverAddress(address) == nil {
                Text("That isn't an address. Try the server's Tailscale address, like 100.101.102.103 or my-server:7777.").foregroundStyle(t.dangerText)
            } else if serverURL == LocalServer.url {
                Text("Type the server's address and press Connect. Until then Gork stays on this Mac.").foregroundStyle(t.muted)
            }
        }
        .font(.ui(size: TextSize.meta))
        .padding(.vertical, 12).hairline(t)
    }

    /// "This Mac" switches back at once. "Another computer" reconnects to the last one, or waits for an address.
    private var place: Binding<Bool> {
        Binding { remote } set: { other in
            remote = other
            if other {
                address = otherServer
                if let last = API.serverAddress(otherServer), last != LocalServer.url { serverURL = last }
            } else {
                if serverURL != LocalServer.url, API.serverAddress(serverURL) != nil { otherServer = serverURL }
                serverURL = LocalServer.url
            }
        }
    }

    private func connect() {
        guard let url = API.serverAddress(address), url != LocalServer.url else { return }
        address = url
        otherServer = url
        serverURL = url
    }

    private func shortcut(_ name: String, _ what: String, _ keys: String) -> some View {
        SettingRow(name, what) {
            Text(keys).font(.ui(size: TextSize.meta, weight: .medium))
                .padding(.horizontal, 8).padding(.vertical, 5)
                .background(t.selected, in: RoundedRectangle(cornerRadius: 5))
        }
    }
}

/// One line of Settings: what it is, a word on it, and its control on the right.
struct SettingRow<C: View>: View {
    @Environment(\.theme) private var t
    let title: String
    let detail: String?
    let control: C
    init(_ title: String, _ detail: String?, @ViewBuilder control: () -> C) { self.title = title; self.detail = detail; self.control = control() }

    var body: some View {
        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.ui(size: TextSize.label, weight: .semibold))
                if let detail { Text(detail).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).fixedSize(horizontal: false, vertical: true) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            control.fixedSize()
        }
        .padding(.vertical, 8).frame(minHeight: 60)
        .hairline(t)
    }
}

extension View {
    func hairline(_ t: Theme) -> some View { overlay(alignment: .bottom) { Rectangle().fill(t.line).frame(height: 1) } }
}

/// A fact Gork keeps in mind in every chat.
struct Fact: Decodable, Identifiable { let id: Int; let text: String }

/// Everything Gork remembers, each with a way to forget it.
private struct FactsSheet: View {
    @Environment(\.theme) private var t
    @Environment(\.dismiss) private var dismiss
    @Binding var facts: [Fact]
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("What Gork remembers").font(.ui(size: TextSize.heading, weight: .semibold))
            if let error { Text(error).font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText) }
            ScrollView {
                VStack(spacing: 0) {
                    ForEach(facts) { f in
                        HStack(spacing: 12) {
                            Text(f.text).font(.ui(size: TextSize.label)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                            Button("Forget") { forget(f) }.buttonStyle(SecondaryButton(height: 28)).fixedSize().accessibilityLabel("Forget: \(f.text)")
                        }
                        .padding(.vertical, 10).hairline(t)
                    }
                    if facts.isEmpty { Text("Nothing now.").font(.ui(size: TextSize.label)).foregroundStyle(t.muted).padding(.vertical, 20) }
                }
            }
            .thinScrollbar()
            HStack { Spacer(); Button("Done") { dismiss() }.buttonStyle(PrimaryButton(height: 32)).keyboardShortcut(.defaultAction) }
        }
        .padding(20).frame(width: 560, height: 480)
        .foregroundStyle(t.ink).background(t.bg)
        .onExitCommand { dismiss() }
    }

    private func forget(_ f: Fact) {
        Task {
            do {
                let _: [String: Bool] = try await API.send("DELETE", "api/memory/\(f.id)")
                facts.removeAll { $0.id == f.id }
                error = nil
            } catch { self.error = "Couldn't forget that: \(error.localizedDescription)" }
        }
    }
}

/// The themes for one mode as small windows: the list, page, a line of text and a button, in each theme's own colours.
private struct ThemePicker: View {
    @Environment(\.theme) private var t
    let title: String
    let dark: Bool
    @Binding var picked: String

    var body: some View {
        let current = Palette.named(picked, dark: dark).id
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.ui(size: TextSize.label, weight: .semibold))
            HStack(spacing: 4) {
                ForEach(Palette.choices(dark: dark)) { p in
                    let on = p.id == current
                    Button { picked = p.id } label: {
                        VStack(spacing: 5) {
                            HStack(spacing: 0) {
                                Color(hex: p.sidebar).frame(width: 16)
                                VStack(alignment: .leading, spacing: 5) {
                                    Capsule().fill(Color(hex: p.ink)).frame(width: 30, height: 4)
                                    Capsule().fill(Color(hex: p.muted)).frame(width: 22, height: 3)
                                    Capsule().fill(Color(hex: p.accent)).frame(width: 20, height: 9)
                                }
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                                .background(Color(hex: p.bg))
                            }
                            .frame(height: 44)
                            .clipShape(RoundedRectangle(cornerRadius: 7))
                            .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(Color(hex: p.line)))
                            .padding(3)
                            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(on ? t.link : .clear, lineWidth: 2))
                            Text(p.name).font(.ui(size: TextSize.meta, weight: on ? .semibold : .regular)).foregroundStyle(on ? t.ink : t.muted).lineLimit(1)
                        }
                        .frame(maxWidth: .infinity)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).pointerCursor()
                    .accessibilityLabel("\(p.name), \(dark ? "dark" : "light") theme")
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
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
            while !Task.isCancelled { // it may still be starting
                health = try? await API.get("api/health")
                checked = true
                try? await Task.sleep(for: .seconds(3))
            }
        }
    }
}

/// Where your other devices (the phone app, another Mac) can reach this gorkd: over Tailscale, or only from here.
private struct RemoteAccess: View {
    struct Info: Decodable { let enabled: Bool; let url: String?; let owner: String? }
    @Environment(\.theme) private var t
    @State private var info: Info?

    var body: some View {
        // No switch: gorkd turns this on by itself when Tailscale is running.
        SettingRow("Remote access", info.map { i in i.enabled ? "Reachable over your tailnet at \(i.url ?? "")" : "Only this computer. Start Tailscale to reach it from your phone." } ?? "Checking…") {
            Circle().fill(info?.enabled == true ? Theme.ok : t.muted).frame(width: 9, height: 9).accessibilityHidden(true)
        }
        .textSelection(.enabled)
        .task {
            while !Task.isCancelled {
                info = try? await API.get("api/remote")
                try? await Task.sleep(for: .seconds(3))
            }
        }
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

/// Which provider or agent CLI owns a model id ("claude-code", "agy", or the fallback API provider).
private func modelSource(_ model: String, fallback: String) -> String {
    if model.hasPrefix("claude-code:") { return "claude-code" }
    if model.hasPrefix("agy:") { return "agy" }
    return fallback
}

/// The AI model Gork and its skills think with (gorkd's settings). Shown in Settings.
struct BrainSettings: View {
    @Environment(\.theme) private var t
    @StateObject private var m = SettingsModel()

    var body: some View {
        SettingsSection("Brain", "The AI model Gork and its skills think with.") {
            if let st = m.settings {
                let source = m.selectedSource ?? modelSource(st.model, fallback: st.provider)
                let isAPIProvider = st.providers.contains { $0.id == source }
                let sourceOptions: [(String, String)] = st.providers.map { ($0.id, $0.name) } + (st.agents ?? []).filter { $0.id != "opencode" }.map { a in
                    (a.id, a.ready ? a.name : "\(a.name) (\(a.installed ? "not ready" : "not installed"))")
                }
                let sourceModels = st.models.filter { isAPIProvider ? ($0.provider == nil || $0.provider == source) : $0.provider == source }
                let selectedAgent = st.agents?.first { $0.id == source }
                let modelPlaceholder: String = {
                    if !sourceModels.isEmpty { return "Choose a model…" }
                    if let selectedAgent, !selectedAgent.ready { return selectedAgent.summary }
                    return "No models available"
                }()

                VStack(alignment: .leading, spacing: 14) {
                    HStack(alignment: .top, spacing: 12) {
                        Labeled("Provider / CLI") {
                            Dropdown(options: sourceOptions, selected: source) { id in
                                m.selectedSource = id
                                if st.providers.contains(where: { $0.id == id }), id != st.provider {
                                    Task { await m.update(["provider": id], done: "Saved") }
                                }
                            }
                        }
                        .frame(maxWidth: .infinity)
                        Labeled("Default model") {
                            Dropdown(options: sourceModels.map { ($0.id, $0.name) }, selected: st.model, placeholder: modelPlaceholder) { id in
                                if id != st.model { m.pendingModel = sourceModels.first { $0.id == id } }
                            }
                        }
                        .frame(maxWidth: .infinity)
                    }

                    if let selectedAgent, !selectedAgent.ready {
                        Text(selectedAgent.summary)
                            .font(.ui(size: TextSize.meta)).foregroundStyle(t.attentionText)
                            .textSelection(.enabled)
                    }

                    HStack(alignment: .top, spacing: 12) {
                        if isAPIProvider {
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
                            .frame(maxWidth: .infinity)
                        }
                        Labeled("Pictures") {
                            Dropdown(options: [("auto", st.visionModel == true ? "Auto (model sees them)" : "Auto (text only)"), ("on", "Always send"), ("off", "Never send")], selected: st.vision ?? "auto") { id in
                                Task { await m.update(["vision": id], done: id == "off" ? "Gork won't get pictures" : "Saved") }
                            }
                        }
                        .frame(width: 220)
                    }
                }
            } else if m.status == nil {
                HStack(spacing: 8) {
                    Spinner(size: 12)
                    Text("Loading models…").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                }
            }
            if let st = m.settings, let agents = st.agents, !agents.isEmpty {
                let source = m.selectedSource ?? modelSource(st.model, fallback: st.provider)
                AgentCLIs(agents: agents, engine: st.engine ?? "opencode", selectedSource: source, onSelect: { cliId in
                    m.selectedSource = cliId == "opencode" ? st.provider : cliId
                }) { engine in
                    Task { await m.update(["engine": engine], done: engine == "direct" ? "OpenCode Go models now run in Gork itself" : "OpenCode Go models now run on OpenCode") }
                }
            }
            Text(m.status ?? "Each skill can use a different model, on its own page.")
                .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                .textSelection(.enabled)
        }
        .confirm($m.pendingModel, title: { "Switch to \($0.label)?" }, message: { modelSwitchWarning($0.label) }, action: "Switch", destructive: false) { model in
            Task { await m.update(["model": model.id], done: "Now using \(model.label)") }
        }
        .task {
            await m.load()
            while !Task.isCancelled && m.stillChecking {
                try? await Task.sleep(for: .seconds(2))
                await m.load()
            }
        }
    }
}

/// The agent CLIs on the server (OpenCode, Claude Code, Antigravity): whether each is ready, and where OpenCode Go
/// models run. Clicking a CLI selects it above so you can pick one of its models.
struct AgentCLIs: View {
    @Environment(\.theme) private var t
    let agents: [AgentCLI]
    let engine: String
    let selectedSource: String
    let onSelect: (String) -> Void
    let setEngine: (String) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("Agent CLIs on the server").font(.ui(size: TextSize.label, weight: .semibold))
            ForEach(agents) { a in
                let isSelected = (a.id == "opencode" && selectedSource == "opencode-go") || selectedSource == a.id
                Button { onSelect(a.id) } label: {
                    HStack(spacing: 8) {
                        Circle().fill(a.ready ? Theme.ok : a.installed ? Theme.attention : t.muted.opacity(0.5)).frame(width: 8, height: 8)
                        Text(a.name).font(.ui(size: TextSize.meta, weight: isSelected ? .semibold : .medium))
                        Text(a.summary).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
                        Spacer()
                        if isSelected {
                            Image(systemName: "checkmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(t.accent)
                        }
                    }
                    .padding(.horizontal, 8).padding(.vertical, 5)
                    .background(isSelected ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 6))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).pointerCursor()
                .help(a.ready ? "Select \(a.name) to choose from its models" : a.id == "opencode" ? "Install OpenCode on the server (opencode.ai)." : a.id == "claude-code" ? "Install Claude Code on the server and run `claude` once to sign in." : "Install Antigravity's CLI (agy) on the server and sign in.")
            }
            if agents.first(where: { $0.id == "opencode" })?.ready == true {
                HStack(spacing: 8) {
                    Toggle("Run OpenCode Go models on OpenCode", isOn: Binding { engine != "direct" } set: { setEngine($0 ? "opencode" : "direct") })
                        .toggleStyle(SwitchStyle()).accessibilityLabel("Run OpenCode Go models on OpenCode")
                    Text("Run OpenCode Go models on OpenCode").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                }
                .padding(.top, 4)
                .help("On: OpenCode runs them, with Gork's tools. Off: Gork calls OpenCode Go's API itself. Incognito chats always do.")
            }
        }
    }
}

/// A titled card, the building block of what Settings opens.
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
