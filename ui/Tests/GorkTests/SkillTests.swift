import XCTest
@testable import Gork

final class SkillTests: XCTestCase {
    private func skill(_ name: String, on: Bool = true) -> Bot {
        Bot(id: name.lowercased(), name: name, persona: "", tone: "", shape: "", mood: "", character: "", skills: [], autonomy: "ask", auto_mode: false, model: nil, enabled: on, is_master: 0)
    }

    func testAnAtSignOffersSkillsThatAreOn() {
        let all = [skill("Trip"), skill("Trip planning"), skill("Mail", on: false)]
        XCTAssertEqual(Mention.matches("ask @", all).map(\.name), ["Trip", "Trip planning"])
        XCTAssertEqual(Mention.matches("@plan", all).map(\.name), ["Trip planning"])
        XCTAssertEqual(Mention.matches("me@trip", all), []) // an email address
        XCTAssertEqual(Mention.complete("hey @tr", all[0]), "hey @Trip ")
    }

    func testAskingAgainSwapsTheSkillNamedAtTheStart() {
        let all = [skill("Trip"), skill("Trip planning"), skill("Mail")]
        XCTAssertEqual(Mention.swap("any news?", to: all[2], of: all), "@Mail any news?")
        XCTAssertEqual(Mention.swap("@Trip planning any news?", to: all[2], of: all), "@Mail any news?")
    }

    func testANewSkillGetsTheFirstFreeColour() {
        XCTAssertEqual(SkillLook.next([]), "purple")
        XCTAssertEqual(SkillLook.next(["purple", "green", nil]), "orange")
        XCTAssertEqual(SkillLook.next(SkillLook.colors.map(\.name) + ["purple"]), "orange")
    }

    /// Both ways round: the icon on its tile, in light mode and in dark.
    func testEveryColourPairIsReadable() {
        for c in SkillLook.colors + [SkillLook.gork] {
            XCTAssertGreaterThan(contrast(c.pale, c.dark), 4.5, c.name)
        }
    }
}
