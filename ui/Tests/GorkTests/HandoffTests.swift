import XCTest
@testable import Gork

@MainActor
final class HandoffTests: XCTestCase {
    /// The "Thinking" line in the helper's own chat needs a start time.
    func testAHelpersChatShowsItsWorkFromTheFirstMoment() throws {
        let root = RootModel()
        func event(_ json: String) throws -> StreamEvent { try JSONDecoder().decode(StreamEvent.self, from: Data(json.utf8)) }
        func handoff(_ status: String) throws -> StreamEvent {
            try event(#"{"delegate":{"id":"d1","bot":"research","task":"Find papers","conversation_id":7,"result":"","status":"\#(status)"}}"#)
        }
        let start = try handoff("working")
        XCTAssertFalse(root.follow(start, [try XCTUnwrap(start.delegate)]))
        let began = try XCTUnwrap(root.helperLive[7]?.startedAt)
        XCTAssertTrue(root.running(7))

        XCTAssertTrue(root.follow(try event(#"{"step":{"id":"d1/s1","label":"research: Searching the web","status":"running"}}"#), [try XCTUnwrap(start.delegate)]))
        XCTAssertEqual(root.helperLive[7]?.steps.map(\.label), ["Searching the web"])
        XCTAssertEqual(root.helperLive[7]?.startedAt, began) // the clock doesn't restart

        _ = root.follow(try handoff("done"), [])
        XCTAssertNil(root.helperLive[7])
    }
}
