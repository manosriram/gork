import AppKit
import SwiftUI

/// The visual state of Gork's soft 3D clay avatar.
enum GorkAvatarState: String, CaseIterable {
    case idle
    case blink
    case working
    case waiting
    case incognito
}

/// Loads and caches the bundled soft 3D clay PNGs for Gork's states.
enum GorkClayAssets {
    private static let cache: [GorkAvatarState: NSImage] = {
        var out: [GorkAvatarState: NSImage] = [:]
        for state in GorkAvatarState.allCases {
            if let img = load(state) { out[state] = img }
        }
        return out
    }()

    static func image(for state: GorkAvatarState) -> NSImage? { cache[state] }

    private static func load(_ state: GorkAvatarState) -> NSImage? {
        let name = "gork_\(state.rawValue).png"
        var candidates: [URL] = []
        if let res = Bundle.main.resourceURL {
            candidates.append(res.appendingPathComponent("Avatars/\(name)"))
        }
        // Fallbacks when running `swift run` / `swift test` outside Gork.app
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        candidates.append(cwd.appendingPathComponent("ui/Resources/Avatars/\(name)"))
        candidates.append(cwd.appendingPathComponent("Resources/Avatars/\(name)"))
        // Relative to source file for SwiftPM test runs
        let srcDir = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent() // Gork
            .deletingLastPathComponent() // Sources
            .deletingLastPathComponent() // ui
        candidates.append(srcDir.appendingPathComponent("Resources/Avatars/\(name)"))

        for url in candidates where FileManager.default.fileExists(atPath: url.path) {
            if let img = NSImage(contentsOf: url) { return img }
        }
        return nil
    }
}

/// Gork's soft 3D clay avatar with idle, blink, working, waiting, and incognito states.
/// It's the only character in the app; skills wear a tile (SkillIcon).
struct AvatarView: View {
    var size: CGFloat
    var working = false
    var waiting = false
    /// Idle blinking. Off for faces repeated down a list, which only move while working.
    var idle = true
    /// The chat it's in, by its bot: it washes out to grey clay while that one is incognito.
    var botId: String?
    @ObservedObject private var incognito = Incognito.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var shut = false

    init(size: CGFloat, working: Bool = false, waiting: Bool = false, idle: Bool = true, botId: String? = nil) {
        self.size = size; self.working = working; self.waiting = waiting; self.idle = idle; self.botId = botId
    }

    var body: some View {
        let isIncognito = botId.map(incognito.bots.contains) ?? false
        let isWorking = working && !waiting
        let moving = isWorking && !reduceMotion

        if GorkClayAssets.image(for: .idle) != nil {
            TimelineView(.animation(minimumInterval: 1 / 30, paused: !moving)) { tl in
                let t = tl.date.timeIntervalSinceReferenceDate
                // Periodic brief thinking blink while working (~0.25s every 3.5s)
                let workBlink = moving && t.truncatingRemainder(dividingBy: 3.5) > 3.25
                let state: GorkAvatarState = {
                    if isIncognito { return .incognito }
                    if waiting { return .waiting }
                    if isWorking { return workBlink ? .blink : .working }
                    return shut ? .blink : .idle
                }()
                let bob: CGFloat = moving ? CGFloat(sin(t * 2 * .pi / 1.4)) * max(1.5, size * 0.045) : 0
                let tilt: Double = moving ? sin(t * 2 * .pi / 2.8) * 2.5 : 0

                if let img = GorkClayAssets.image(for: state) ?? GorkClayAssets.image(for: .idle) {
                    Image(nsImage: img)
                        .resizable()
                        .interpolation(.high)
                        .aspectRatio(contentMode: .fit)
                        .frame(width: size, height: size)
                        .rotationEffect(.degrees(tilt))
                        .offset(y: bob)
                }
            }
            // Idle blinks are two redraws (shut, open), never a running timeline.
            .task(id: idle && !isWorking && !waiting && !isIncognito && !reduceMotion && size >= 24) {
                guard idle && !isWorking && !waiting && !isIncognito && !reduceMotion && size >= 24 else {
                    shut = false
                    return
                }
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(Double.random(in: 3...7)))
                    shut = true
                    try? await Task.sleep(for: .seconds(0.13))
                    shut = false
                }
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
        } else {
            BracketAvatar(tone: Clay.gork, shape: "gork", mood: "attentive", size: size, working: isWorking, idle: idle || isWorking,
                          incognito: isIncognito)
        }
    }
}

extension Color {
    init(hex: String) {
        let v = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0x888888
        self.init(red: Double((v >> 16) & 0xFF) / 255, green: Double((v >> 8) & 0xFF) / 255, blue: Double(v & 0xFF) / 255)
    }
}
