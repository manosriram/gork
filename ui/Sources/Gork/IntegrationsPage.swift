import SwiftUI

// MARK: - Integrations: what Gork is connected to (gorkd's /api/integrations), at a glance

struct Integration: Decodable, Identifiable {
    let id, name, status, detail: String
}

struct IntegrationsPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var items: [Integration] = []
    @State private var error: String?
    @State private var editing: Integration?

    // Filled, to match the solid brand logos (BrandLogo) on the other cards.
    private static let icons = ["email": "envelope.fill", "backrest": "externaldrive.fill.badge.checkmark", "cards": "creditcard.fill", "gatus": "waveform.path.ecg", "copyparty": "folder.fill", "swiggy": "fork.knife"]

    // Cards edited from here; the rest (phone, Backrest) are set up where they run.
    private static let editable: Set<String> = ["brain", "google", "email", "immich", "web", "cards", "swiggy"]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Integrations").font(.ui(size: TextSize.display, weight: .bold)).tracking(-0.6)
                    Text("What your bots can reach, and where you connect it.")
                        .font(.ui(size: TextSize.lead)).foregroundStyle(t.muted)
                }
                .textSelection(.enabled)
                if let error {
                    Label(error, systemImage: "exclamationmark.triangle").font(.ui(size: TextSize.label)).foregroundStyle(Theme.attention).textSelection(.enabled)
                }
                // What's working (or needs a look) first, then what isn't set up. One card each, every row the same height.
                ForEach([("Connected", items.filter { $0.status != "off" }), ("Not set up", items.filter { $0.status == "off" })], id: \.0) { title, list in
                    if !list.isEmpty {
                        VStack(alignment: .leading, spacing: 10) {
                            SectionLabel(title)
                            ForEach(list) { i in
                                row(i) { editing = i }
                                    .background(t.card, in: RoundedRectangle(cornerRadius: Radius.xl))
                                    .overlay(RoundedRectangle(cornerRadius: Radius.xl).strokeBorder(t.line))
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 44).padding(.top, 52).padding(.bottom, 28)
            .frame(maxWidth: 1100, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .sheet(item: $editing, onDismiss: { Task { await load() } }) { i in editor(i) }
        // Reload on open, when Google changes, and every 30s while shown (the phone comes and goes).
        .task(id: root.googleTick) {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }

    /// One integration's settings in a sheet; closing it refreshes the cards.
    private func editor(_ i: Integration) -> some View {
        VStack(alignment: .trailing, spacing: 12) {
            ScrollView {
                Group {
                    switch i.id {
                    case "brain": BrainSettings()
                    case "email": EmailSettings()
                    case "google": GoogleSettings()
                    case "swiggy": SwiggySettings()
                    case "immich": ImmichSettings(onSaved: { Task { await load() } })
                    case "web": WebSearchSettings(onSaved: { Task { await load() } })
                    default: CardSettings()
                    }
                }
                .padding(2)
            }
            .scrollIndicators(.never)
            Button("Done") { editing = nil }
                .buttonStyle(PrimaryButton(height: 36))
                .keyboardShortcut(.defaultAction)
        }
        .padding(20)
        .frame(width: 720)
        .frame(minHeight: 260, maxHeight: 640)
        .background(t.bg)
        .onExitCommand { editing = nil } // Esc closes it
    }

    private func load() async {
        do {
            items = try await API.get("api/integrations")
            error = nil
        } catch {
            self.error = "Can't reach gorkd: \(error.localizedDescription)"
        }
    }

    private func row(_ i: Integration, edit: @escaping () -> Void) -> some View {
        HStack(spacing: 12) {
            Group {
                if let logo = BrandLogo.view(i.id) { logo.frame(width: 16, height: 16) }
                else { Image(systemName: Self.icons[i.id] ?? "puzzlepiece.fill").font(.system(size: 13, weight: .medium)) }
            }
            .frame(width: 40, height: 40)
            .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg, style: .continuous))
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(i.name).font(.ui(size: TextSize.lead, weight: .semibold))
                Text(i.detail).font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                    .lineLimit(1).truncationMode(.middle).textSelection(.enabled)
                    .help(i.detail)
            }
            Spacer(minLength: 12)
            status(i.status).frame(width: 120, alignment: .leading)
            // Same-width slot either way, so the status column lines up on every row.
            Group {
                if Self.editable.contains(i.id) {
                    // Setting one up is the thing to do next, so it gets the dark button.
                    if i.status == "off" {
                        Button(action: edit) { Text("Set up").frame(minWidth: 56) }.buttonStyle(PrimaryButton(height: 32))
                            .accessibilityLabel("Set up \(i.name)")
                    } else {
                        Button(action: edit) { Text("Manage").frame(minWidth: 56) }.buttonStyle(SecondaryButton(height: 32))
                            .accessibilityLabel("Manage \(i.name)")
                    }
                } else {
                    Text(i.id == "phone" ? "On the phone" : "On the server").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                        .help(i.id == "phone" ? "Set up in the Gork app on the phone" : "Set up on the machine gorkd runs on")
                }
            }
            .frame(width: 100, alignment: .trailing)
        }
        .padding(.horizontal, 16).frame(height: 72)
        .accessibilityElement(children: .contain)
    }

    /// Word plus dot, so the state doesn't rest on colour alone.
    private func status(_ s: String) -> some View {
        let (word, color): (String, Color) = switch s {
        case "connected": ("Connected", Theme.ok)
        case "attention": ("Needs attention", Theme.attention)
        default: ("Off", t.muted)
        }
        return HStack(spacing: 5) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(word).font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(s == "off" ? t.muted : color)
        }
    }
}

