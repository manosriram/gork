import AppKit
import SwiftUI

@main
struct GorkApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var root = RootModel()
    @AppStorage("appearance") private var appearance = "system" // system | light | dark

    var body: some Scene {
        WindowGroup("Gork") {
            Shell()
                .environmentObject(root)
                .preferredColorScheme(appearance == "light" ? .light : appearance == "dark" ? .dark : nil)
                .frame(minWidth: 960, minHeight: 620)
        }
        .windowStyle(.hiddenTitleBar)
        .defaultSize(width: 1280, height: 800)
        .commands {
            CommandGroup(replacing: .appSettings) {
                Button("Settings…") { root.route = .settings }.keyboardShortcut(",")
            }
        }
    }
}

// ponytail: ObservableObject instead of @State/@Observable, because those are macros whose plugin ships only with
// full Xcode. Switch back if Xcode becomes a requirement anyway (signing, notifications).
@MainActor
final class RootModel: ObservableObject {
    enum Route: Hashable { case home, bots, chat(String), settings }

    @Published var bots: [Bot] = []
    @Published var route: Route = .home
    @Published var error: String?
    @Published var editor: EditorTarget?
    /// Conversation to show once the target bot's chat appears (e.g. after clicking a handoff card).
    @Published var pendingConversation: Int?
    /// Bots currently busy, so their avatars animate everywhere.
    @Published var working: Set<String> = []

    struct EditorTarget: Identifiable {
        let bot: Bot? // nil = new bot
        var id: String { bot?.id ?? "new" }
    }

    init() {
        // Dev shortcut: `Gork -route bots|settings` or `Gork -editor new|<bot id>` opens a screen at launch (argument only, not saved).
        switch UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)["route"] as? String {
        case "bots": route = .bots
        case "settings": route = .settings
        default: break
        }
        editorArg = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)["editor"] as? String
        if editorArg == "new" { editor = .init(bot: nil) }
    }

    private var editorArg: String? // dev shortcut `-editor <bot id>`: opened once bots load

    func bot(_ id: String) -> Bot? { bots.first { $0.id == id } }
    var master: Bot? { bots.first { $0.isMaster } }

    func route(to bot: Bot) { route = bot.isMaster ? .home : .chat(bot.id) }

    func load() async {
        do {
            bots = try await API.get("api/bots")
            error = nil
            if let arg = editorArg, let b = bot(arg) { editor = .init(bot: b); editorArg = nil }
            if case .chat(let id) = route, bot(id) == nil { route = .home }
        } catch {
            self.error = error.localizedDescription
        }
    }

    func open(bot id: String, conversation: Int) {
        guard let b = bot(id) else { return }
        pendingConversation = conversation
        route(to: b)
    }

    func delete(_ bot: Bot) async {
        do {
            let _: [String: Bool] = try await API.send("DELETE", "api/bots/\(bot.id)")
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct Shell: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.colorScheme) private var scheme
    @AppStorage("accent") private var accent = "indigo"

    var body: some View {
        let t = Theme(dark: scheme == .dark, accent: accent)
        HStack(spacing: 0) {
            Sidebar()
            content
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(t.bg)
        }
        .foregroundStyle(t.ink)
        .tint(t.accent)
        .environment(\.theme, t)
        .ignoresSafeArea()
        .sheet(item: $root.editor) { target in
            BotEditor(bot: target.bot) { saved in
                root.editor = nil
                Task {
                    await root.load()
                    if let saved { root.route(to: saved) }
                }
            }
            .environment(\.theme, t)
        }
        .task { await root.load() }
    }

    @ViewBuilder private var content: some View {
        if root.bots.isEmpty {
            if let error = root.error {
                Unreachable(error: error)
            } else {
                ProgressView()
            }
        } else {
            switch root.route {
            case .home:
                if let gork = root.master { ChatView(bot: gork).id(gork.id) }
            case .chat(let id):
                if let bot = root.bot(id) { ChatView(bot: bot).id(bot.id) }
            case .bots:
                BotsPage()
            case .settings:
                SettingsPage()
            }
        }
    }
}

private struct Unreachable: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    let error: String

    var body: some View {
        VStack(spacing: 14) {
            Image(systemName: "bolt.horizontal.circle").font(.system(size: 40)).foregroundStyle(t.muted)
            Text("Can't reach gorkd").font(.system(size: 20, weight: .bold))
            Text(error).font(.system(size: 13)).foregroundStyle(t.muted).multilineTextAlignment(.center).frame(maxWidth: 420)
            HStack {
                Button("Try again") { Task { await root.load() } }.buttonStyle(PrimaryButton())
                Button("Settings") { root.route = .settings }.buttonStyle(SecondaryButton())
            }
            .padding(.top, 6)
        }
        .padding(40)
    }
}

