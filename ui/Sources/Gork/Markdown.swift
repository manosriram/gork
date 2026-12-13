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
            inline(s).font(.ui(size: 14)).lineSpacing(4)
        case .heading(let level, let s):
            inline(s).font(.ui(size: [20, 17, 15.5, 14.5][min(level, 4) - 1], weight: .bold)).padding(.top, 4)
        case .list(let items):
            VStack(alignment: .leading, spacing: 5) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(item.marker).font(.ui(size: 14, weight: item.marker == "•" ? .bold : .regular)).foregroundStyle(t.muted)
                            .frame(minWidth: 14, alignment: .trailing)
                        inline(item.text).font(.ui(size: 14)).lineSpacing(4)
                    }
                    .padding(.leading, CGFloat(item.depth) * 18)
                }
            }
        case .quote(let s):
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 1.5).fill(t.line).frame(width: 3)
                inline(s).font(.ui(size: 14)).foregroundStyle(t.muted).lineSpacing(4)
            }
            .fixedSize(horizontal: false, vertical: true)
        case .code(let s):
            ScrollView(.horizontal, showsIndicators: false) {
                Text(s).font(.system(size: 12.5, design: .monospaced)).lineSpacing(3).padding(12)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(t.soft, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
        case .table(let header, let rows):
            Grid(alignment: .leading, horizontalSpacing: 18, verticalSpacing: 7) {
                GridRow { ForEach(Array(header.enumerated()), id: \.offset) { _, c in inline(c).font(.ui(size: 13, weight: .semibold)) } }
                Rectangle().fill(t.line).frame(height: 1).gridCellUnsizedAxes(.horizontal)
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    GridRow { ForEach(Array(row.enumerated()), id: \.offset) { _, c in inline(c).font(.ui(size: 13)) } }
                }
            }
            .padding(12)
            .background(t.card, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(t.line))
        case .rule:
            Rectangle().fill(t.line).frame(height: 1).padding(.vertical, 2)
        }
    }

    private func inline(_ s: String) -> Text {
        // Files bots copied from the phone are linked as /api/files/…: open them on the Gork server.
        let s = s.replacingOccurrences(of: "](/api/", with: "](\(API.base.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")))/api/")
        let a = (try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)
        return Text(a)
    }
}

enum MarkdownBlock: Equatable {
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
