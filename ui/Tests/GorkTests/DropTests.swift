import AppKit
import SwiftUI
import XCTest
@testable import Gork

@MainActor
final class DropTests: XCTestCase {
    private struct Box: View {
        @State private var text = "hi"
        @FocusState private var focused: Bool
        var body: some View {
            TextField("", text: $text, axis: .vertical).focused($focused).onAppear { focused = true }
                .frame(width: 300, height: 200)
                .dropFiles("Drop") { _ in }
        }
    }

    /// Asks AppKit which view gets a drag at a point, the way it does for a real one.
    private func target(_ window: NSWindow, _ at: NSPoint, _ types: [NSPasteboard.PasteboardType]) throws -> NSView? {
        let root = try XCTUnwrap(window.contentView?.superview)
        let lookup = NSSelectorFromString("_hitTest:dragTypes:")
        try XCTSkipUnless(root.responds(to: lookup), "AppKit's drop lookup has changed")
        typealias Lookup = @convention(c) (AnyObject, Selector, UnsafeMutablePointer<NSPoint>, AnyObject) -> Unmanaged<NSView>?
        var p = at
        return unsafeBitCast(root.method(for: lookup), to: Lookup.self)(root, lookup, &p, Set(types.map(\.rawValue)) as NSSet)?.takeUnretainedValue()
    }

    func testFilesOverAFocusedTextBoxAttachAndEverythingElseReachesTheBox() async throws {
        _ = NSApplication.shared
        let w = NSWindow(contentRect: .init(x: 0, y: 0, width: 300, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
        w.isReleasedWhenClosed = false
        w.contentView = NSHostingView(rootView: Box())
        w.makeKeyAndOrderFront(nil)
        defer { w.orderOut(nil) }
        for _ in 0..<40 where !(w.firstResponder is NSTextView) { try await Task.sleep(for: .milliseconds(50)) }
        guard let editor = w.firstResponder as? NSTextView else { throw XCTSkip("No text box gets focus here (no desktop session)") }
        let p = editor.convert(NSPoint(x: editor.bounds.midX, y: editor.bounds.midY), to: nil)
        XCTAssertTrue(try target(w, p, [.fileURL, .init("NSFilenamesPboardType")]) is DropCatcher.Catcher)
        XCTAssertTrue(try target(w, NSPoint(x: 5, y: 5), [.fileURL]) is DropCatcher.Catcher)
        XCTAssertTrue(try target(w, p, [.string, .init("NSStringPboardType")]) === editor) // dragged text
        XCTAssertTrue(w.contentView?.superview?.hitTest(p) === editor) // clicks
    }

    func testTakesFilesTogetherAndSavesPictures() throws {
        let pb = NSPasteboard(name: .init("gork-drop-test"))
        defer { pb.releaseGlobally() }
        let v = DropCatcher.Catcher()
        var got: [[URL]] = []
        v.attach = { got.append($0) }

        let files = ["a.pdf", "b.txt"].map { FileManager.default.temporaryDirectory.appendingPathComponent($0) }
        pb.clearContents()
        pb.writeObjects(files as [NSURL])
        XCTAssertTrue(v.take(pb))
        XCTAssertEqual(got.map { $0.map(\.lastPathComponent) }, [["a.pdf", "b.txt"]])

        let picture = NSImage(size: .init(width: 2, height: 2), flipped: false) { NSColor.red.setFill(); $0.fill(); return true }
        pb.clearContents()
        pb.setData(picture.tiffRepresentation, forType: .tiff)
        XCTAssertTrue(v.take(pb))
        XCTAssertEqual(got.last?.first?.pathExtension, "png")
        XCTAssertNotNil(NSImage(contentsOf: try XCTUnwrap(got.last?.first)))

        pb.clearContents()
        pb.writeObjects([URL(string: "https://example.com")! as NSURL]) // a link isn't a file
        XCTAssertFalse(v.take(pb))
    }

    /// No files, so nothing is uploaded: only where they'd go.
    func testADropGoesToTheChatOnScreenOrANewOneWithGork() {
        func bot(_ id: String, _ master: Int) -> Bot {
            Bot(id: id, name: id, persona: "", tone: "#FFD166", shape: "circle", mood: "happy", character: "none", skills: [], autonomy: "auto", auto_mode: false, model: nil, is_master: master)
        }
        let root = RootModel()
        let gork = bot("gork", 1), trip = bot("trip", 0)
        root.bots = [gork, trip]

        root.route = .chat("trip")
        root.chat(for: trip).current = 7
        root.attach([])
        XCTAssertEqual(root.route, .chat("trip"))
        XCTAssertEqual(root.chat(for: trip).current, 7)

        root.route = .tasks
        root.chat(for: gork).current = 9
        root.attach([])
        XCTAssertEqual(root.route, .chat("gork"))
        XCTAssertNil(root.chat(for: gork).current) // not added to an old chat

        root.route = .home
        root.asking = "@trip check this"
        root.attach([])
        XCTAssertEqual(root.route, .chat("gork"))
        XCTAssertNil(root.chat(for: gork).current)
        XCTAssertEqual(root.chat(for: gork).input, "@trip check this")
    }
}
