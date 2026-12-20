import SwiftUI

/// Renders chat Markdown: headings, lists, quotes, code blocks, tables and rules, with inline
/// bold / italic / `code` / links from Foundation's parser. Unclosed code fences (while streaming) still render.
struct MarkdownText: View {
    @Environment(\.theme) private var t
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(MarkdownBlock.parse(text).enumerated()), id: \.offset) { _, block in
                view(block)
            }
        }
        .textSelection(.enabled)
    }

    @ViewBuilder private func view(_ b: MarkdownBlock) -> some View {
        switch b {
        case .paragraph(let s):
            inline(s).font(.ui(size: TextSize.body)).lineSpacing(4)
        case .heading(let level, let s):
            inline(s).font(.ui(size: [20, 17, 15.5, 14.5][min(level, 4) - 1], weight: .bold)).padding(.top, 4)
        case .list(let items):
            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(item.marker).font(.ui(size: TextSize.body, weight: item.marker == "•" ? .bold : .regular)).foregroundStyle(t.muted)
                            .frame(minWidth: 14, alignment: .trailing)
                        inline(item.text).font(.ui(size: TextSize.body)).lineSpacing(4)
                    }
                    .padding(.leading, CGFloat(item.depth) * 18)
                }
            }
        case .quote(let s):
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 1.5).fill(t.line).frame(width: 3)
                inline(s).font(.ui(size: TextSize.body)).foregroundStyle(t.muted).lineSpacing(4)
            }
            .fixedSize(horizontal: false, vertical: true)
        case .code(let s):
            ScrollView(.horizontal, showsIndicators: false) {
                Text(s).font(.code(size: 12.5)).lineSpacing(3).padding(12)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(t.soft, in: RoundedRectangle(cornerRadius: Radius.md))
            .overlay(RoundedRectangle(cornerRadius: Radius.md).strokeBorder(t.line))
        case .table(let header, let rows):
            Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 7) {
                GridRow { ForEach(Array(header.enumerated()), id: \.offset) { _, c in inline(c).font(.ui(size: TextSize.label, weight: .semibold)) } }
                Rectangle().fill(t.line).frame(height: 1).gridCellUnsizedAxes(.horizontal)
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    GridRow { ForEach(Array(row.enumerated()), id: \.offset) { _, c in inline(c).font(.ui(size: TextSize.label)) } }
                }
            }
            .padding(12)
            .background(t.card, in: RoundedRectangle(cornerRadius: Radius.md))
            .overlay(RoundedRectangle(cornerRadius: Radius.md).strokeBorder(t.line))
        case .rule:
            Rectangle().fill(t.line).frame(height: 1).padding(.vertical, 2)
        }
    }

    private func inline(_ s: String) -> Text {
        // Files bots copied from the phone are linked as /api/files/…: open them on the Gork server.
        let s = s.replacingOccurrences(of: "](/api/", with: "](\(API.base.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")))/api/")
        return Text(Self.attributed(s))
    }

    /// Parsed inline Markdown, by text. While a reply streams only its last block changes, so every other block
    /// comes from here instead of being parsed again on each new word (~5 ms a word on a long reply).
    private static let cache: NSCache<NSString, Box> = { let c = NSCache<NSString, Box>(); c.countLimit = 2000; return c }()
    private final class Box { let value: AttributedString; init(_ v: AttributedString) { value = v } }
    private static func attributed(_ s: String) -> AttributedString {
        if let hit = cache.object(forKey: s as NSString) { return hit.value }
        let a = (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
        cache.setObject(Box(a), forKey: s as NSString)
        return a
    }
}

