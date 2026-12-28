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

final class ServerAddressTests: XCTestCase {
    /// Addresses as people type them become a base URL the app can call; anything else is refused, not saved.
    func testTypedAddresses() {
        XCTAssertEqual(API.serverAddress("100.101.102.103"), "http://100.101.102.103:7777")
        XCTAssertEqual(API.serverAddress(" my-server:7790 "), "http://my-server:7790")
        XCTAssertEqual(API.serverAddress("http://100.64.0.5:7777/"), "http://100.64.0.5:7777")
        XCTAssertEqual(API.serverAddress("HTTPS://gork.example.com/api"), "https://gork.example.com")
        XCTAssertEqual(API.serverAddress("http://127.0.0.1:7777"), LocalServer.url)
        XCTAssertNil(API.serverAddress(""))
        XCTAssertNil(API.serverAddress("ftp://host"))
        XCTAssertNil(API.serverAddress("http://"))
    }
}
