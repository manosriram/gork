import AppKit
import SwiftUI

// MARK: - Settings › Web search (Brave key) and Settings › Memory (facts bots saved)

struct WebSettings: View {
    @Environment(\.theme) private var t
    @State private var hasKey: Bool?
    @State private var fromEnv = false
    @State private var key = ""
    @State private var editing = false
    @State private var busy = false
    @State private var error: String?

    private struct State: Decodable { let has_key: Bool; let from_env: Bool }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Web search").font(.ui(size: 16, weight: .semibold))
                Text("Lets bots search the web before opening a browser: faster, and far fewer sites block it.")
                    .font(.ui(size: 13)).foregroundStyle(t.muted)
            }
            if hasKey == true && !editing {
                HStack(spacing: 8) {
                    Image(systemName: "checkmark.circle.fill").foregroundStyle(Color(hex: "#2F9E44"))
                    Text(fromEnv ? "Brave Search key set (GORK_BRAVE_KEY)" : "Brave Search key saved").font(.ui(size: 13, weight: .medium))
                    Spacer()
                    if !fromEnv {
                        Button("Change") { editing = true }.buttonStyle(SecondaryButton(height: 30))
                        Button { Task { await save("") } } label: { Image(systemName: "trash") }
                            .buttonStyle(IconButton()).help("Remove the key")
                    }
                }
            } else if hasKey != nil {
                HStack(spacing: 8) {
                    FieldBox { SecureField("", text: $key, prompt: Text("Brave Search API key").foregroundStyle(t.muted)) }
                    Button(busy ? "Checking…" : "Save") { Task { await save(key) } }
                        .buttonStyle(PrimaryButton(height: 34))
                        .disabled(key.trimmingCharacters(in: .whitespaces).isEmpty || busy)
                    if editing { Button("Cancel") { editing = false; key = "" }.buttonStyle(SecondaryButton(height: 34)) }
                }
                HStack(spacing: 4) {
                    Text("Free tier available at").font(.ui(size: 12)).foregroundStyle(t.muted)
                    Button("api-dashboard.search.brave.com") { NSWorkspace.shared.open(URL(string: "https://api-dashboard.search.brave.com/")!) }
                        .buttonStyle(.plain).pointerCursor().font(.ui(size: 12, weight: .medium)).foregroundStyle(t.accent).pointerCursor()
                    Text("· Stored in your Keychain.").font(.ui(size: 12)).foregroundStyle(t.muted)
                }
            }
            if let error { Text(error).font(.ui(size: 12)).foregroundStyle(Color(hex: "#E8590C")).textSelection(.enabled) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(t)
        .task { await load() }
    }

    private func load() async {
        do {
            let s: State = try await API.get("api/web")
            hasKey = s.has_key; fromEnv = s.from_env
        } catch { self.error = error.localizedDescription }
    }

    private func save(_ k: String) async {
        busy = true
        defer { busy = false }
        do {
            let _: [String: Bool] = try await API.send("PUT", "api/web/key", body: ["key": k])
            key = ""; editing = false; error = nil
            await load()
        } catch { self.error = error.localizedDescription }
    }
}

struct MemorySettings: View {
    @Environment(\.theme) private var t
    @State private var facts: [Fact] = []
    @State private var error: String?

    private struct Fact: Decodable, Identifiable { let id: Int; let text: String }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Memory").font(.ui(size: 16, weight: .semibold))
                Text("Things your bots saved about you. Every chat sees these. Tell a bot to remember or forget something, or remove it here.")
                    .font(.ui(size: 13)).foregroundStyle(t.muted)
            }
            if facts.isEmpty {
                Text("Nothing saved yet.").font(.ui(size: 13)).foregroundStyle(t.muted)
            }
            ForEach(facts) { f in
                HStack(spacing: 10) {
                    Text(f.text).font(.ui(size: 13)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                    Button { Task { await remove(f.id) } } label: { Image(systemName: "xmark") }
                        .buttonStyle(IconButton()).help("Forget this")
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(t.soft, in: RoundedRectangle(cornerRadius: 10))
            }
            if let error { Text(error).font(.ui(size: 12)).foregroundStyle(Color(hex: "#E8590C")) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card(t)
        .task { await load() }
    }

    private func load() async {
        do { facts = try await API.get("api/memory") } catch { self.error = error.localizedDescription }
    }

    private func remove(_ id: Int) async {
        do {
            let _: [String: Bool] = try await API.send("DELETE", "api/memory/\(id)")
            await load()
        } catch { self.error = error.localizedDescription }
    }
}
