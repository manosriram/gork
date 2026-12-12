import SwiftUI

// MARK: - Settings

@MainActor
final class SettingsModel: ObservableObject {
    @Published var baseUrl = ""
    @Published var model = ""
    @Published var apiKey = ""
    @Published var hasApiKey = false
    @Published var status: String?

    func load() async {
        do {
            let s: ModelSettings = try await API.get("api/settings")
            baseUrl = s.baseUrl
            model = s.model
            hasApiKey = s.hasApiKey
            status = nil
        } catch {
            status = "Can't reach gorkd: \(error.localizedDescription)"
        }
    }

    func save() async {
        var body = ["baseUrl": baseUrl, "model": model]
        if !apiKey.isEmpty { body["apiKey"] = apiKey }
        do {
            let _: [String: Bool] = try await API.send("PUT", "api/settings", body: body)
            apiKey = ""
            await load()
            status = "Saved"
        } catch {
            status = error.localizedDescription
        }
    }
}

struct SettingsPage: View {
    @Environment(\.theme) private var t
    @AppStorage(API.serverKey) private var serverURL = "http://127.0.0.1:7777"
    @AppStorage("appearance") private var appearance = "system"
    @AppStorage("accent") private var accent = "indigo"
    @StateObject private var m = SettingsModel()

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Text("Settings").font(.system(size: 28, weight: .bold)).tracking(-0.6)
                HStack(alignment: .top, spacing: 18) {
                    VStack(spacing: 18) {
                        brain
                        server
                    }
                    VStack(spacing: 18) {
                        look
                    }
                }
            }
            .padding(.horizontal, 44).padding(.top, 52).padding(.bottom, 36)
            .frame(maxWidth: 1100, alignment: .leading)
        }
        .task { await m.load() }
    }

    private var brain: some View {
        section("Brain", "The AI model your bots think with.") {
            labeled("Provider URL") { FieldBox { TextField("", text: $m.baseUrl) } }
            HStack(spacing: 10) {
                labeled("Default model") { FieldBox { TextField("", text: $m.model) } }
                labeled("API key") {
                    FieldBox { SecureField("", text: $m.apiKey, prompt: Text(m.hasApiKey ? "Saved — type to replace" : "Paste your key").foregroundStyle(t.muted)) }
                }
            }
            HStack {
                Text(m.status ?? "Each bot can use a different model in its own settings.")
                    .font(.system(size: 12)).foregroundStyle(t.muted)
                Spacer()
                Button("Save") { Task { await m.save() } }.buttonStyle(PrimaryButton(height: 34))
            }
        }
    }

    private var server: some View {
        section("Gork server", "Where gorkd runs. Use its Tailscale name to reach another machine.") {
            FieldBox { TextField("", text: $serverURL, prompt: Text("http://127.0.0.1:7777").foregroundStyle(t.muted)) }
        }
    }

    private var look: some View {
        section("Appearance", nil) {
            HStack(spacing: 10) {
                ForEach([("light", "Light"), ("dark", "Dark"), ("system", "System")], id: \.0) { id, label in
                    Button { appearance = id } label: {
                        VStack(alignment: .leading, spacing: 8) {
                            ThemeSwatch(mode: id, accent: t.accent)
                            Text(label).font(.system(size: 13, weight: .medium)).foregroundStyle(t.ink)
                        }
                        .padding(8)
                        .background(t.card, in: RoundedRectangle(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(appearance == id ? t.accent : t.line, lineWidth: 2))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
            }
            HStack(spacing: 10) {
                Text("Accent").font(.system(size: 13)).foregroundStyle(t.muted).frame(width: 56, alignment: .leading)
                ForEach(Theme.accents, id: \.id) { a in
                    Button { accent = a.id } label: {
                        Circle().fill(Color(hex: t.isDark ? a.dark : a.light)).frame(width: 26, height: 26)
                            .overlay(Circle().strokeBorder(t.card, lineWidth: 2))
                            .overlay(Circle().strokeBorder(accent == a.id ? Color(hex: t.isDark ? a.dark : a.light) : t.line, lineWidth: accent == a.id ? 2 : 1).padding(-2))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(a.label)
                }
            }
        }
    }

    private func section<C: View>(_ title: String, _ sub: String?, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.system(size: 16, weight: .semibold))
                if let sub { Text(sub).font(.system(size: 13)).foregroundStyle(t.muted) }
            }
            content()
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(t)
    }

    private func labeled<C: View>(_ label: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.system(size: 12, weight: .semibold)).foregroundStyle(t.muted)
            content()
        }
    }
}

/// Mini window preview for the theme picker.
private struct ThemeSwatch: View {
    let mode: String
    let accent: Color

    var body: some View {
        let light = Color(hex: "#FBFAF8"), dark = Color(hex: "#18181B")
        ZStack(alignment: .topLeading) {
            if mode == "system" {
                HStack(spacing: 0) { light; dark }
            } else {
                mode == "dark" ? dark : light
            }
            VStack(alignment: .leading, spacing: 6) {
                Capsule().fill(accent).frame(width: 52, height: 6)
                Capsule().fill(mode == "dark" ? Color(hex: "#2A2A2E") : Color(hex: "#E7E3DB")).frame(width: 70, height: 6)
            }
            .padding(9)
        }
        .frame(width: 110, height: 58)
        .clipShape(RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(Color(hex: "#E7E3DB")))
    }
}
