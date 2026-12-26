import SwiftUI
import XCTest
@testable import Gork

/// WCAG contrast between two hex colours, 1 to 21.
func contrast(_ a: String, _ b: String) -> Double {
    func light(_ hex: String) -> Double {
        let v = UInt64(hex.dropFirst(), radix: 16)!
        let c = [v >> 16, v >> 8, v].map { x -> Double in let s = Double(x & 255) / 255; return s <= 0.04045 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4) }
        return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
    }
    let (x, y) = (light(a), light(b))
    return (max(x, y) + 0.05) / (min(x, y) + 0.05)
}

final class ThemeTests: XCTestCase {
    /// Every text colour on every ground it's drawn on, in every theme.
    func testEveryThemeIsReadable() {
        for p in Palette.all {
            let s = Theme.textHex(p.dark), warn = Theme.warnHex(p.dark)
            var pairs = [p.bg, p.sidebar, p.card, p.soft, p.panel, p.selected].flatMap { ground in
                [p.ink, p.muted, p.link, s.ok, s.attention, s.danger].map { ($0, ground) }
            }
            pairs += [(p.ink, p.bubble), (p.muted, p.bubble), (p.ink, warn), (p.muted, warn), (s.attention, warn), ("#FFFFFF", p.accent)]
            for (text, ground) in pairs { XCTAssertGreaterThan(contrast(text, ground), 4.5, "\(p.name) \(p.dark ? "dark" : "light"): \(text) on \(ground)") }
        }
    }

    func testSixThemesInEachModeAndSkyForAnUnknownOne() {
        for dark in [false, true] {
            XCTAssertEqual(Set(Palette.choices(dark: dark).map(\.id)).count, 6)
            XCTAssertEqual(Palette.named("gone", dark: dark).id, "sky")
        }
    }

    /// Picking a theme in Settings recolours a window that's already open.
    @MainActor
    func testAnOpenWindowFollowsThePick() {
        struct Probe: View {
            @CurrentTheme var t
            let seen: (Color) -> Void
            var body: some View { let _ = seen(t.bg); Color.clear }
        }
        UserDefaults.standard.set("linen", forKey: "lightTheme")
        defer { UserDefaults.standard.removeObject(forKey: "lightTheme") }
        var last: Color?
        let host = NSHostingView(rootView: Probe { last = $0 }.environment(\.colorScheme, .light))
        host.frame.size = CGSize(width: 10, height: 10)
        host.layoutSubtreeIfNeeded()
        XCTAssertEqual(last, Color(hex: Palette.named("linen", dark: false).bg))
        UserDefaults.standard.set("sage", forKey: "lightTheme")
        RunLoop.main.run(until: Date().addingTimeInterval(0.2))
        host.layoutSubtreeIfNeeded()
        XCTAssertEqual(last, Color(hex: Palette.named("sage", dark: false).bg))
    }
}
