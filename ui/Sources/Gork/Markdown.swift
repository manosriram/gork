import SwiftUI

/// Renders chat Markdown: headings, lists, quotes, code blocks, tables and rules, with inline
/// bold / italic / `code` / links from Foundation's parser. Unclosed code fences (while streaming) still render.
/// Everything but tables goes into one AppKit text view, so a drag can select across paragraphs, lists and code.
/// SwiftUI can only select inside a single Text, and it ignores paragraph indents, so lists could not hang.
struct MarkdownText: View {
    @Environment(\.theme) private var t
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(Self.runs(MarkdownBlock.cachedParse(text)).enumerated()), id: \.offset) { _, run in
                if case .table(let header, let rows) = run[0] {
                    table(header, rows).textSelection(.enabled)
                } else {
                    RichText(text: prose(run))
                }
            }
        }
    }

    /// Blocks grouped into runs that share one text view: each table stands alone, everything between them is one run.
    static func runs(_ blocks: [MarkdownBlock]) -> [[MarkdownBlock]] {
        var out: [[MarkdownBlock]] = []
        for b in blocks {
            if !b.isTable, let last = out.last?.last, !last.isTable { out[out.count - 1].append(b) } else { out.append([b]) }
        }
        return out
    }

    private func table(_ header: [String], _ rows: [[String]]) -> some View {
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
    }

    /// One run of blocks as a single attributed string: a paragraph per line of text, styled to match the old SwiftUI views.
    private func prose(_ blocks: [MarkdownBlock]) -> NSAttributedString {
        let ink = NSColor(t.ink), muted = NSColor(t.muted)
        var paras: [(NSMutableAttributedString, NSMutableParagraphStyle)] = []
        func add(_ s: NSMutableAttributedString, after: CGFloat = 10, _ style: (NSMutableParagraphStyle) -> Void = { _ in }) {
            let p = NSMutableParagraphStyle()
            p.lineSpacing = 3
            p.paragraphSpacing = after
            style(p)
            paras.append((s, p))
        }
        func box() -> NSTextBlock {
            let b = NSTextBlock()
            b.setValue(100, type: .percentageValueType, for: .width)
            return b
        }
        for b in blocks {
            switch b {
            case .paragraph(let s):
                add(inline(s, size: TextSize.label, color: ink))
            case .heading(let level, let s):
                add(inline(s, size: [20, 17, 15.5, 14.5][min(level, 4) - 1], weight: .bold, color: ink)) { $0.paragraphSpacingBefore = 4 }
            case .list(let items):
                for (i, item) in items.enumerated() {
                    let indent = CGFloat(item.depth) * 18, hang = indent + 22
                    let line = NSMutableAttributedString(string: item.marker + "\t", attributes: [
                        .font: NSFont.ui(size: TextSize.label, weight: item.marker == "•" ? .bold : .regular), .foregroundColor: muted,
                    ])
                    line.append(inline(item.text, size: TextSize.label, color: ink))
                    add(line, after: i == items.count - 1 ? 10 : 5) {
                        $0.firstLineHeadIndent = indent
                        $0.headIndent = hang
                        $0.tabStops = [NSTextTab(textAlignment: .left, location: hang)]
                    }
                }
            case .quote(let s):
                let q = box()
                q.setWidth(3, type: .absoluteValueType, for: .border, edge: .minX)
                q.setBorderColor(NSColor(t.line), for: .minX)
                q.setWidth(10, type: .absoluteValueType, for: .padding, edge: .minX)
                add(inline(s, size: TextSize.label, color: muted)) { $0.textBlocks = [q] }
            case .code(let s):
                let c = box()
                c.backgroundColor = NSColor(t.soft)
                c.setBorderColor(NSColor(t.line))
                c.setWidth(1, type: .absoluteValueType, for: .border)
                c.setWidth(12, type: .absoluteValueType, for: .padding)
                let code = NSMutableAttributedString(string: s.replacingOccurrences(of: "\n", with: "\u{2028}"), attributes: [
                    .font: NSFont.code(size: TextSize.meta), .foregroundColor: ink,
                ])
                add(code) { $0.lineSpacing = 3; $0.textBlocks = [c] }
            case .rule:
                let r = box()
                r.setWidth(1, type: .absoluteValueType, for: .border, edge: .minY)
                r.setBorderColor(NSColor(t.line), for: .minY)
                add(NSMutableAttributedString(string: " ", attributes: [.font: NSFont.ui(size: 4)])) {
                    $0.paragraphSpacingBefore = 6
                    $0.textBlocks = [r]
                }
            case .table:
                break // tables are rendered on their own, see `runs`
            }
        }
        let out = NSMutableAttributedString()
        for (i, (s, p)) in paras.enumerated() {
            if i == paras.count - 1 { p.paragraphSpacing = 0 }
            if i < paras.count - 1 { s.append(NSAttributedString(string: "\n")) } // ends this paragraph, so takes its style
            s.addAttribute(.paragraphStyle, value: p, range: NSRange(location: 0, length: s.length))
            out.append(s)
        }
        return out
    }

    /// Inline Markdown as AppKit text. Soft line breaks stay inside the paragraph, so spacing only falls between paragraphs.
    private func inline(_ s: String, size: CGFloat, weight: NSFont.Weight = .regular, color: NSColor) -> NSMutableAttributedString {
        let a = Self.attributed(Self.serverLinks(s).replacingOccurrences(of: "\n", with: "\u{2028}"))
        let out = NSMutableAttributedString()
        for run in a.runs {
            let intent = run.inlinePresentationIntent ?? []
            var attrs: [NSAttributedString.Key: Any] = [.foregroundColor: color]
            if intent.contains(.code) {
                attrs[.font] = NSFont.code(size: size - 1)
                attrs[.backgroundColor] = NSColor(t.soft)
            } else {
                attrs[.font] = NSFont.ui(size: size, weight: intent.contains(.stronglyEmphasized) ? .bold : weight)
            }
            if intent.contains(.emphasized) { attrs[.obliqueness] = 0.18 } // DM Sans ships no italic
            if intent.contains(.strikethrough) { attrs[.strikethroughStyle] = NSUnderlineStyle.single.rawValue }
            if let link = run.link { attrs[.link] = link }
            out.append(NSAttributedString(string: String(a[run.range].characters), attributes: attrs))
        }
        return out
    }

    /// Files bots copied from the phone are linked as /api/files/…: open them on the Gork server.
    private static func serverLinks(_ s: String) -> String {
        s.replacingOccurrences(of: "](/api/", with: "](\(API.base.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")))/api/")
    }

    private func inline(_ s: String) -> Text {
        Text(Self.attributed(Self.serverLinks(s)))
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

    var isTable: Bool { if case .table = self { true } else { false } }

    /// A reply still being written, without the markup it's in the middle of: shown raw, it would change shape (and
    /// height) when its end arrives. An open ** or ` is closed, half a link or table row waits until it's whole.
    static func settled(_ text: String) -> String {
        var lines = text.components(separatedBy: "\n")
        guard lines.filter({ $0.trimmingCharacters(in: .whitespaces).hasPrefix("```") }).count % 2 == 0 else { return text } // inside a code block
        let isRow = { (l: String) in l.trimmingCharacters(in: .whitespaces).hasPrefix("|") }
        var tail = lines.removeLast()
        let table = lines.reversed().prefix(while: isRow).count
        if isRow(tail) || (tail.isEmpty && table > 0) {
            if table < 2 { lines.removeLast(table) } // not a table until the line under its header is in
            return lines.joined(separator: "\n")
        }
        if tail.trimmingCharacters(in: .whitespaces).allSatisfy({ "#-*+_>`".contains($0) }) { tail = "" }
        tail = tail.replacingOccurrences(of: #"!?\[[^\]]*(\](\([^)]*)?)?$"#, with: "", options: .regularExpression)
        if tail.filter({ $0 == "`" }).count % 2 == 1 { if tail.hasSuffix("`") { tail.removeLast() } else { tail += "`" } }
        let bold = tail.replacingOccurrences(of: "`[^`]*`", with: "", options: .regularExpression).components(separatedBy: "**").count % 2 == 0
        if bold {
            if tail.hasSuffix("**") { tail.removeLast(2) } else {
                while tail.last == " " || tail.last == "*" { tail.removeLast() }
                tail += "**"
            }
        } else if tail.hasSuffix("*"), !tail.hasSuffix("**") { tail.removeLast() }
        return (lines + [tail]).joined(separator: "\n")
    }

    private final class BlockBox { let value: [MarkdownBlock]; init(_ v: [MarkdownBlock]) { value = v } }
    private static let blockCache: NSCache<NSString, BlockBox> = { let c = NSCache<NSString, BlockBox>(); c.countLimit = 512; return c }()

    /// Memoized block parser: full messages hit `blockCache` in O(1), and streaming replies reuse cached prefix blocks before the last blank line.
    static func cachedParse(_ text: String) -> [MarkdownBlock] {
        if let hit = blockCache.object(forKey: text as NSString) { return hit.value }
        let norm = text.replacingOccurrences(of: "\r\n", with: "\n")
        if norm.count > 512, let split = norm.range(of: "\n\n", options: .backwards) {
            let prefix = String(norm[..<split.lowerBound])
            let fences = prefix.split(separator: "\n", omittingEmptySubsequences: false).filter { $0.trimmingCharacters(in: .whitespaces).hasPrefix("```") }.count
            if fences % 2 == 0 {
                let head = blockCache.object(forKey: prefix as NSString)?.value ?? {
                    let p = parse(prefix)
                    blockCache.setObject(BlockBox(p), forKey: prefix as NSString)
                    return p
                }()
                let tail = parse(String(norm[split.upperBound...]))
                return head + tail
            }
        }
        let parsed = parse(norm)
        blockCache.setObject(BlockBox(parsed), forKey: text as NSString)
        return parsed
    }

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
        v.isVerticallyResizable = false // SwiftUI sizes it: resizing itself as text streams in, it drifts off its place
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
