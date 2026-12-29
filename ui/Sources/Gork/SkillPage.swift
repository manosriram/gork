import SwiftUI

@MainActor
final class SkillModel: ObservableObject {
    let original: Bot?
    @Published var draft: BotDraft
    @Published var saving = false
    @Published var describing = false
    @Published var error: String?
    @Published var settings: ModelSettings?
    @Published var modelsError: String?
    /// A new skill starts as a sentence, which Gork turns into the form.
    @Published var describingIt: Bool
    @Published var idea = ""
    @Published var drafting = false
    /// "Change it by talking": what's asked, what Gork says it changed, and the form as it was before, for Undo.
    @Published var ask = ""
    @Published var revising = false
    @Published var said: String?
    private var before: BotDraft?
    private let start: BotDraft

    init(bot: Bot?, others: [Bot]) {
        original = bot
        describingIt = bot == nil
        var d = bot.map(BotDraft.init) ?? BotDraft()
        if bot == nil { d.color = SkillLook.next(others.map(\.color)); d.icon = "spark" }
        draft = d
        start = d
    }

    var isNew: Bool { original == nil }
    var changed: Bool { draft != start || !idea.isEmpty }
    var canSave: Bool {
        !draft.name.trimmingCharacters(in: .whitespaces).isEmpty && !draft.persona.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !saving && (isNew || changed)
    }

    func fill(_ d: SkillDraft) {
        draft.name = d.name; draft.persona = d.persona; draft.use_for = d.use_for ?? ""
        draft.skills = d.skills ?? []; draft.autonomy = d.autonomy ?? "balanced"
        if let i = d.icon { draft.icon = i }
        if let c = d.color { draft.color = c }
        error = nil; describingIt = false
    }

    /// Everything but the model and Auto mode from the one-line idea, then on to the form to review.
    func draftFromIdea() async {
        drafting = true
        defer { drafting = false }
        do { fill(try await API.send("POST", "api/bots/draft", body: ["idea": idea])) } catch { self.error = error.localizedDescription }
    }

    func loadModels() async {
        do {
            let loaded: ModelSettings = try await API.get("api/settings")
            settings = loaded
            modelsError = nil
            while !Task.isCancelled, settings?.agents?.contains(where: { $0.error == "Still checking…" }) == true {
                try? await Task.sleep(for: .seconds(2))
                if let refreshed: ModelSettings = try? await API.get("api/settings") { settings = refreshed }
            }
        } catch {
            if settings == nil { modelsError = error.localizedDescription }
        }
    }

    /// Set when a skill is being moved to a different model.
    var switchWarning: String? {
        guard let original, original.model != draft.model, let st = settings else { return nil }
        let id = draft.model ?? st.model
        return modelSwitchWarning(st.models.first { $0.id == id }?.name ?? id)
    }

