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
    /// A new bot's shape, face and colour follow its name until the person picks one.
    @Published var autoLook: Bool
    /// A new bot starts with one question, "What should it do?"; Gork drafts the rest from the answer.
    @Published var asking: Bool
    @Published var idea = ""
    @Published var drafting = false
    /// The form was filled in by Gork, from `idea`.
    @Published var drafted = false

    init(bot: Bot?) {
        original = bot
        autoLook = bot == nil
        asking = bot == nil
        var d = bot.map(BotDraft.init) ?? BotDraft()
        d.tone = Clay.tone(d.tone, master: bot?.isMaster == true).hex
        d.shape = Clay.shape(d.shape); d.mood = Clay.mood(d.mood)
        draft = d
        modelOverride = bot?.model ?? ""
        nameChanged()
    }

    func nameChanged() {
        guard autoLook else { return }
        let s = Blocks.nameSeed(draft.name)
        draft.shape = Clay.shapes[s % Clay.shapes.count].0
        draft.mood = Clay.faces[(s / 3) % Clay.faces.count].0
        draft.tone = Clay.tones[(s / 33) % Clay.tones.count].hex
    }
    func shape(_ id: String) { draft.shape = id; autoLook = false }
    func face(_ id: String) { draft.mood = id; autoLook = false }
    func colour(_ hex: String) { draft.tone = hex; autoLook = false }

    var isNew: Bool { original == nil }

    /// Name, description, skills and independence from the one-line idea, then on to the form to review.
    func draftFromIdea() async {
        struct Ask: Encodable { let idea: String }
        struct Draft: Decodable { let name: String; let persona: String; let skills: [String]; let autonomy: String }
        drafting = true
        defer { drafting = false }
        do {
            let d: Draft = try await API.send("POST", "api/bots/draft", body: Ask(idea: idea))
            draft.name = d.name; draft.persona = d.persona; draft.skills = d.skills; draft.autonomy = d.autonomy
            nameChanged()
            error = nil; drafted = true; asking = false
        } catch {
            self.error = error.localizedDescription
        }
    }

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

    func toggle(_ skill: String) {
        if let i = draft.skills.firstIndex(of: skill) { draft.skills.remove(at: i) } else { draft.skills.append(skill) }
        if !draft.skills.contains("browser") { draft.skills.removeAll { $0 == "payments" } } // payments goes through the browser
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

/// The sparkles button in the corner of a text box: has the model write what goes in it. Spins while it writes.
struct Wand: View {
    @Environment(\.theme) private var t
    let busy: Bool
    let off: Bool
    let help: String
    let label: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Group {
                if busy { Spinner() }
                else { Image(systemName: "sparkles").resizable().scaledToFit().fontWeight(.semibold).symbolRenderingMode(.hierarchical).frame(width: 16, height: 16) }
            }
            .frame(width: 34, height: 34)
            .background(off ? t.soft : t.accent, in: Circle())
            .overlay(Circle().strokeBorder(off ? t.line : .clear))
            .contentShape(Circle())
        }
        .buttonStyle(.plain).pointerCursor()
        .foregroundStyle(off ? t.muted : t.onAccent)
        .disabled(off || busy)
        .help(help)
        .accessibilityLabel(label)
        .padding(6)
    }
}

struct BotEditor: View {
    @StateObject private var m: BotEditorModel
    @Environment(\.theme) private var t
    /// The shape, face and colour pickers, folded away until asked for.
    @State private var lookOpen = false
    /// Called with the saved bot, or nil when cancelled / deleted.
    let done: (Bot?) -> Void

    init(bot: Bot?, done: @escaping (Bot?) -> Void) {
        _m = StateObject(wrappedValue: BotEditorModel(bot: bot))
        self.done = done
    }

    // Grouped so related skills sit together. Payments works through the browser, so it's off until Browser is on.
    private static let skills: [(group: String, items: [(id: String, label: String, icon: String)])] = [
        ("People", [("email", "Email", "envelope"), ("calendar", "Calendar", "calendar"), ("phone", "Phone", "iphone"), ("reminders", "Reminders", "bell")]),
        ("Web and money", [("browser", "Browser", "globe"), ("payments", "Payments", "creditcard")]),
        ("Home", [("machines", skillName("machines"), "terminal"), ("files", "Files", "folder"), ("photos", "Photos", "photo.on.rectangle")]),
        ("Everyday", [("tools", "Tools", "wrench.and.screwdriver"), ("swiggy", "Swiggy", "fork.knife")]),
    ]
    private static let autonomy: [(id: String, label: String, hint: String)] = [
        ("ask", "Ask me first", "Checks with you before every action."),
        ("balanced", "Balanced", "Acts on its own, asks before anything big."),
        ("auto", "Just do it", "Gets it done. Only asks before paying."),
    ]

