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
        func light(_ hex: String) -> Double {
            let v = UInt64(hex.dropFirst(), radix: 16)!
            let c = [v >> 16, v >> 8, v].map { x -> Double in let s = Double(x & 255) / 255; return s <= 0.04045 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4) }
            return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
        }
        for c in SkillLook.colors + [SkillLook.gork] {
            XCTAssertGreaterThan((light(c.pale) + 0.05) / (light(c.dark) + 0.05), 4.5, c.name)
        }
    }
}