/// Immich (photo search): address and API key, checked against Immich before saving.
struct ImmichSettings: View {
    @Environment(\.theme) private var t
    var onSaved: () -> Void
    @State private var url = ""
    @State private var key = ""
    @State private var busy = false
    @State private var note: String?

    var body: some View {
        SettingsSection("Immich", "Lets bots search your photo library.") {
            HStack(alignment: .bottom, spacing: 12) {
                Labeled("Address") { FieldBox { TextField("", text: $url, prompt: Text("http://immich.lan:2283").foregroundStyle(t.muted)) } }
                    .frame(maxWidth: 320)
                Labeled("API key") { FieldBox { SecureField("", text: $key, prompt: Text("Blank keeps the saved key").foregroundStyle(t.muted)) } }
                    .frame(maxWidth: 280)
                Button(busy ? "Checking…" : "Save") { save(url) }
                    .buttonStyle(PrimaryButton(height: 40)).disabled(busy || url.trimmingCharacters(in: .whitespaces).isEmpty)
                Button("Disconnect") { save("") }.buttonStyle(SecondaryButton(height: 40)).disabled(busy)
            }
            Text(note ?? "Create a key in Immich › Account settings › API keys.")
                .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).textSelection(.enabled)
        }
    }

    private func save(_ address: String) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let _: [String: Bool] = try await API.send("PUT", "api/immich", body: ["url": address, "key": key])
                note = address.isEmpty ? "Disconnected" : "Connected"
                key = ""
                if address.isEmpty { url = "" }
                onSaved()
            } catch { note = error.localizedDescription }
        }
    }
}

/// Brave Search: the key that turns on web search for every bot.
struct WebSearchSettings: View {
    struct Status: Decodable { let has_key: Bool; let from_env: Bool }
    @Environment(\.theme) private var t
    var onSaved: () -> Void
    @State private var status: Status?
    @State private var key = ""
    @State private var busy = false
    @State private var note: String?

    var body: some View {
        SettingsSection("Web search", "A Brave Search API key lets bots search the web, not only read pages.") {
            HStack(spacing: 10) {
                FieldBox { SecureField("", text: $key, prompt: Text(status?.has_key == true ? "Saved — type to replace" : "Paste your Brave Search key").foregroundStyle(t.muted)) }
                    .frame(maxWidth: 420)
                    .onSubmit { save(key) }
                Button(busy ? "Checking…" : "Save key") { save(key) }
                    .buttonStyle(PrimaryButton(height: 40)).disabled(busy || key.isEmpty)
                if status?.has_key == true && status?.from_env != true {
                    Button("Remove") { save("") }.buttonStyle(SecondaryButton(height: 40)).disabled(busy)
                }
            }
            Text(note ?? (status?.from_env == true ? "Set on the server (GORK_BRAVE_KEY)." : "Free keys at brave.com/search/api."))
                .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).textSelection(.enabled)
        }
        .task { status = try? await API.get("api/web") }
    }

    private func save(_ value: String) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let _: [String: Bool] = try await API.send("PUT", "api/web/key", body: ["key": value])
                note = value.isEmpty ? "Removed" : "Saved"
                key = ""
                status = try? await API.get("api/web")
                onSaved()
            } catch { note = error.localizedDescription }
        }
    }
}
