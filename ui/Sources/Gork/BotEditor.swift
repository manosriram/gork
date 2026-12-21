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
    /// Where the editor is. A new bot starts by describing it; Gork drafts the rest and shows the look.
    /// "Fill it in myself" and "Edit details" open the form. An existing bot opens on the form.
    enum Step { case describe, details, look }
    @Published var step: Step
    @Published var idea = ""
    @Published var drafting = false
    /// The form was filled in by Gork, from `idea`.
    @Published var drafted = false

    init(bot: Bot?) {
        original = bot
        autoLook = bot == nil
        step = bot == nil ? .describe : .details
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
    /// A random look no other bot wears; any look once every combination is taken.
    func surprise(others: [Bot]) {
        let key = { (s: String, m: String, t: String) in "\(Clay.shape(s))|\(Clay.mood(m))|\(Clay.tone(t).hex.lowercased())" }
        let taken = Set(others.filter { $0.id != original?.id }.map { key($0.shape, $0.mood, $0.tone) })
        let all = Clay.shapes.flatMap { s in Clay.faces.flatMap { f in Clay.tones.map { (s.0, f.0, $0.hex) } } }
        let free = all.filter { !taken.contains(key($0.0, $0.1, $0.2)) }
        let pick = (free.isEmpty ? all : free).randomElement()!
        draft.shape = pick.0; draft.mood = pick.1; draft.tone = pick.2
        autoLook = false
    }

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
            error = nil; drafted = true; step = .look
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
                else { Image(systemName: "sparkles").resizable().scaledToFit().fontWeight(.semibold).symbolRenderingMode(.hierarchical).frame(width: 14, height: 14) }
            }
            .frame(width: 28, height: 28)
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

/// New bot and Edit bot, as one sheet in steps. A new bot: describe it in a sentence, then Gork's draft beside the look dial.
/// The form (Details) is a side trip from either; an existing bot goes Details, then Look, then Save.
struct BotEditor: View {
    @StateObject private var m: BotEditorModel
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    /// Called with the saved bot, or nil when cancelled / deleted.
    let done: (Bot?) -> Void

    init(bot: Bot?, done: @escaping (Bot?) -> Void) {
        _m = StateObject(wrappedValue: BotEditorModel(bot: bot))
        self.done = done
    }

    // Payments works through the browser, so it's off until Browser is on.
    private static let skills: [(id: String, label: String)] = [
        ("email", "Email"), ("calendar", "Calendar"), ("phone", "Phone"), ("reminders", "Reminders"), ("browser", "Browser"), ("payments", "Payments"),
        ("machines", skillName("machines")), ("files", "Files"), ("photos", "Photos"), ("tools", "Tools"), ("swiggy", "Swiggy"),
    ]
    private static let autonomy: [(id: String, label: String, hint: String)] = [
        ("ask", "Ask me first", "Checks with you before every action."),
        ("balanced", "Balanced", "Acts on its own, asks before anything big."),
        ("auto", "Just do it", "Gets it done. Only asks before paying."),
    ]
    private static let ideas = ["Plans my weekend trips", "Keeps an eye on my bills", "Sums up my inbox every morning", "Sorts my new photos", "Checks on my home servers"]

    private var master: Bool { m.original?.isMaster == true }
    private var title: String { m.isNew ? "New bot" : "Edit \(m.original!.name)" }

