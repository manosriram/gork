import SwiftUI

// MARK: - Settings: what Gork is connected to (gorkd's /api/integrations), and Gork itself

struct Integration: Decodable, Identifiable {
    let id, name, status, detail: String
}

/// One page: connections on the left, Gork on the right; one under the other in a narrow window.
struct SettingsPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var items: [Integration] = []
    @State private var error: String?
    @State private var editing: Integration?
    @State private var width: CGFloat = 1100

    // Filled, to match the solid brand logos (BrandLogo) on the other cards.
    private static let icons = ["email": "envelope.fill", "backrest": "externaldrive.fill.badge.checkmark", "cards": "creditcard.fill", "gatus": "waveform.path.ecg", "copyparty": "folder.fill"]

    // Cards edited from here; the rest (phone, Backrest) are set up where they run.
    private static let editable: Set<String> = ["brain", "google", "email", "immich", "web", "cards", "swiggy"]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                Text("Settings").font(.ui(size: TextSize.display, weight: .bold)).accessibilityAddTraits(.isHeader)
                let pair = width >= 900 ? AnyLayout(HStackLayout(alignment: .top, spacing: 48)) : AnyLayout(VStackLayout(alignment: .leading, spacing: 32))
                pair {
                    connections.frame(maxWidth: .infinity, alignment: .topLeading)
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Gork").font(.ui(size: TextSize.subhead, weight: .semibold)).accessibilityAddTraits(.isHeader)
                        GorkSettings()
                    }
                    .frame(maxWidth: .infinity, alignment: .topLeading)
                }
            }
            .padding(.horizontal, 32).padding(.vertical, 36)
            .frame(maxWidth: 1080 + 64)
            .frame(maxWidth: .infinity)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .thinScrollbar()
        .sheet(item: $editing, onDismiss: { Task { await load() } }) { i in editor(i) }
        // Reload on open, when Google changes, and every 30s while shown (the phone comes and goes).
        .task(id: root.googleTick) {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(30))
            }
        }
    }

    private var connections: some View {
        // Trouble first, so anything that needs a look is at the top; then connected; then not set up.
        let rank = ["attention": 0, "connected": 1]
        let sorted = items.enumerated().sorted { (rank[$0.element.status] ?? 2, $0.offset) < (rank[$1.element.status] ?? 2, $1.offset) }.map(\.element)
        return VStack(alignment: .leading, spacing: 0) {
            Text("Connections").font(.ui(size: TextSize.subhead, weight: .semibold)).padding(.bottom, 4).accessibilityAddTraits(.isHeader)
            if let error {
                Label(error, systemImage: "exclamationmark.triangle").font(.ui(size: TextSize.label)).foregroundStyle(t.attentionText).textSelection(.enabled).padding(.vertical, 8)
            }
            ForEach(sorted) { row($0).hairline(t) }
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
            .thinScrollbar()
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

    /// One 62pt row: logo, the name, and under it the status (a dot and a word, so it isn't colour alone) then what
    /// it's connected to. Status sits under the name so it lines up however long the rest is. Then one fixed-width button.
    private func row(_ i: Integration) -> some View {
        let here = Self.editable.contains(i.id)
        // Ones set up elsewhere have no button, so the detail says where, until they're on.
        let detail = !here && i.status == "off" ? (i.id == "phone" ? "Set it up on the phone" : "Set it up on the server") : i.detail
        return HStack(spacing: 14) {
            Group {
                if let logo = BrandLogo.view(i.id) { logo.frame(width: 18, height: 18) }
                else { Image(systemName: Self.icons[i.id] ?? "puzzlepiece.fill").font(.system(size: 15, weight: .medium)).foregroundStyle(t.muted) }
            }
            .frame(width: 36, height: 36)
            .background(t.soft, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(i.name).font(.ui(size: 15, weight: .semibold)).lineLimit(1)
                HStack(spacing: 8) {
                    Circle().fill(dot(i.status)).frame(width: 9, height: 9).accessibilityHidden(true)
                    Text(statusWord(i.status)).fontWeight(.medium)
                        .foregroundStyle(i.status == "connected" ? t.okText : i.status == "attention" ? t.attentionText : t.muted)
                        .fixedSize()
                    Text(detail).foregroundStyle(t.muted)
                        .lineLimit(1).truncationMode(.middle).help(detail).textSelection(.enabled)
                }
                .font(.ui(size: TextSize.body))
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if here {
                // Set up and Fix are filled: they're the next step there.
                if i.status != "connected" {
                    let word = i.status == "attention" ? "Fix" : "Set up"
                    Button { editing = i } label: { Text(word).frame(width: 60) }
                        .buttonStyle(PrimaryButton(height: 30)).accessibilityLabel("\(word) \(i.name)")
                } else {
                    Button { editing = i } label: { Text("Manage").frame(width: 60) }
                        .buttonStyle(SecondaryButton(height: 30)).accessibilityLabel("Manage \(i.name)")
                }
            }
        }
        .frame(minHeight: 60)
        .accessibilityElement(children: .contain)
    }

    private func dot(_ s: String) -> Color {
        switch s {
        case "connected": Theme.ok
        case "attention": Theme.attention
        default: t.isDark ? t.muted : Color(hex: "#B4B4BB")
        }
    }

    private func statusWord(_ s: String) -> String {
        switch s {
        case "connected": "Connected"
        case "attention": "Needs a look"
        default: "Not set up"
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
        SettingsSection("Immich", "Lets Gork search your photo library.") {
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

/// Brave Search: the key that turns on web search.
struct WebSearchSettings: View {
    struct Status: Decodable { let has_key: Bool; let from_env: Bool }
    @Environment(\.theme) private var t
    var onSaved: () -> Void
    @State private var status: Status?
    @State private var key = ""
    @State private var busy = false
    @State private var note: String?

    var body: some View {
        SettingsSection("Web search", "A Brave Search API key lets Gork search the web, not only read pages.") {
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