    /// The wand: "What to do", written from the name. Replaces what's there.
    func describe() async {
        struct Ask: Encodable { let name: String; let skills: [String] }
        describing = true
        defer { describing = false }
        do {
            let r: [String: String] = try await API.send("POST", "api/bots/describe", body: Ask(name: draft.name, skills: draft.skills))
            if let p = r["persona"] { draft.persona = p }
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    /// Works a change in plain words into the form. Nothing is saved until Save.
    func revise() async {
        struct Ask: Encodable { let ask, name, persona, use_for, autonomy: String; let skills: [String] }
        guard let original else { return }
        revising = true
        defer { revising = false }
        let was = draft
        do {
            let r: SkillRevision = try await API.send("POST", "api/bots/\(original.id)/revise", body: Ask(ask: ask, name: was.name, persona: was.persona, use_for: was.use_for, autonomy: was.autonomy, skills: was.skills))
            draft.persona = r.persona; draft.use_for = r.use_for; draft.autonomy = r.autonomy; draft.skills = r.skills
            before = was; said = r.said; ask = ""; error = nil
        } catch { self.error = error.localizedDescription }
    }
    func undo() {
        if let before { draft = before }
        before = nil; said = nil
    }

    func toggle(_ tool: String) {
        if let i = draft.skills.firstIndex(of: tool) { draft.skills.remove(at: i) } else { draft.skills.append(tool) }
        if !draft.skills.contains("browser") { draft.skills.removeAll { $0 == "payments" } } // payments goes through the browser
    }

    /// Returns the skill as saved; nil if it wasn't.
    func save() async -> Bot? {
        saving = true
        defer { saving = false }
        var body = draft
        do {
            if let original {
                return try await API.send("PUT", "api/bots/\(original.id)", body: body)
            } else {
                let s = draft.name.lowercased().unicodeScalars.reduce(7) { ($0 &* 31 &+ Int($1.value)) & 0x7FFFFFFF }
                body.shape = Clay.shapes[s % Clay.shapes.count].0
                body.mood = Clay.faces[(s / 3) % Clay.faces.count].0
                body.tone = Clay.tones[(s / 33) % Clay.tones.count].hex
                return try await API.send("POST", "api/bots", body: body)
            }
        } catch {
            self.error = error.localizedDescription
            return nil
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

/// A skill's page: what it's for and how it works, and beside that changing it by talking, how to ask for it and where it was last used.
/// Also Gork's own page, which has no look, tools or switch, and a new skill's, which starts with a sentence.
struct SkillPage: View {
    let id: String
    @ObservedObject var model: SkillModel
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var width: CGFloat = 880
    @State private var picking = false
    @State private var uses: [Conversation]?

    // Payments works through the browser, so it's off until Browser is on.
    private static let tools = ["email", "calendar", "browser", "payments", "reminders", "machines", "files", "google", "phone", "photos", "tools", "swiggy"]
    private static let ideas = ["Plans my weekend trips", "Keeps an eye on my bills", "Sums up my inbox every morning", "Sorts my new photos"]

    private var master: Bool { model.original?.isMaster == true }

    var body: some View {
        let beside = !model.isNew && width >= 760
        HStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    header
                    if let error = model.error {
                        Text(error).font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText).textSelection(.enabled)
                    }
                    if model.describingIt { describe } else { form }
                    if !model.isNew && !beside { aside }
                }
                .padding(.horizontal, 28).padding(.top, 14).padding(.bottom, 36)
                .frame(maxWidth: 640 + 56)
                .frame(maxWidth: .infinity)
            }
            .thinScrollbar()
            if beside {
                ScrollView { aside.padding(18).padding(.top, 2) }
                    .thinScrollbar()
                    .frame(width: 280)
                    .overlay(alignment: .leading) { Rectangle().fill(t.line).frame(width: 1) }
            }
        }
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
        .task(id: ObjectIdentifier(model)) { await model.loadModels() } // a saved skill gets a fresh form
        .task(id: root.chatsTick) {
            guard !model.isNew, !master else { return }
            if let list: [Conversation] = try? await API.get("api/bots/\(id)/conversations") { uses = Array(list.prefix(6)) }
        }
    }

    // MARK: Header

    private var header: some View {
        HStack(spacing: 12) {
            if master { SkillTile(gork: true, size: 32) } else if !model.describingIt {
                Button { picking = true } label: { SkillTile(color: model.draft.color, icon: model.draft.icon, size: 32) }
                    .buttonStyle(.plain).pointerCursor()
                    .help("Change colour and icon").accessibilityLabel("Change colour and icon")
                    .popover(isPresented: $picking, arrowEdge: .bottom) { LookPicker(color: $model.draft.color, icon: $model.draft.icon, worn: root.skills.filter { $0.id != id }.compactMap(\.color)).environment(\.theme, t) }
            }
            Text(model.original?.name ?? "New skill").font(.ui(size: TextSize.title, weight: .semibold)).lineLimit(1)
            Spacer(minLength: 8)
            if model.isNew {
                if !root.skills.isEmpty { Button("Cancel") { root.closeEditor(id); root.route = .skills }.buttonStyle(SecondaryButton(height: 28)) }
            } else if !master, let b = model.original {
                Text(model.draft.enabled ? "On" : "Off").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                Toggle("", isOn: $model.draft.enabled).toggleStyle(SwitchStyle()).accessibilityLabel("\(b.name) on")
                Button { root.confirmDelete = b } label: { Image(systemName: "trash") }
                    .buttonStyle(IconButton(size: 28)).help("Delete skill").accessibilityLabel("Delete skill")
            }
            if !model.describingIt {
                Button(model.isNew ? "Save skill" : "Save changes") { save() }
                    .buttonStyle(PrimaryButton(height: 28)).keyboardShortcut("s")
                    .disabled(!model.canSave)
                    .help(model.canSave ? "⌘S" : model.isNew ? "Give it a name and say what to do" : "Nothing to save yet")
            }
        }
        .frame(minHeight: 32)
    }

    private func save() {
        Task {
            guard let saved = await model.save() else { return }
            root.closeEditor(id) // before the reload, which draws the page again from what was saved
            await root.load()
            if root.route == .skill(id) || root.route == .skills { root.route = .skill(saved.id) }
        }
    }

    // MARK: New, from a sentence

    private var describe: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(alignment: .leading, spacing: 4) {
                Text("What should Gork do your way?").font(.ui(size: TextSize.heading, weight: .semibold))
                Text("Say it in a sentence. Gork drafts the skill, and nothing is saved until you've looked it over.")
                    .font(.ui(size: TextSize.label)).foregroundStyle(t.muted)
            }
            editor($model.idea, height: 90, label: "What should Gork do your way?", prompt: "e.g. When I plan trips, compare the total price with bags and prefer morning flights")
            FlowRow(spacing: 6) {
                // Fills the box rather than skipping it, so the sentence can still be edited.
                ForEach(Self.ideas, id: \.self) { i in Button(i) { model.idea = i }.buttonStyle(ChipButton(on: model.idea == i)) }
            }
            HStack(spacing: 8) {
                Button { Task { await model.draftFromIdea() } } label: {
                    HStack(spacing: 6) {
                        if model.drafting { Spinner(size: 12) }
                        Text(model.drafting ? "Drafting…" : "Draft it")
                    }
                }
                .buttonStyle(PrimaryButton(height: 28)).keyboardShortcut(.return, modifiers: .command).help("⌘↩")
                .disabled(model.drafting || model.idea.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                Button("Fill it in myself") { model.error = nil; model.describingIt = false }.buttonStyle(SecondaryButton(height: 28))
            }
        }
        .frame(maxWidth: 600, alignment: .leading)
    }