enum MarkdownBlock: Equatable {
    /// A reply as plain running text, for short previews and notifications: no #, list markers, ** or link syntax.
    static func plain(_ text: String) -> String {
        text.split(separator: "\n").map { line -> String in
            let l = line.trimmingCharacters(in: .whitespaces)
                .replacingOccurrences(of: #"^(#{1,6}|[-*•–]|\d+[.)]|>)\s+"#, with: "", options: .regularExpression)
            if l.hasPrefix("```") || l.allSatisfy({ "-*_|: ".contains($0) }) { return "" } // fences, rules, table borders
            let a = (try? AttributedString(markdown: l, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(l)
            return String(a.characters)
        }.filter { !$0.isEmpty }.joined(separator: " ")
    }

    struct Item: Equatable { let depth: Int; let marker: String; let text: String }
    case paragraph(String)
    case heading(Int, String)
    case list([Item])
    case quote(String)
    case code(String)
    case table([String], [[String]])
    case rule

    static func parse(_ text: String) -> [MarkdownBlock] {
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var out: [MarkdownBlock] = []
        var para: [String] = []
        var i = 0
        func flush() {
            if !para.isEmpty { out.append(.paragraph(para.joined(separator: "\n"))); para = [] }
        }
        func listItem(_ line: String) -> Item? {
            let indent = line.prefix { $0 == " " }.count
            let s = line.dropFirst(indent)
            for b in ["- ", "* ", "+ "] where s.hasPrefix(b) {
                return Item(depth: indent / 2, marker: "•", text: String(s.dropFirst(2)))
            }
            if let dot = s.firstIndex(of: "."), s[..<dot].allSatisfy(\.isNumber), !s[..<dot].isEmpty, s[dot...].hasPrefix(". ") {
                return Item(depth: indent / 2, marker: String(s[...dot]), text: String(s[s.index(dot, offsetBy: 2)...]))
            }
            return nil
        }
        func cells(_ line: String) -> [String] {
            var s = line.trimmingCharacters(in: .whitespaces)
            if s.hasPrefix("|") { s.removeFirst() }
            if s.hasSuffix("|") { s.removeLast() }
            return s.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
        }
        let isSeparator = { (l: String) in
            let s = l.trimmingCharacters(in: .whitespaces)
            return s.contains("-") && s.allSatisfy { "|-: ".contains($0) }
        }

        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") {
                flush()
                var code: [String] = []
                i += 1
                while i < lines.count, !lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("```") { code.append(lines[i]); i += 1 }
                out.append(.code(code.joined(separator: "\n")))
                i += 1
                continue
            }
            if trimmed.isEmpty { flush(); i += 1; continue }
            if trimmed.hasPrefix("#") {
                let level = trimmed.prefix { $0 == "#" }.count
                if level <= 6, trimmed.dropFirst(level).hasPrefix(" ") {
                    flush()
                    out.append(.heading(level, String(trimmed.dropFirst(level + 1))))
                    i += 1
                    continue
                }
            }
            if ["---", "***", "___"].contains(trimmed) { flush(); out.append(.rule); i += 1; continue }
            if trimmed.hasPrefix("|"), i + 1 < lines.count, isSeparator(lines[i + 1]) {
                flush()
                let header = cells(line)
                var rows: [[String]] = []
                i += 2
                while i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("|") { rows.append(cells(lines[i])); i += 1 }
                out.append(.table(header, rows.map { r in (0..<header.count).map { $0 < r.count ? r[$0] : "" } }))
                continue
            }
            if trimmed.hasPrefix(">") {
                flush()
                var q: [String] = []
                while i < lines.count, lines[i].trimmingCharacters(in: .whitespaces).hasPrefix(">") {
                    q.append(String(lines[i].trimmingCharacters(in: .whitespaces).dropFirst()).trimmingCharacters(in: .whitespaces))
                    i += 1
                }
                out.append(.quote(q.joined(separator: "\n")))
                continue
            }
            if listItem(line) != nil {
                flush()
                var items: [Item] = []
                while i < lines.count, let item = listItem(lines[i]) { items.append(item); i += 1 }
                out.append(.list(items))
                continue
            }
            para.append(line)
            i += 1
        }
        flush()
        return out
    }
}

/// Read-only AppKit text that sizes itself to its content, for text you can select across paragraphs.
/// TextKit 1, because code blocks, quotes and rules are drawn with NSTextBlock.
struct RichText: NSViewRepresentable {
    let text: NSAttributedString

    func makeNSView(context: Context) -> NSTextView {
        let v = NSTextView(usingTextLayoutManager: false)
        v.isEditable = false
        v.isSelectable = true
        v.drawsBackground = false
        v.isRichText = true
        v.textContainerInset = .zero
        v.textContainer?.lineFragmentPadding = 0
        v.textContainer?.widthTracksTextView = true
        v.linkTextAttributes = [.underlineStyle: NSUnderlineStyle.single.rawValue, .cursor: NSCursor.pointingHand]
        v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return v
    }

    func updateNSView(_ v: NSTextView, context: Context) {
        guard let storage = v.textStorage, !storage.isEqual(to: text) else { return }
        storage.setAttributedString(text)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView v: NSTextView, context: Context) -> CGSize? {
        guard let container = v.textContainer, let layout = v.layoutManager else { return nil }
        let fixed = proposal.width.map { $0.isFinite } ?? false
        let width = fixed ? proposal.width! : 100_000
        container.containerSize = NSSize(width: width, height: .greatestFiniteMagnitude)
        layout.ensureLayout(for: container)
        let used = layout.usedRect(for: container)
        // Put the container back to the view's own width, which it tracks; measuring must not leave it wrapped wrong.
        if v.frame.width > 0 { container.containerSize = NSSize(width: v.frame.width, height: .greatestFiniteMagnitude) }
        return CGSize(width: fixed ? width : ceil(used.width), height: ceil(used.height))
    }
}