    /// Writes the description from the name. Needs a name; spins while the model writes.
    private var wand: some View {
        let noName = m.draft.name.trimmingCharacters(in: .whitespaces).isEmpty
        return Wand(busy: m.describing, off: noName, help: noName ? "Name the bot first" : "Write this from the name",
                    label: "Write the description from the name") { Task { await m.describe() } }
    }

    var body: some View {
        if m.asking { ask } else { form }
    }

    private static let ideas = ["Plans my weekend trips", "Keeps an eye on my bills", "Sums up my inbox every morning", "Sorts my new photos", "Checks on my home servers"]

    /// Step one of a new bot: say what it should do, in a sentence.
    private var ask: some View {
        let empty = m.idea.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return VStack(spacing: 20) {
            Spacer(minLength: 0)
            AvatarView(tone: "", shape: "circle", mood: "attentive", master: true, size: 96)
            VStack(spacing: 6) {
                Text("What should your new bot do?").font(.ui(size: TextSize.display, weight: .bold)).tracking(-0.5)
                Text("Say it in a sentence. Gork drafts the rest, and you can change anything before it's made.")
                    .font(.ui(size: TextSize.lead)).foregroundStyle(t.muted)
            }
            TextEditor(text: $m.idea)
                .font(.ui(size: TextSize.subhead)).lineSpacing(3)
                .scrollContentBackground(.hidden).scrollIndicators(.never)
                .padding(12)
                .frame(width: 600, height: 96)
                .background(t.card, in: RoundedRectangle(cornerRadius: Radius.xl))
                .overlay(RoundedRectangle(cornerRadius: Radius.xl).strokeBorder(t.line))
                .overlay(alignment: .topLeading) {
                    if m.idea.isEmpty {
                        Text("e.g. Finds cheap flights and tells me when prices drop").font(.ui(size: TextSize.subhead)).foregroundStyle(t.muted)
                            .padding(.horizontal, 17).padding(.vertical, 12).allowsHitTesting(false)
                    }
                }
                .accessibilityLabel("What should your new bot do?")
            FlowRow(spacing: 8) {
                ForEach(Self.ideas, id: \.self) { i in
                    Button(i) { m.idea = i }.buttonStyle(ChipButton(on: m.idea == i))
                }
            }
            .frame(width: 600)
            if let error = m.error {
                Text(error).font(.ui(size: TextSize.meta)).foregroundStyle(Theme.danger).textSelection(.enabled)
            }
            Spacer(minLength: 0)
            HStack(spacing: 10) {
                Button("Fill it in myself") { m.error = nil; m.asking = false }.buttonStyle(SecondaryButton(height: 40))
                Spacer()
                Button("Cancel") { done(nil) }.buttonStyle(SecondaryButton(height: 40)).keyboardShortcut(.cancelAction)
                Button { Task { await m.draftFromIdea() } } label: {
                    HStack(spacing: 8) {
                        if m.drafting { Spinner() }
                        Text(m.drafting ? "Drafting…" : "Draft it")
                    }
                    .frame(minWidth: 96)
                }
                .buttonStyle(PrimaryButton(height: 40))
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(empty || m.drafting)
                .help("Draft it (⌘↩)")
            }
        }
        .padding(32)
        .foregroundStyle(t.ink)
        .frame(width: 960, height: 660)
        .background(t.bg)
    }