    // MARK: Form

    private var form: some View {
        VStack(alignment: .leading, spacing: 18) {
            if !master {
                field("Name") { TextField("", text: $model.draft.name, prompt: Text("e.g. Trip planning").foregroundStyle(t.muted)).font(.ui(size: TextSize.label)).boxed().accessibilityLabel("Name") }
                field("Use it for") {
                    TextField("", text: $model.draft.use_for, prompt: Text(model.original?.role ?? "e.g. Flights, stays and trip prices").foregroundStyle(t.muted))
                        .font(.ui(size: TextSize.label)).boxed().accessibilityLabel("Use it for")
                }
            }
            field(master ? "How Gork works" : "How to do it") {
                editor($model.draft.persona, height: 150, label: "What to do", prompt: "How you want it done, step by step")
                    .overlay(alignment: .bottomTrailing) { if !master { wand } }
            }
            if !master {
                field("Tools") {
                    FlowRow(spacing: 6) {
                        ForEach(Self.tools, id: \.self) { s in
                            let on = model.draft.skills.contains(s), locked = s == "payments" && !model.draft.skills.contains("browser")
                            Button { model.toggle(s) } label: {
                                if on { Label(toolName(s), systemImage: "checkmark") } else { Text(toolName(s)) }
                            }
                            .buttonStyle(ChipButton(on: on))
                            .disabled(locked).opacity(locked ? 0.45 : 1)
                            .help(locked ? "Turn on Browser first: payments happen in the browser." : "")
                            .accessibilityAddTraits(on ? .isSelected : [])
                        }
                    }
                }
            }
            field("Before acting") {
                Segmented(options: autonomies.map { ($0.id, $0.label) }, selected: $model.draft.autonomy, fill: true)
                Text(autonomies.first { $0.id == model.draft.autonomy }?.hint ?? "").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
            }
            HStack(alignment: .top, spacing: 16) {
                field("Model") {
                    if let st = model.settings {
                        let name = st.models.first { $0.id == st.model }?.label ?? st.model
                        Dropdown(options: [("", master ? "Default (\(name))" : "Same as Gork (\(name))")] + st.models.map { ($0.id, $0.label) }, selected: model.draft.model ?? "") { model.draft.model = $0.isEmpty ? nil : $0 }
                    } else if let err = model.modelsError {
                        Text(err).font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText).frame(height: 30, alignment: .leading)
                    } else {
                        Spinner(size: 12).frame(height: 30)
                    }
                }
                .frame(maxWidth: .infinity)
                field("Auto mode") {
                    HStack(spacing: 8) {
                        Toggle("Auto mode", isOn: $model.draft.auto_mode).toggleStyle(SwitchStyle()).accessibilityLabel("Auto mode")
                        Text("Run commands without asking").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
                    }
                    .frame(height: 30)
                    .help("Runs commands without asking you first. Reading key files (.ssh, .env…) still asks, and sudo is never used.")
                }
                .frame(maxWidth: .infinity)
            }
            if let st = model.settings, isAgentModel(model.draft.model ?? st.model) {
                field("Its own tools") {
                    HStack(spacing: 8) {
                        Toggle("Its own tools", isOn: $model.draft.native_tools).toggleStyle(SwitchStyle()).accessibilityLabel("Its own tools")
                        Text("Let the CLI also read files and run commands on the server").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted).lineLimit(1)
                    }
                    .frame(height: 30)
                    .help("Off: it uses only Gork's tools. On: Claude Code or Antigravity may also use its own (files, shell, web). Each use asks first unless Auto mode is on.")
                }
            }
            if let warning = model.switchWarning {
                Label(warning, systemImage: "exclamationmark.triangle.fill")
                    .font(.ui(size: TextSize.meta)).foregroundStyle(t.attentionText).fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: 600, alignment: .leading)
    }

    // MARK: Beside the form

    private var aside: some View {
        VStack(alignment: .leading, spacing: 24) {
            talk
            if master {
                Text("Gork answers anything no skill covers. These are its own instructions, model and limits; each skill keeps its own.")
                    .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
            } else {
                VStack(alignment: .leading, spacing: 24) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Ask for it by name").font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted)
                        Text("@\(model.original?.name ?? "")").font(.code(size: TextSize.meta, weight: .medium)).textSelection(.enabled)
                            .padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 34, alignment: .leading)
                            .background(t.selected, in: RoundedRectangle(cornerRadius: 6))
                    }
                    VStack(alignment: .leading, spacing: 0) {
                        Text("Last used").font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted).padding(.bottom, 6)
                        if let uses {
                            ForEach(uses) { c in
                                Button { root.open(bot: id, conversation: c.id) } label: {
                                    HStack(spacing: 8) {
                                        Text(c.title).font(.ui(size: TextSize.label)).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                                        Text(c.day).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                                    }
                                    .frame(height: 38).contentShape(Rectangle())
                                }
                                .buttonStyle(.plain).pointerCursor().help(c.title)
                                .overlay(alignment: .top) { Rectangle().fill(t.line).frame(height: 1) }
                            }
                            if uses.isEmpty { Text("Not used yet").font(.ui(size: TextSize.label)).foregroundStyle(t.muted) }
                        } else { Spinner(size: 12) }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// "Never pick red-eyes": Gork works it into the form, for you to look over and save, or undo.
    private var talk: some View {
        let empty = model.ask.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return VStack(alignment: .leading, spacing: 8) {
            Text("Change it by talking").font(.ui(size: TextSize.subhead, weight: .semibold))
            HStack(alignment: .bottom, spacing: 6) {
                TextField("", text: $model.ask, prompt: Text("Tell Gork what to change").foregroundStyle(t.muted), axis: .vertical)
                    .textFieldStyle(.plain).font(.ui(size: TextSize.label)).lineLimit(1...6).padding(.vertical, 6)
                    .onSubmit { if !empty, !model.revising { Task { await model.revise() } } }
                    .accessibilityLabel("Tell Gork what to change")
                Button { Task { await model.revise() } } label: {
                    Group { if model.revising { Spinner(size: 12) } else { Image(systemName: "arrow.up").font(.system(size: 13, weight: .bold)).foregroundStyle(t.onAccent) } }
                        .frame(width: 30, height: 30).background(model.revising ? t.soft : t.accent, in: RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain).pointerCursor().disabled(empty || model.revising).opacity(empty && !model.revising ? 0.5 : 1)
                .help("Change it (↩)").accessibilityLabel("Change it")
            }
            .padding(.leading, 10).padding(.trailing, 5).padding(.vertical, 5)
            .background(t.card, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
            if let said = model.said {
                VStack(alignment: .leading, spacing: 8) {
                    Text(said).font(.ui(size: TextSize.label)).textSelection(.enabled)
                    HStack {
                        Text("Not saved yet").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                        Spacer()
                        Button("Undo", action: model.undo).buttonStyle(SecondaryButton(height: 28))
                    }
                }
                .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                .background(t.selected, in: RoundedRectangle(cornerRadius: 10))
            }
        }
    }

    // MARK: Pieces

    private func editor(_ text: Binding<String>, height: CGFloat, label: String, prompt: String) -> some View {
        TextEditor(text: text)
            .font(.ui(size: TextSize.label)).lineSpacing(3)
            .scrollContentBackground(.hidden).scrollIndicators(.never)
            .contentMargins(.trailing, 36, for: .scrollContent) // clear of the wand
            .padding(.horizontal, 5).padding(.vertical, 7)
            .frame(height: height)
            .background(t.card, in: RoundedRectangle(cornerRadius: 6))
            .overlay(RoundedRectangle(cornerRadius: 6).strokeBorder(t.line))
            .overlay(alignment: .topLeading) {
                if text.wrappedValue.isEmpty {
                    Text(prompt).font(.ui(size: TextSize.label)).foregroundStyle(t.muted).padding(.horizontal, 10).padding(.vertical, 7).allowsHitTesting(false)
                }
            }
            .accessibilityLabel(label)
    }

    private var wand: some View {
        let noName = model.draft.name.trimmingCharacters(in: .whitespaces).isEmpty
        return Wand(busy: model.describing, off: noName, help: noName ? "Name the skill first" : "Write this from the name",
                    label: "Write what to do from the name") { Task { await model.describe() } }
    }

    private func field<C: View>(_ title: String, @ViewBuilder content: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title).font(.ui(size: TextSize.meta, weight: .medium))
            content()
        }
    }
}

