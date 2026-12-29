import XCTest
@testable import Gork

final class JobsTests: XCTestCase {
    private func ago(_ days: Int) -> String { Message.utc.string(from: Calendar.current.date(byAdding: .day, value: -days, to: Date())!) }
    private func chat(_ id: Int, _ state: String? = "done", note: String = "", days: Int = 0, helpers: [Int] = []) -> Conversation {
        Conversation(id: id, bot_id: "gork", title: "Job \(id)", last_at: ago(days), helpers: helpers.map { .init(id: $0, bot_id: "mail", title: "") }, state: state, note: note)
    }
    private func ask(_ chat: Int, kind: String? = "email", _ command: String = "To: Sam", reason: String = "Reply to Sam") -> Approval {
        Approval(id: "a\(chat)", bot_id: "mail", bot_name: "Mail", command: command, reason: reason, conversation_id: chat, created_at: 0, kind: kind)
    }

    func testAnAskInAHelpersChatPutsItsJobUnderNeedsYou() {
        let groups = Job.groups(Job.list([chat(1), chat(2, "working", note: "Reading"), chat(3, helpers: [30])], asks: [ask(30)], doing: [:]))
        XCTAssertEqual(groups.map(\.name), ["Needs you", "Working", "Done today"])
        XCTAssertEqual(groups[0].jobs.map(\.id), [3])
        XCTAssertEqual(groups[0].jobs.map(\.note), ["Reply to Sam"])
    }

    func testWhatIsHappeningHereWinsOverWhatTheListSaid() {
        let jobs = Job.list([chat(1, helpers: [10]), chat(2, "waiting", note: "Pay ₹100")], asks: [], doing: [1: "Thinking…", 10: "Searching the web"])
        XCTAssertEqual(jobs.map(\.state), ["working", "working"]) // the second was answered since
        XCTAssertEqual(jobs[0].note, "Searching the web")
    }

    func testAnAskFromAChatTheListDoesNotHaveGetsItsOwnLineOnce() {
        let asks = [ask(9, kind: nil, "ls -la\nwhoami", reason: ""), ask(9)]
        XCTAssertEqual(Job.list([chat(1)], asks: asks, doing: [:]).map(\.note), ["Run ls -la", ""])
        XCTAssertEqual(Job.list([chat(1)], asks: asks, doing: [:], all: false).map(\.id), [1]) // not among search results
    }

    func testDoneJobsGoByDayAndAnOlderGorkdsCountAsDone() {
        let groups = Job.groups(Job.list([chat(1, nil), chat(2, "failed", days: 1), chat(3, days: 9)], asks: [], doing: [:]))
        XCTAssertEqual(groups.map(\.name), ["Done today", "Yesterday", "Earlier"])
        XCTAssertEqual(groups[1].jobs[0].state, "failed")
    }

    func testReadsAJobFromGorkd() throws {
        let json = #"{"id":4,"bot_id":"gork","title":"Backups","created_at":"2026-12-29 02:00:00","last_at":"2026-12-29 02:01:00","helpers":[],"state":"done","note":"All 4 finished","task":{"id":2,"title":"Check the backups"},"plan":null}"#
        let c = try JSONDecoder().decode(Conversation.self, from: Data(json.utf8))
        XCTAssertEqual(c.task?.title, "Check the backups")
        XCTAssertNil(c.plan)
    }

    @MainActor
    func testJobsGoesBackToTheJobYouHadOpen() {
        let root = RootModel()
        root.route = .chat("gork")
        root.route = .tasks
        XCTAssertEqual(root.lastJob, .chat("gork"))
        XCTAssertFalse(root.onJobs)
    }
}
