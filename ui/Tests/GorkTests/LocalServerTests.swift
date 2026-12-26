import XCTest
@testable import Gork

final class LocalServerTests: XCTestCase {
    /// `start` restarts gorkd when the saved job differs: the same app must read back equal, an updated or moved one must not.
    @MainActor func testJobChangesWithTheApp() throws {
        let dir = URL(fileURLWithPath: "/Applications/Gork.app/Contents/Resources/gorkd")
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID()).plist")
        defer { try? FileManager.default.removeItem(at: file) }
        try LocalServer.job(dir, build: "1").write(to: file)
        let saved = NSDictionary(contentsOf: file)
        XCTAssertEqual(saved, LocalServer.job(dir, build: "1"))
        XCTAssertNotEqual(saved, LocalServer.job(dir, build: "2"))
        XCTAssertNotEqual(saved, LocalServer.job(URL(fileURLWithPath: "/tmp/gorkd"), build: "1"))
    }
}