    var body: some View {
        VStack(spacing: 0) {
            header
            Group {
                switch m.step {
                case .describe: describe
                case .details: details
                case .look: look
                }
            }
            if let error = m.error {
                Text(error).font(.ui(size: TextSize.meta)).foregroundStyle(Theme.danger).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 20).padding(.bottom, 8)
            }
            footer
        }
        .frame(width: m.step == .describe ? 640 : m.step == .look ? 840 : 520)
        .background(t.card)
        .foregroundStyle(t.ink)
        .task { await m.loadModels() }
    }

    // MARK: Header and footer

    /// The title, then the steps: they say how much is left, so nobody wonders if Create is near.
    private var header: some View {
        HStack(spacing: 16) {
            Text(title).font(.ui(size: TextSize.subhead, weight: .semibold))
            Spacer()
            if !master {
                let steps: [(Int, String, BotEditorModel.Step)] = m.isNew && m.step != .details
                    ? [(1, "Describe", .describe), (2, "Look", .look)]
                    : [(1, "Details", .details), (2, "Look", .look)]
                ForEach(steps, id: \.0) { n, name, step in
                    let current = m.step == step
                    let reached = current || steps.firstIndex { $0.2 == m.step }.map { n - 1 < $0 } == true
                    HStack(spacing: 6) {
                        Text("\(n)").font(.ui(size: TextSize.caption, weight: .semibold))
                            .frame(width: 18, height: 18)
                            .background(reached ? t.accent : t.selected, in: Circle())
                            .foregroundStyle(reached ? .white : t.muted)
                        Text(name).font(.ui(size: TextSize.meta, weight: current ? .semibold : .regular))
                            .foregroundStyle(reached ? t.ink : t.muted)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityAddTraits(current ? .isSelected : [])
                }
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 14)
        .overlay(alignment: .bottom) { Rectangle().fill(t.line).frame(height: 1) }
    }

    private var footer: some View {
        HStack(spacing: 8) {
            switch m.step {
            case .describe:
                Button("Fill it in myself") { m.error = nil; m.step = .details }
                    .buttonStyle(.plain).pointerCursor().font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.accent)
            case .details:
                if m.isNew {
                    Button { m.step = m.drafted ? .look : .describe } label: { Label("Back", systemImage: "chevron.left") }.buttonStyle(.borderless).pointerCursor()
                } else if let original = m.original, !original.isMaster {
                    Button("Delete…") { m.confirmDelete = true }.buttonStyle(SecondaryButton(height: 28, danger: true))
                        .confirm($m.confirmDelete, title: "Delete \(original.name)?", message: "Its chats are deleted too. This can't be undone.", action: "Delete") {
                            Task { if await m.delete() { done(nil) } }
                        }
                }
            case .look:
                Button { m.step = m.drafted ? .describe : .details } label: { Label("Back", systemImage: "chevron.left") }.buttonStyle(.borderless).pointerCursor()
            }
            Spacer()
            Button("Cancel") { done(nil) }.buttonStyle(SecondaryButton(height: 28)).keyboardShortcut(.cancelAction)
            primary
        }
        .padding(.horizontal, 20).padding(.vertical, 12)
        .overlay(alignment: .top) { Rectangle().fill(t.line).frame(height: 1) }
    }

    /// The one filled button: it names what happens next.
    @ViewBuilder private var primary: some View {
        switch m.step {
        case .describe:
            let empty = m.idea.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            Button { Task { await m.draftFromIdea() } } label: {
                HStack(spacing: 6) {
                    if m.drafting { Spinner(size: 12) }
                    Text(m.drafting ? "Drafting…" : "Draft it  ⌘↩")
                }
            }
            .buttonStyle(PrimaryButton(height: 28))
            .keyboardShortcut(.return, modifiers: .command)
            .disabled(empty || m.drafting)
        case .details where !master:
            Button("Next: look") { m.step = .look }.buttonStyle(PrimaryButton(height: 28)).keyboardShortcut(.defaultAction)
                .disabled(m.draft.name.trimmingCharacters(in: .whitespaces).isEmpty)
        default:
            let name = m.draft.name.trimmingCharacters(in: .whitespaces)
            Button(m.isNew ? (name.isEmpty ? "Create bot" : "Create \(name)") : "Save") {
                Task { if let bot = await m.save() { done(bot) } }
            }
            .buttonStyle(PrimaryButton(height: 28)).keyboardShortcut(.defaultAction)
            .disabled(!m.canSave)
            .help(m.canSave ? "" : "Give it a name and say what it does")
        }
    }

    // MARK: Describe

    /// One question, big and centred, with Gork's head above it: Gork is the one who drafts the bot.
    private var describe: some View {
        VStack(spacing: 16) {
            AvatarView(tone: "", shape: "circle", mood: "attentive", master: true, size: 56)
            VStack(spacing: 6) {
                Text("What should your new bot do?").font(.ui(size: 22, weight: .bold))
                Text("Say it in a sentence. Gork drafts the rest, and you can change anything before it's made.")
                    .font(.ui(size: TextSize.label)).foregroundStyle(t.muted).multilineTextAlignment(.center)
            }
            TextEditor(text: $m.idea)
                .font(.ui(size: TextSize.lead)).lineSpacing(4)
                .scrollContentBackground(.hidden).scrollIndicators(.never)
                .padding(.horizontal, 9).padding(.vertical, 8)
                .frame(height: 86)
                .background(t.card, in: RoundedRectangle(cornerRadius: 10))
                .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.accent, lineWidth: 1.5))
                .background(RoundedRectangle(cornerRadius: 13).fill(t.accent.opacity(0.1)).padding(-3))
                .overlay(alignment: .topLeading) {
                    if m.idea.isEmpty {
                        Text("e.g. Finds cheap flights and tells me when prices drop").font(.ui(size: TextSize.lead)).foregroundStyle(t.muted)
                            .padding(.horizontal, 14).padding(.vertical, 8).allowsHitTesting(false)
                    }
                }
                .accessibilityLabel("What should your new bot do?")
            VStack(alignment: .leading, spacing: 8) {
                Text("Or start from one of these").font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted)
                // Fills the box rather than skipping it, so the sentence can still be edited.
                FlowRow(spacing: 6) {
                    ForEach(Self.ideas, id: \.self) { i in Button(i) { m.idea = i }.buttonStyle(ChipButton(on: m.idea == i)) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 40).padding(.top, 32).padding(.bottom, 28)
    }

    // MARK: Look

    /// The dial gets the left and the most room: this step is about the look. Gork's draft sits beside it,
    /// with the name editable since a name and a face are judged together.
    private var look: some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(spacing: 8) {
                Text(m.autoLook ? (m.drafted ? "Gork picked this look. Turn a ring to change it." : "Picked from the name. Turn a ring to change it.") : "Turn a ring, or use the arrows.")
                    .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                LookDials(shape: m.draft.shape, mood: m.draft.mood, tone: m.draft.tone,
                          pickShape: { m.shape($0) }, pickFace: { m.face($0) }, pickTone: { m.colour($0) })
                Button("Surprise me") { m.surprise(others: root.bots) }.buttonStyle(SecondaryButton(height: 28))
            }
            .padding(.horizontal, 20).padding(.top, 16).padding(.bottom, 20)
            .background(t.soft, in: RoundedRectangle(cornerRadius: 10))
            .padding(16)

            VStack(alignment: .leading, spacing: 14) {
                if m.drafted {
                    Text("Gork drafted this from “\(m.idea.trimmingCharacters(in: .whitespacesAndNewlines))”")
                        .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(2)
                }
                field("Name") {
                    TextField("", text: $m.draft.name, prompt: Text("e.g. Trip Buddy"))
                        .textFieldStyle(.roundedBorder).font(.ui(size: TextSize.label))
                        .onChange(of: m.draft.name) { m.nameChanged() }
                }
                field("What it does") {
                    Text(m.draft.persona.isEmpty ? "Nothing yet" : m.draft.persona).font(.ui(size: TextSize.label)).lineSpacing(2)
                        .foregroundStyle(m.draft.persona.isEmpty ? t.muted : t.ink).lineLimit(5).fixedSize(horizontal: false, vertical: true)
                }
                if !m.draft.skills.isEmpty {
                    field("Skills") {
                        FlowRow(spacing: 6) {
                            ForEach(m.draft.skills, id: \.self) { s in
                                Text(skillName(s)).font(.ui(size: TextSize.caption, weight: .medium))
                                    .padding(.horizontal, 8).frame(height: 22).background(t.selected, in: Capsule())
                            }
                        }
                    }
                }
                field("Before acting") {
                    Text(Self.autonomy.first { $0.id == m.draft.autonomy }?.label ?? "").font(.ui(size: TextSize.label))
                }
                Button("Edit details") { m.step = .details }
                    .buttonStyle(.plain).pointerCursor().font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.accent)
            }
            .padding(.vertical, 24).padding(.trailing, 24)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    // MARK: Details

    /// The form: fields in decision order, name to how careful, then brain and auto mode, which most never change.
    private var details: some View {
        VStack(alignment: .leading, spacing: 14) {
            if master {
                HStack(spacing: 10) {
                    AvatarView(tone: "", shape: "circle", mood: "attentive", master: true, size: 32)
                    Text("Gork keeps its own look.").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                }
            }
            field("Name") {
                TextField("", text: $m.draft.name, prompt: Text("e.g. Trip Buddy"))
                    .textFieldStyle(.roundedBorder).font(.ui(size: TextSize.label))
                    .onChange(of: m.draft.name) { m.nameChanged() }
            }
            field("What it does") {
                TextEditor(text: $m.draft.persona)
                    .font(.ui(size: TextSize.label)).lineSpacing(3)
                    .scrollContentBackground(.hidden).scrollIndicators(.never)
                    .contentMargins(.trailing, 36, for: .scrollContent) // clear of the wand
                    .padding(.horizontal, 5).padding(.vertical, 6)
                    .frame(height: 84)
                    .background(t.card, in: RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(t.line))
                    .overlay(alignment: .bottomTrailing) { wand }
            }
            if !master {
                field("Skills") {
                    FlowRow(spacing: 6) {
                        ForEach(Self.skills, id: \.id) { s in
                            let on = m.draft.skills.contains(s.id), locked = s.id == "payments" && !m.draft.skills.contains("browser")
                            Button(s.label) { m.toggle(s.id) }
                                .buttonStyle(ChipButton(on: on, height: 26))
                                .disabled(locked).opacity(locked ? 0.45 : 1)
                                .help(locked ? "Turn on Browser first: payments happen in the browser." : "")
                                .accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                }
            }
            field("Before acting") {
                Segmented(options: Self.autonomy.map { ($0.id, $0.label) }, selected: $m.draft.autonomy).fixedSize()
                Text(Self.autonomy.first { $0.id == m.draft.autonomy }?.hint ?? "").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
            }
            HStack(alignment: .top, spacing: 12) {
                field("Brain") {
                    if let st = m.settings {
                        let defaultName = st.models.first { $0.id == st.model }?.name ?? st.model
                        Dropdown(options: [("", "Same as Gork (\(defaultName))")] + st.models.map { ($0.id, $0.name) }, selected: m.modelOverride) { m.modelOverride = $0 }
                    } else {
                        Spinner(size: 12).frame(height: 30)
                    }
                }
                .frame(maxWidth: .infinity)
                field("Auto mode") {
                    HStack(spacing: 8) {
                        Toggle("Auto mode", isOn: $m.draft.autoMode).toggleStyle(SwitchStyle()).accessibilityLabel("Auto mode")
                        Text(m.draft.autoMode ? "On" : "Off").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                        InfoTip("Runs commands without asking you first. Reading key files (.ssh, .env…) still asks, and sudo is never used.")
                    }
                    .frame(height: 30)
                }
                .frame(maxWidth: .infinity)
                .zIndex(1) // the ⓘ note draws over what's below
            }
            if let warning = m.switchWarning {
                Label(warning, systemImage: "exclamationmark.triangle.fill")
                    .font(.ui(size: TextSize.meta)).foregroundStyle(Color(hex: "#B8761F"))
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(20)
    }

    /// Writes the description from the name. Needs a name; spins while the model writes.
    private var wand: some View {
        let noName = m.draft.name.trimmingCharacters(in: .whitespaces).isEmpty
        return Wand(busy: m.describing, off: noName, help: noName ? "Name the bot first" : "Write this from the name",
                    label: "Write the description from the name") { Task { await m.describe() } }
    }

    /// A label in 12pt above its control.
    private func field<C: View>(_ title: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.ui(size: TextSize.meta, weight: .medium))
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
