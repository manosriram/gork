import SwiftUI

@MainActor
final class BotEditorModel: ObservableObject {
    let original: Bot?
    @Published var draft: BotDraft
    @Published var modelOverride: String
    @Published var saving = false
    @Published var describing = false
    @Published var error: String?
    @Published var confirmDelete = false
    @Published var settings: ModelSettings?

    init(bot: Bot?) {
        original = bot
        var d = bot.map(BotDraft.init) ?? BotDraft()
        if bot == nil { d.character = Blocks.chars[0].id }
        else if !Blocks.isBlock(d.character) { d.character = Blocks.resolve(d.character, tone: d.tone) }
        draft = d
        modelOverride = bot?.model ?? ""
    }

    var isNew: Bool { original == nil }

    func loadModels() async {
        settings = try? await API.get("api/settings")
    }

    /// Set when an existing bot is being moved to a different model.
    var switchWarning: String? {
        guard let original, (original.model ?? "") != modelOverride, let st = settings else { return nil }
        let id = modelOverride.isEmpty ? st.model : modelOverride
        return modelSwitchWarning(st.models.first { $0.id == id }?.name ?? id)
    }
    var canSave: Bool {
        !draft.name.trimmingCharacters(in: .whitespaces).isEmpty && !draft.persona.trimmingCharacters(in: .whitespaces).isEmpty && !saving
    }

