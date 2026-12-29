import SwiftUI

/// Every skill with its switch, beside the page of the one you picked.
struct SkillList: View {
    @EnvironmentObject private var root: RootModel
    @Environment(\.theme) private var t

    var body: some View {
        ListColumn(title: "Skills") {
            AddButton(label: "New skill") { root.edit(nil) }
        } content: {
            if let error = root.skillError {
                Text(error).font(.ui(size: TextSize.meta)).foregroundStyle(t.dangerText).textSelection(.enabled).padding(.horizontal, 18).padding(.bottom, 8)
            }
            ScrollView {
                VStack(spacing: 2) {
                    ForEach(root.skills) { row($0) }
                    if let gork = root.master { row(gork) }
                    Text("Gork answers everything no skill covers, and never uses one you've turned off.")
                        .font(.ui(size: TextSize.meta)).foregroundStyle(t.muted)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(10)
                }
                .padding(.horizontal, 8).padding(.bottom, 16)
            }
            .thinScrollbar()
        }
    }

    private func row(_ b: Bot) -> some View {
        let on = root.skillShown == b.id
        return Hovering { hover in
            HStack(spacing: 10) {
                SkillIcon(bot: b, size: 34)
                VStack(alignment: .leading, spacing: 1) {
                    Text(b.name).font(.ui(size: 15, weight: .semibold)).lineLimit(1)
                    Text(b.role).font(.ui(size: 14)).foregroundStyle(t.muted).lineLimit(1)
                }
                Spacer(minLength: 4)
                if !b.isMaster {
                    Toggle("", isOn: Binding(get: { b.isOn }, set: { on in Task { await root.turn(b, on: on) } }))
                        .toggleStyle(SwitchStyle()).accessibilityLabel("\(b.name) on")
                }
            }
            .padding(.horizontal, 10).frame(minHeight: 54)
            .background(on ? t.picked : hover ? t.picked.opacity(0.5) : .clear, in: RoundedRectangle(cornerRadius: 8))
            .contentShape(Rectangle())
        }
        .onTapGesture { root.edit(b) }
        .pointerCursor()
        .help(b.role)
        .contextMenu { if !b.isMaster { Button("Delete…", role: .destructive) { root.confirmDelete = b } } }
        .accessibilityElement(children: .contain)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction { root.edit(b) }
    }
}