/// The ten colours and the icons. Colours other skills wear have a dot, so a free one is easy to spot; they can still be picked.
private struct LookPicker: View {
    @Environment(\.theme) private var t
    @Binding var color: String?
    @Binding var icon: String?
    let worn: [String]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Colour").font(.ui(size: TextSize.meta, weight: .medium))
            grid(5, SkillLook.colors.map(\.name)) { c in
                cell(on: color == c, label: c + (worn.contains(c) ? ", used by another skill" : "")) { color = c } content: {
                    SkillTile(color: c, icon: icon, size: 30)
                        .overlay(alignment: .bottomTrailing) { if worn.contains(c) { Circle().fill(t.muted).frame(width: 6, height: 6).offset(x: 1, y: 1) } }
                }
            }
            if !worn.isEmpty { Text("A dot means another skill has it.").font(.ui(size: TextSize.meta)).foregroundStyle(t.muted) }
            Text("Icon").font(.ui(size: TextSize.meta, weight: .medium)).padding(.top, 6)
            grid(6, SkillLook.icons.map(\.name)) { i in
                cell(on: icon == i, label: i) { icon = i } content: { SkillTile(color: color, icon: i, size: 30) }
            }
        }
        .padding(14)
        .foregroundStyle(t.ink)
        .background(t.card)
    }

    private func grid<C: View>(_ n: Int, _ items: [String], @ViewBuilder _ c: @escaping (String) -> C) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.fixed(38), spacing: 4), count: n), alignment: .leading, spacing: 4) { ForEach(items, id: \.self) { c($0) } }
            .frame(width: 248, alignment: .leading)
    }

    private func cell<C: View>(on: Bool, label: String, _ action: @escaping () -> Void, @ViewBuilder content: () -> C) -> some View {
        Button(action: action) {
            content().frame(width: 38, height: 38)
                .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(on ? t.accent : .clear, lineWidth: 2))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor().help(label.capitalized)
        .accessibilityLabel(label).accessibilityAddTraits(on ? .isSelected : [])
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