    /// The wand: fill "What should it do?" with a description written from the name. Replaces what's there.
    func describe() async {
        struct Ask: Encodable { let name: String; let skills: [String] }
        struct Reply: Decodable { let persona: String }
        describing = true
        defer { describing = false }
        do {
            let r: Reply = try await API.send("POST", "api/bots/describe", body: Ask(name: draft.name, skills: draft.skills))
            draft.persona = r.persona
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    func surprise() {
        draft.character = Blocks.chars.filter { $0.id != draft.character && $0.id != Blocks.gork }.randomElement()!.id
    }

    func toggle(_ skill: String) {
        if let i = draft.skills.firstIndex(of: skill) { draft.skills.remove(at: i) } else { draft.skills.append(skill) }
    }

    func save() async -> Bot? {
        saving = true
        defer { saving = false }
        var body = draft
        let m = modelOverride.trimmingCharacters(in: .whitespaces)
        body.model = m.isEmpty ? nil : m
        do {
            if let original {
                return try await API.send("PUT", "api/bots/\(original.id)", body: body)
            }
            return try await API.send("POST", "api/bots", body: body)
        } catch {
            self.error = error.localizedDescription
            return nil
        }
    }

    func delete() async -> Bool {
        guard let original else { return false }
        do {
            let _: [String: Bool] = try await API.send("DELETE", "api/bots/\(original.id)")
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }
}

struct BotEditor: View {
    @StateObject private var m: BotEditorModel
    @Environment(\.theme) private var t
    /// Called with the saved bot, or nil when cancelled / deleted.
    let done: (Bot?) -> Void

    init(bot: Bot?, done: @escaping (Bot?) -> Void) {
        _m = StateObject(wrappedValue: BotEditorModel(bot: bot))
        self.done = done
    }

    private static let skills: [(id: String, label: String, icon: String)] = [
        ("email", "Email", "envelope"), ("calendar", "Calendar", "calendar"), ("browser", "Browser", "globe"),
        ("payments", "Payments", "creditcard"), ("reminders", "Reminders", "bell"), ("machines", skillName("machines"), "terminal"),
        ("files", "Files", "folder"), ("phone", "Phone", "iphone"), ("photos", "Photos", "photo.on.rectangle"),
        ("tools", "Tools", "wrench.and.screwdriver"),
    ]
    private static let autonomy: [(id: String, label: String, hint: String)] = [
        ("ask", "Ask me first", "Checks with you before every action."),
        ("balanced", "Balanced", "Acts on its own, asks before anything big."),
        ("auto", "Just do it", "Gets it done. Only asks before paying."),
    ]

    /// Writes the description from the name. Needs a name; spins while the model writes.
    private var wand: some View {
        let noName = m.draft.name.trimmingCharacters(in: .whitespaces).isEmpty
        return Button { Task { await m.describe() } } label: {
            Group {
                if m.describing { ProgressView().controlSize(.small) }
                else { Image(systemName: "sparkles").resizable().scaledToFit().fontWeight(.semibold).symbolRenderingMode(.hierarchical).frame(width: 16, height: 16) }
            }
            .frame(width: 34, height: 34)
            .background(noName ? t.soft : t.accent, in: Circle())
            .overlay(Circle().strokeBorder(noName ? t.line : .clear))
            .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(noName ? t.muted : t.onAccent)
        .disabled(noName || m.describing)
        .help(noName ? "Name the bot first" : "Write this from the name")
        .accessibilityLabel("Write the description from the name")
        .padding(6)
    }

    var body: some View {
        HStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    Text(m.isNew ? "New bot" : "Edit \(m.original!.name)")
                        .font(.ui(size: 22, weight: .bold)).tracking(-0.4)
                    if m.original?.isMaster == true { // Gork keeps its own avatar
                        AvatarView(tone: m.draft.tone, character: Blocks.gork, size: 96)
                    } else {
                        looks
                    }
                    field("Name") {
                        FieldBox { TextField("", text: $m.draft.name, prompt: Text("e.g. Trip Buddy").foregroundStyle(t.muted)) }
                    }
                    field("What should it do?", hint: "Describe it like you would to a friend.") {
                        TextEditor(text: $m.draft.persona)
                            .font(.ui(size: 14))
                            .lineSpacing(3)
                            .scrollContentBackground(.hidden)
                            .scrollIndicators(.never)
                            .padding(8).padding(.bottom, 32) // room for the wand, so text never runs under it
                            .frame(minHeight: 120)
                            .background(t.card, in: RoundedRectangle(cornerRadius: 10))
                            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
                            .overlay(alignment: .bottomTrailing) { wand }
                    }
                    if m.original?.isMaster != true {
                        field("What can it use?") {
                            FlowRow(spacing: 8) {
                                ForEach(Self.skills, id: \.id) { s in
                                    let on = m.draft.skills.contains(s.id)
                                    Button { m.toggle(s.id) } label: { Label(s.label, systemImage: s.icon) }
                                        .buttonStyle(ChipButton(on: on))
                                        .accessibilityAddTraits(on ? .isSelected : [])
                                }
                            }
                        }
                    }
                    field("How independent?") {
                        HStack(spacing: 0) {
                            ForEach(Self.autonomy, id: \.id) { a in
                                let on = m.draft.autonomy == a.id
                                Button { m.draft.autonomy = a.id } label: {
                                    Text(a.label)
                                        .font(.ui(size: 13, weight: on ? .semibold : .medium))
                                        .padding(.horizontal, 16).frame(height: 34)
                                        .background(on ? t.card : .clear, in: RoundedRectangle(cornerRadius: 9))
                                        .shadow(color: .black.opacity(on ? 0.08 : 0), radius: 2, y: 1)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain).pointerCursor()
                            }
                        }
                        .padding(4)
                        .background(t.soft, in: RoundedRectangle(cornerRadius: 12))
                        Text(Self.autonomy.first { $0.id == m.draft.autonomy }?.hint ?? "")
                            .font(.ui(size: 13)).foregroundStyle(t.muted)
                    }
                }
                .padding(32)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(t.bg)

            side
        }
        .foregroundStyle(t.ink)
        .frame(width: 920, height: 660)
        .task { await m.loadModels() }
    }

    private var side: some View {
        VStack(alignment: .leading, spacing: 18) {
            SectionLabel("Preview")
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    AvatarView(tone: m.draft.tone, character: m.original?.isMaster == true ? Blocks.gork : m.draft.character, size: 44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(m.draft.name.isEmpty ? "Your bot" : m.draft.name).font(.ui(size: 16, weight: .bold))
                        Text("\(m.draft.skills.count) skills · \(Self.autonomy.first { $0.id == m.draft.autonomy }?.label ?? "")")
                            .font(.ui(size: 12)).foregroundStyle(t.muted)
                    }
                }
                Text(m.original?.isMaster == true ? "Your main assistant." : "Gork will send matching requests here automatically.")
                    .font(.ui(size: 13)).foregroundStyle(t.muted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .card(t)

            SectionLabel("Brain").padding(.top, 4)
            if let st = m.settings {
                let defaultName = st.models.first { $0.id == st.model }?.name ?? st.model
                Dropdown(
                    options: [("", "Same as Settings (\(defaultName))")] + st.models.map { ($0.id, $0.name) },
                    selected: m.modelOverride
                ) { m.modelOverride = $0 }
            }
            if let warning = m.switchWarning {
                Label(warning, systemImage: "exclamationmark.triangle.fill")
                    .font(.ui(size: 12)).foregroundStyle(Color(hex: "#B8761F"))
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text("Pick a model just for this bot, or keep the one from Settings.").font(.ui(size: 12)).foregroundStyle(t.muted)
            }
            SectionLabel("Auto mode").padding(.top, 4)
            HStack(alignment: .top, spacing: 10) {
                Text("Run commands without asking")
                    .font(.ui(size: 13, weight: .medium))
                    .help("Reading key files (.ssh, .env…) still asks, and sudo is never used.")
                Spacer(minLength: 8)
                Toggle("Auto mode", isOn: $m.draft.autoMode).toggleStyle(.switch).labelsHidden()
            }
            .padding(12)
            .background(t.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(m.draft.autoMode ? Theme.attention.opacity(0.5) : t.line))
            if let error = m.error {
                Text(error).font(.ui(size: 12)).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }

            Spacer()
            if let original = m.original, !original.isMaster {
                Button { m.confirmDelete = true } label: {
                    Label("Delete bot", systemImage: "trash").frame(maxWidth: .infinity)
                }
                .buttonStyle(SecondaryButton(height: 40, danger: true))
                .alert("Delete \(original.name)?", isPresented: $m.confirmDelete) {
                    Button("Delete", role: .destructive) { Task { if await m.delete() { done(nil) } } }
                    Button("Cancel", role: .cancel) {}
                } message: {
                    Text("Its chats are deleted too. This can't be undone.")
                }
            }
            HStack(spacing: 10) {
                Button { done(nil) } label: { Text("Cancel").frame(maxWidth: .infinity) }
                    .buttonStyle(SecondaryButton(height: 44))
                    .keyboardShortcut(.cancelAction)
                Button { Task { if let bot = await m.save() { done(bot) } } } label: {
                    Text(m.isNew ? "Create bot" : "Save").frame(maxWidth: .infinity)
                }
                .buttonStyle(PrimaryButton(height: 44))
                .keyboardShortcut(.defaultAction)
                .disabled(!m.canSave)
            }
        }
        .padding(28)
        .frame(width: 320)
        .frame(maxHeight: .infinity)
        .background(t.panel)
        .overlay(alignment: .leading) { Rectangle().fill(t.line).frame(width: 1) }
    }

    private var looks: some View {
        HStack(alignment: .top, spacing: 22) {
            VStack(spacing: 14) {
                AvatarView(tone: m.draft.tone, character: m.draft.character, size: 112)
                Button { m.surprise() } label: { Label("Surprise me", systemImage: "dice") }
                    .buttonStyle(SecondaryButton(height: 30))
                    .fixedSize()
            }
            VStack(alignment: .leading, spacing: 16) {
            LazyVGrid(columns: Array(repeating: GridItem(.fixed(52), spacing: 8), count: 7), spacing: 8) {
                ForEach(Blocks.chars.filter { $0.id != Blocks.gork }, id: \.id) { ch in
                    let on = m.draft.character == ch.id
                    Button { m.draft.character = ch.id } label: {
                        BlockAvatar(id: ch.id, size: 46, animated: false, tint: Blocks.tint(m.draft.tone))
                            .frame(width: 52, height: 52)
                            .background(on ? t.selected : t.card, in: RoundedRectangle(cornerRadius: 13))
                            .overlay(RoundedRectangle(cornerRadius: 13).strokeBorder(on ? t.ink : t.line, lineWidth: on ? 1.5 : 1))
                    }
                    .buttonStyle(.plain).pointerCursor()
                    .help("\(ch.name) · \(ch.note)")
                    .accessibilityLabel(ch.name)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
            colours
            }
        }
    }

    /// Original (the character's own colours) or one of five pastels, saved as the bot's tone.
    private var colours: some View {
        let ch = Blocks.char(m.draft.character)
        let can = Blocks.tintable(ch)
        let own = Blocks.ownTone(ch)
        let picked = !can || Blocks.tint(m.draft.tone) == nil ? own : m.draft.tone.uppercased()
        return HStack(spacing: 10) {
            ForEach([("Original", own)] + Blocks.tints.map { ($0.name, $0.hex) }, id: \.1) { name, hex in
                let on = picked == hex
                Button { m.draft.tone = hex } label: {
                    Circle().fill(Color(hex: hex))
                        .overlay(Circle().strokeBorder(.black.opacity(0.12)))
                        .frame(width: 24, height: 24)
                        .padding(3)
                        .overlay(Circle().strokeBorder(on ? t.ink : .clear, lineWidth: 1.5))
                }
                .buttonStyle(.plain).pointerCursor()
                .disabled(!can && name != "Original")
                .opacity(!can && name != "Original" ? 0.3 : 1)
                .help(can || name == "Original" ? name : "\(ch.name) keeps its dark finish")
                .accessibilityLabel(name)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private func field<C: View>(_ title: String, hint: String? = nil, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(title).font(.ui(size: 13, weight: .semibold))
                if let hint { Text(hint).font(.ui(size: 13)).foregroundStyle(t.muted) }
            }
            content()
        }
    }
}

/// Wrapping row of chips.
private struct FlowRow: Layout {
    var spacing: CGFloat = 8

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = arrange(width: proposal.width ?? .infinity, subviews)
        return CGSize(width: proposal.width ?? rows.map(\.width).max() ?? 0, height: rows.last.map { $0.y + $0.height } ?? 0)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for row in arrange(width: bounds.width, subviews) {
            var x = bounds.minX
            for i in row.items {
                let s = subviews[i].sizeThatFits(.unspecified)
                subviews[i].place(at: CGPoint(x: x, y: bounds.minY + row.y), proposal: .unspecified)
                x += s.width + spacing
            }
        }
    }

    private func arrange(width: CGFloat, _ subviews: Subviews) -> [(items: [Int], y: CGFloat, width: CGFloat, height: CGFloat)] {
        var rows: [(items: [Int], y: CGFloat, width: CGFloat, height: CGFloat)] = []
        var cur: [Int] = [], x: CGFloat = 0, h: CGFloat = 0, y: CGFloat = 0
        for (i, v) in subviews.enumerated() {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > width {
                rows.append((cur, y, x - spacing, h)); y += h + spacing
                cur = []; x = 0; h = 0
            }
            cur.append(i); x += s.width + spacing; h = max(h, s.height)
        }
        if !cur.isEmpty { rows.append((cur, y, x - spacing, h)) }
        return rows
    }
}
