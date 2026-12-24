import XCTest
@testable import Gork

final class SettledTests: XCTestCase {
    func testHalfWrittenMarkupIsClosedOrHeldBack() {
        for (raw, shown) in [
            ("plain", "plain"),
            ("a **bold", "a **bold**"), ("a **bold ", "a **bold**"), ("a **bold*", "a **bold**"), ("a **", "a "), ("a **b**", "a **b**"), ("a *", "a "),
            ("run `ls", "run `ls`"), ("run `", "run "), ("**run `ls", "**run `ls`**"), ("`a ** b` c", "`a ** b` c"),
            ("see [the", "see "), ("see [the](http://x", "see "), ("see [the](http://x)", "see [the](http://x)"),
            ("a\n-", "a\n"), ("a\n- b", "a\n- b"),
            ("a\n| x | y", "a"), ("a\n| x | y |\n", "a"), ("a\n| x | y |\n|--", "a"),
            ("| x |\n|---|\n", "| x |\n|---|"), ("| x |\n|---|\n| 1 |\n| 2", "| x |\n|---|\n| 1 |"),
            ("```\n| a **", "```\n| a **"), ("```\na\n```\n**b", "```\na\n```\n**b**"),
        ] { XCTAssertEqual(MarkdownBlock.settled(raw), shown, raw) }
    }
}
