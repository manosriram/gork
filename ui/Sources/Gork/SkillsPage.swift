import SwiftUI

/// Every skill in one table, so what each is for, what it can use and how much it asks can be compared at a glance.
struct SkillsPage: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t
    @State private var width: CGFloat = 880

    var body: some View {
        let wide = width >= 760 // "Before acting" goes first when the window is narrow; it's on the skill's page too
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack(spacing: 12) {
                    Text("Skills").font(.ui(size: TextSize.title, weight: .semibold))
                    Spacer()
                    Button { root.edit(nil) } label: { Label("New skill", systemImage: "plus") }
                        .buttonStyle(PrimaryButton(height: 28))
                }
                .frame(height: 28)
                if let error = root.skillError {
                    Text(error).font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText).textSelection(.enabled)
                }
                if root.skills.isEmpty {
                    Text("No skills yet. Make one for anything you want done your way: say what it's for, and Gork drafts it.")
                        .font(.ui(size: TextSize.body)).foregroundStyle(t.muted)
                } else {
                    VStack(spacing: 0) {
                        columns(wide, icon: Color.clear.frame(height: 1), name: Text("Skill"), use: Text("Gork uses it for"), tools: Text("Tools"), before: Text("Before acting"), on: Text("On"))
                            .font(.ui(size: TextSize.meta, weight: .medium)).foregroundStyle(t.muted)
                            .frame(height: 40)
                            .accessibilityHidden(true)
                        ForEach(root.skills) { row($0, wide) }
                    }
                    .background(t.card, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
                }
                Text("Gork answers everything else itself. It never uses a skill you've turned off.")
                    .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
            }
            .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
            .padding(.horizontal, 32).padding(.vertical, 40)
            .frame(maxWidth: 880 + 64)
            .frame(maxWidth: .infinity)
        }
        .thinScrollbar()
    }

    private func columns<I: View, N: View, U: View, S: View, B: View, O: View>(_ wide: Bool, icon: I, name: N, use: U, tools: S, before: B, on: O) -> some View {
        HStack(spacing: 14) {
            icon.frame(width: 28)
            name.frame(width: 112, alignment: .leading)
            use.frame(maxWidth: .infinity, alignment: .leading)
            tools.frame(width: 176, alignment: .leading)
            if wide { before.frame(width: 96, alignment: .leading) }
            on.frame(width: 32, alignment: .leading)
        }
        .padding(.horizontal, 16)
    }

    private func row(_ b: Bot, _ wide: Bool) -> some View {
        Hovering { hover in
            columns(wide, icon: SkillIcon(bot: b, size: 28),
                    name: Text(b.name).font(.ui(size: TextSize.label, weight: .semibold)).lineLimit(1),
                    use: Text(b.role).font(.ui(size: TextSize.label)).lineLimit(2),
                    tools: HStack(spacing: 4) {
                        // Two fit the column; the rest show as a count.
                        ForEach(b.skills.prefix(2), id: \.self) { Tag(text: toolName($0)) }
                        if b.skills.count > 2 { Tag(text: "+\(b.skills.count - 2)").help(b.skills.dropFirst(2).map(toolName).joined(separator: ", ")) }
                    },
                    before: Text(beforeActing(b.autonomy)).font(.ui(size: TextSize.meta)).foregroundStyle(t.muted),
                    on: Toggle("", isOn: Binding(get: { b.isOn }, set: { on in Task { await root.turn(b, on: on) } }))
                        .toggleStyle(SwitchStyle()).accessibilityLabel("\(b.name) on"))
                .padding(.vertical, 8).frame(minHeight: 56)
                .background(hover ? t.soft : .clear)
                .opacity(b.isOn ? 1 : 0.6)
                .overlay(alignment: .top) { Rectangle().fill(t.line).frame(height: 1) }
                .contentShape(Rectangle())
        }
        .onTapGesture { root.edit(b) }
        .pointerCursor()
        .contextMenu {
            Button("Edit") { root.edit(b) }
            Button("Delete…", role: .destructive) { root.confirmDelete = b }
        }
        .accessibilityElement(children: .contain)
        .accessibilityAction(named: "Edit \(b.name)") { root.edit(b) }
    }
}
