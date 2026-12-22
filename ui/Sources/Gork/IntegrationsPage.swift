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
    private static let icons = ["email": "envelope.fill", "backrest": "externaldrive.fill.badge.checkmark", "cards": "creditcard.fill", "gatus": "waveform.path.ecg", "copyparty": "folder.fill"]

    // Cards edited from here; the rest (phone, Backrest) are set up where they run.
    private static let editable: Set<String> = ["brain", "google", "email", "immich", "web", "cards", "swiggy"]

    @State private var width: CGFloat = 1100

    var body: some View {
        // Four columns: eight integrations fit in two rows. Three, then two, as the window narrows.
        let cols = width >= 900 ? 4 : width >= 640 ? 3 : 2
        // What's working (or needs a look) first, then what isn't set up.
        let sorted = items.filter { $0.status != "off" } + items.filter { $0.status == "off" }
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Integrations").font(.ui(size: TextSize.title, weight: .semibold)).frame(height: 28).padding(.top, 20)
                if let error {
                    Label(error, systemImage: "exclamationmark.triangle").font(.ui(size: TextSize.label)).foregroundStyle(t.attentionText).textSelection(.enabled)
                }
                // Grid (not LazyVGrid) so every card in a row stretches to the tallest one.
                Grid(horizontalSpacing: 12, verticalSpacing: 12) {
                    ForEach(Array(stride(from: 0, to: sorted.count, by: cols)), id: \.self) { start in
                        GridRow {
                            ForEach(start..<start + cols, id: \.self) { i in
                                if i < sorted.count { card(sorted[i]) } else { Color.clear.gridCellUnsizedAxes(.vertical) }
                            }
                        }
                    }
                }
                .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
            }
            .padding(.horizontal, 32).padding(.bottom, 32)
            .frame(maxWidth: 1100)
            .frame(maxWidth: .infinity)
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

    /// One integration: its logo, name and status dot, what it's connected to, and the one thing to do there.
    /// A card with a problem gets an amber border and amber text, so it stands out without reading every card.
    private func card(_ i: Integration) -> some View {
        let attention = i.status == "attention"
        return VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Group {
                    if let logo = BrandLogo.view(i.id) { logo.frame(width: 14, height: 14) }
                    else { Image(systemName: Self.icons[i.id] ?? "puzzlepiece.fill").font(.system(size: 12, weight: .medium)).foregroundStyle(t.muted) }
                }
                .frame(width: 28, height: 28)
                .background(t.soft, in: RoundedRectangle(cornerRadius: 7, style: .continuous))
                .accessibilityHidden(true)
                Text(i.name).font(.ui(size: TextSize.label, weight: .semibold)).lineLimit(1)
                Spacer(minLength: 4)
                Circle().fill(dot(i.status)).frame(width: 7, height: 7)
                    .help(statusWord(i.status)).accessibilityLabel(statusWord(i.status))
            }
            Text(i.status == "off" ? "Not set up" : i.detail)
                .font(.ui(size: TextSize.meta)).lineSpacing(2)
                .foregroundStyle(attention ? (t.isDark ? Theme.attention : Color(hex: "#A15C00")) : t.muted)
                .lineLimit(2).truncationMode(.middle).textSelection(.enabled)
                .help(i.detail)
                .frame(maxWidth: .infinity, alignment: .leading)
            Spacer(minLength: 0)
            action(i)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(t.card, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(attention ? Theme.attention : t.line))
        .accessibilityElement(children: .contain)
    }

    /// Set up (filled: it's the next step there), Manage, or where it's set up when that isn't here.
    @ViewBuilder private func action(_ i: Integration) -> some View {
        if Self.editable.contains(i.id) {
            if i.status == "off" {
                Button("Set up") { editing = i }.buttonStyle(PrimaryButton(height: 26)).accessibilityLabel("Set up \(i.name)")
            } else {
                Button("Manage") { editing = i }.buttonStyle(SecondaryButton(height: 26)).accessibilityLabel("Manage \(i.name)")
            }
        } else {
            Text(i.id == "phone" ? "Set up on the phone" : "Set up on the server").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                .frame(height: 26)
                .help(i.id == "phone" ? "Set up in the Gork app on the phone" : "Set up on the machine gorkd runs on")
        }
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
        case "attention": "Needs attention"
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