// MARK: - Sidebar

private struct Sidebar: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @AppStorage(API.serverKey) private var serverURL = "http://127.0.0.1:7777"

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Text("g")
                    .font(.system(size: 15, weight: .bold))
                    .frame(width: 28, height: 28)
                    .background(t.accent, in: RoundedRectangle(cornerRadius: 9))
                    .foregroundStyle(t.onAccent)
                Text("gork").font(.system(size: 17, weight: .bold)).tracking(-0.3)
            }
            .padding(.horizontal, 8)
            .padding(.bottom, 18)

            VStack(spacing: 2) {
                navRow("Home", icon: "house", on: root.route == .home) { root.route = .home }
                navRow("Bots", icon: "square.grid.2x2", on: root.route == .bots) { root.route = .bots }
                navRow("Settings", icon: "gearshape", on: root.route == .settings) { root.route = .settings }
            }

            SectionLabel("Your bots").padding(.horizontal, 10).padding(.top, 22).padding(.bottom, 8)

            ScrollView {
                VStack(spacing: 2) {
                    ForEach(root.bots.filter { !$0.isMaster }) { bot in
                        botRow(bot)
                    }
                    Button { root.editor = .init(bot: nil) } label: {
                        row(on: false) {
                            Image(systemName: "plus").frame(width: 22)
                            Text("New bot")
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
            .scrollIndicators(.never)

            statusCard
        }
        .padding(.horizontal, 12)
        .padding(.top, 44) // room for the window's traffic lights
        .padding(.bottom, 16)
        .frame(width: 240)
        .frame(maxHeight: .infinity, alignment: .top)
        .background(t.sidebar)
        .overlay(alignment: .trailing) { Rectangle().fill(t.line).frame(width: 1) }
    }

    private func botRow(_ bot: Bot) -> some View {
        Button { root.route(to: bot) } label: {
            row(on: root.route == .chat(bot.id)) {
                AvatarView(bot: bot, size: 22, working: root.working.contains(bot.id))
                Text(bot.name).lineLimit(1)
                Spacer(minLength: 0)
                if root.working.contains(bot.id) {
                    Circle().fill(Color(hex: "#2F9E44")).frame(width: 7, height: 7)
                }
            }
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button("Edit…") { root.editor = .init(bot: bot) }
            Button("Delete", role: .destructive) { Task { await root.delete(bot) } }
        }
    }

    private func navRow(_ title: String, icon: String, on: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            row(on: on) {
                Image(systemName: icon).font(.system(size: 14)).frame(width: 22)
                Text(title)
                Spacer(minLength: 0)
            }
        }
        .buttonStyle(.plain)
    }

    private func row<C: View>(on: Bool, @ViewBuilder _ content: () -> C) -> some View {
        HStack(spacing: 10) { content() }
            .font(.system(size: 14, weight: on ? .semibold : .medium))
            .foregroundStyle(on ? t.ink : t.muted)
            .padding(.horizontal, 10)
            .frame(height: 36)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(on ? t.selected : .clear, in: RoundedRectangle(cornerRadius: 9))
            .contentShape(Rectangle())
    }

    private var statusCard: some View {
        let ok = root.error == nil
        let busy = !root.working.isEmpty
        return VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Circle().fill(ok ? Color(hex: "#2F9E44") : Color(hex: "#E03131")).frame(width: 8, height: 8)
                Text(!ok ? "Can't reach gorkd" : busy ? "\(root.working.count) bot\(root.working.count == 1 ? "" : "s") working" : "All bots ready")
                    .font(.system(size: 13, weight: .semibold))
            }
            Text("Connected to \(URL(string: serverURL)?.host() ?? serverURL)")
                .font(.system(size: 12))
                .foregroundStyle(t.muted)
                .lineLimit(1)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(t.isDark ? Color(hex: "#1F1F23") : t.bg, in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(t.line))
        .padding(.top, 12)
    }
}

/// Launched via `swift run` there's no app bundle, so macOS starts us as a background process behind the terminal.
/// Once launching finishes, become a normal app (Dock icon, menu bar) and bring the window to the front.
final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.activate(ignoringOtherApps: true)
        NSApp.windows.first?.makeKeyAndOrderFront(nil)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { sender.windows.first?.makeKeyAndOrderFront(nil) }
        return true
    }
}
