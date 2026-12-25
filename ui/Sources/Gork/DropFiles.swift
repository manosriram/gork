import AppKit
import SwiftUI

extension View {
    /// Files or pictures dropped anywhere on the view go to `attach`, with a dashed outline and `label` while they're over it.
    func dropFiles(_ label: String, attach: @escaping ([URL]) -> Void) -> some View { modifier(DropFiles(label: label, attach: attach)) }
}

private struct DropFiles: ViewModifier {
    @Environment(\.theme) private var t
    let label: String
    let attach: ([URL]) -> Void
    @State private var over = false

    func body(content: Content) -> some View {
        content
            .overlay {
                if over {
                    RoundedRectangle(cornerRadius: Radius.card)
                        .strokeBorder(t.accent, style: StrokeStyle(lineWidth: 2, dash: [6, 4]))
                        .background(t.accent.opacity(0.06), in: RoundedRectangle(cornerRadius: Radius.card))
                        .overlay(Text(label).font(.headline).foregroundStyle(t.link).padding(.horizontal, 14).padding(.vertical, 8).background(t.card, in: Capsule()))
                        .padding(8)
                        .allowsHitTesting(false)
                }
            }
            .overlay { DropCatcher(over: $over, attach: attach).accessibilityHidden(true) }
    }
}

/// Lies over everything and takes only file drags; clicks, scrolling and dragged text go to what's below.
/// Not SwiftUI's onDrop: a text field being typed in is asked before that, and would type the file's path.
struct DropCatcher: NSViewRepresentable {
    @Binding var over: Bool
    let attach: ([URL]) -> Void

    func makeNSView(context: Context) -> Catcher { Catcher() }
    func updateNSView(_ v: Catcher, context: Context) {
        v.over = { over = $0 }
        v.attach = attach
    }

    final class Catcher: NSView {
        var over: (Bool) -> Void = { _ in }
        var attach: ([URL]) -> Void = { _ in }

        override init(frame: NSRect) {
            super.init(frame: frame)
            registerForDraggedTypes([.fileURL, .png, .tiff] + NSFilePromiseReceiver.readableDraggedTypes.map { NSPasteboard.PasteboardType($0) })
        }
        required init?(coder: NSCoder) { fatalError() }

        override func hitTest(_ point: NSPoint) -> NSView? { nil }
        override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { over(true); return .copy }
        override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { .copy }
        override func draggingExited(_ sender: NSDraggingInfo?) { over(false) }
        override func draggingEnded(_ sender: NSDraggingInfo) { over(false) }
        override func performDragOperation(_ sender: NSDraggingInfo) -> Bool { take(sender.draggingPasteboard) }

        /// Files as they are. Pictures from a browser or Photos come as a promised file or as data: those are saved to a temporary file first.
        func take(_ pb: NSPasteboard) -> Bool {
            if let files = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL], !files.isEmpty {
                attach(files)
                return true
            }
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("gork-drop-\(UUID().uuidString)")
            guard (try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)) != nil else { return false }
            if let promised = pb.readObjects(forClasses: [NSFilePromiseReceiver.self]) as? [NSFilePromiseReceiver], !promised.isEmpty {
                let attach = attach // where it was dropped, even if you move on before the file is here
                for p in promised {
                    p.receivePromisedFiles(atDestination: dir, options: [:], operationQueue: .main) { url, error in
                        if error == nil { MainActor.assumeIsolated { attach([url]) } }
                    }
                }
                return true
            }
            guard let data = pb.data(forType: .png) ?? pb.data(forType: .tiff).flatMap({ NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) }) else { return false }
            let file = dir.appendingPathComponent("Picture.png")
            guard (try? data.write(to: file)) != nil else { return false }
            attach([file])
            return true
        }
    }
}