    private var form: some View {
        HStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(m.isNew ? "New bot" : "Edit \(m.original!.name)")
                            .font(.ui(size: TextSize.title, weight: .bold)).tracking(-0.4)
                        if m.drafted {
                            Text("Gork drafted this from “\(m.idea.trimmingCharacters(in: .whitespacesAndNewlines))”. Change anything, then create it.")
                                .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                        }
                    }
                    looks
                    field("Name") {
                        FieldBox { TextField("", text: $m.draft.name, prompt: Text("e.g. Trip Buddy").foregroundStyle(t.muted)) }
                            .onChange(of: m.draft.name) { m.nameChanged() }
                    }
                    field("What should it do?", hint: "Describe it like you would to a friend.") {
                        TextEditor(text: $m.draft.persona)
                            .font(.ui(size: TextSize.body))
                            .lineSpacing(3)
                            .scrollContentBackground(.hidden)
                            .scrollIndicators(.never)
                            .contentMargins(.bottom, 40, for: .scrollContent) // the last line can scroll clear of the wand; the rest scrolls past it
                            .padding(8)
                            .frame(minHeight: 120)
                            .background(t.card, in: RoundedRectangle(cornerRadius: Radius.md))
                            .overlay(RoundedRectangle(cornerRadius: Radius.md).strokeBorder(t.line))
                            .overlay(alignment: .bottomTrailing) { wand }
                    }
                    if m.original?.isMaster != true {
                        field("What can it use?") {
                            VStack(alignment: .leading, spacing: 12) {
                                ForEach(Self.skills, id: \.group) { g in
                                    VStack(alignment: .leading, spacing: 6) {
                                        Text(g.group).font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                                        FlowRow(spacing: 8) {
                                            ForEach(g.items, id: \.id) { s in
                                                let on = m.draft.skills.contains(s.id)
                                                Button { m.toggle(s.id) } label: {
                                                    // A skill that is one service (Swiggy) shows its logo; the rest an SF Symbol.
                                                    if let logo = BrandLogo.view(s.id) { Label { Text(s.label) } icon: { logo.frame(width: 13, height: 13) } } else { Label(s.label, systemImage: s.icon) }
                                                }
                                                    .buttonStyle(ChipButton(on: on))
                                                    .disabled(s.id == "payments" && !m.draft.skills.contains("browser"))
                                                    .help(s.id == "payments" && !m.draft.skills.contains("browser") ? "Turn on Browser first: payments happen in the browser." : "")
                                                    .accessibilityAddTraits(on ? .isSelected : [])
                                            }
                                        }
                                    }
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
                                        .font(.ui(size: TextSize.label, weight: on ? .semibold : .medium))
                                        .padding(.horizontal, 16).frame(height: 34)
                                        .background(on ? t.card : .clear, in: RoundedRectangle(cornerRadius: Radius.md))
                                        .shadow(color: .black.opacity(on ? 0.08 : 0), radius: 2, y: 1)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain).pointerCursor()
                            }
                        }
                        .padding(4)
                        .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.lg))
                        Text(Self.autonomy.first { $0.id == m.draft.autonomy }?.hint ?? "")
                            .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
                    }
                }
                .padding(32)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .frame(width: 640) // fixed, so the form never squeezes the side panel
            .background(t.bg)

            side
        }
        .foregroundStyle(t.ink)
        .frame(width: 960, height: 660)
        .task { await m.loadModels() }
    }

    private var side: some View {
        VStack(alignment: .leading, spacing: 18) {
            SectionLabel("Preview")
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    preview(44)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(m.draft.name.isEmpty ? "Your bot" : m.draft.name).font(.ui(size: TextSize.subhead, weight: .bold))
                        Text("\(m.draft.skills.count) skills · \(Self.autonomy.first { $0.id == m.draft.autonomy }?.label ?? "")")
                            .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                    }
                }
                Text(m.original?.isMaster == true ? "Your main assistant." : "Gork will send matching requests here automatically.")
                    .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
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
                    .font(.ui(size: TextSize.meta)).foregroundStyle(Color(hex: "#B8761F"))
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text("Pick a model just for this bot, or keep the one from Settings.").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
            }
            HStack(spacing: 6) {
                // The ⓘ sits on the text's baseline, the same size as the text, so it lines up with the words.
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    Text("Auto mode")
                    InfoTip("Runs commands without asking you first. Reading key files (.ssh, .env…) still asks, and sudo is never used.")
                }
                .font(.ui(size: TextSize.label, weight: .medium))
                Spacer(minLength: 8)
                Toggle("Auto mode", isOn: $m.draft.autoMode).toggleStyle(SwitchStyle()).accessibilityLabel("Auto mode")
            }
            .zIndex(1) // the ⓘ note draws over what's below
            .padding(.top, 4)
            if let error = m.error {
                Text(error).font(.ui(size: TextSize.meta)).foregroundStyle(Theme.danger).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            }

            Spacer()
            if let original = m.original, !original.isMaster {
                Button { m.confirmDelete = true } label: {
                    Label("Delete bot", systemImage: "trash").frame(maxWidth: .infinity)
                }
                .buttonStyle(SecondaryButton(height: 40, danger: true))
                .confirm($m.confirmDelete, title: "Delete \(original.name)?", message: "Its chats are deleted too. This can't be undone.", action: "Delete") {
                    Task { if await m.delete() { done(nil) } }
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
        // The edge line goes with the background, so the ⓘ note can draw over it.
        .background { t.panel.overlay(alignment: .leading) { Rectangle().fill(t.line).frame(width: 1) } }
    }

    private func preview(_ size: CGFloat) -> some View {
        AvatarView(tone: m.draft.tone, shape: m.draft.shape, mood: m.draft.mood, master: m.original?.isMaster == true, size: size)
    }

    /// The avatar: a shape, a face and a colour, picked from the name until the person picks. Gork keeps its circle and face.
    private var looks: some View {
        let master = m.original?.isMaster == true
        // Labelled like the fields below it: the title above, the hint beside it.
        return field("Avatar", hint: master ? "Gork's own look" : m.autoLook ? "Picked from the name" : nil) { VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 16) {
                preview(112)
                if !master { // Gork's look is fixed: black, a circle, the attentive face
                    Button(lookOpen ? "Done" : "Change look") { withAnimation(.easeOut(duration: 0.2)) { lookOpen.toggle() } }
                        .buttonStyle(SecondaryButton(height: 30))
                }
            }
            if lookOpen && !master { VStack(alignment: .leading, spacing: 10) {
                if !master {
                    picker("Shape", Clay.shapes, on: m.draft.shape, size: 40) { id in
                        AvatarView(tone: m.draft.tone, shape: id, mood: m.draft.mood, size: 32)
                    } pick: { m.shape($0) }
                    picker("Face", Clay.faces, on: m.draft.mood, size: 40) { id in
                        AvatarView(tone: m.draft.tone, shape: m.draft.shape, mood: id, size: 32)
                    } pick: { m.face($0) }
                }
                colours("Pastel", Clay.pastels)
                colours("Bright", Clay.brights)
                colours("Matte", Clay.mattes)
            } }
        } }
    }

    private func picker<V: View>(_ title: String, _ items: [(String, String)], on: String, size: CGFloat,
                                 @ViewBuilder cell: @escaping (String) -> V, pick: @escaping (String) -> Void) -> some View {
        HStack(spacing: 6) {
            Text(title).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted).frame(width: 48, alignment: .leading)
            ForEach(items, id: \.0) { id, name in
                let sel = on == id
                Button { pick(id) } label: {
                    cell(id).frame(width: size, height: size)
                        .background(sel ? t.selected : .clear, in: RoundedRectangle(cornerRadius: Radius.md))
                        .overlay(RoundedRectangle(cornerRadius: Radius.md).strokeBorder(sel ? t.ink : .clear, lineWidth: 1.5))
                        .contentShape(RoundedRectangle(cornerRadius: Radius.md))
                }
                .buttonStyle(.plain).pointerCursor()
                .help(name)
                .accessibilityLabel(name)
                .accessibilityAddTraits(sel ? .isSelected : [])
            }
        }
    }

    private func colours(_ title: String, _ tones: [Clay.Tone]) -> some View {
        HStack(spacing: 6) {
            Text(title).font(.ui(size: TextSize.meta, weight: .semibold)).foregroundStyle(t.muted).frame(width: 48, alignment: .leading)
            ForEach(tones, id: \.hex) { c in
                let on = m.draft.tone.caseInsensitiveCompare(c.hex) == .orderedSame
                Button { m.colour(c.hex) } label: {
                    Circle().fill(Color(hex: c.hex))
                        .overlay(Circle().strokeBorder(.black.opacity(0.12)))
                        .frame(width: 24, height: 24)
                        .padding(3)
                        .overlay(Circle().strokeBorder(on ? t.ink : .clear, lineWidth: 1.5))
                }
                .buttonStyle(.plain).pointerCursor()
                .help(c.name)
                .accessibilityLabel(c.name)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private func field<C: View>(_ title: String, hint: String? = nil, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(title).font(.ui(size: TextSize.label, weight: .semibold))
                if let hint { Text(hint).font(.ui(size: TextSize.label)).foregroundStyle(t.muted) }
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
