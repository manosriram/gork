import Foundation

/// The gorkd that ships inside the app (Contents/Resources/gorkd, put there by `make app`). It runs while the app is open and
/// Settings points at this Mac. One already answering here (`make run`, or install.sh's) is used instead.
@MainActor
final class LocalServer {
    static let shared = LocalServer()
    nonisolated static let url = "http://127.0.0.1:7777"
    static let log = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/Logs/Gork/gorkd.log")
    private static let agent = FileManager.default.homeDirectoryForCurrentUser.appending(path: "Library/LaunchAgents/app.gork.gorkd.plist")

    private var keeper: Task<Void, Never>?
    private var process: Process?

    /// Starts or stops it for the server picked in Settings; when starting, waits (up to 10 seconds) until it answers.
    func use(_ server: String) async {
        guard server == Self.url, let dir = Bundle.main.resourceURL?.appending(path: "gorkd"), FileManager.default.fileExists(atPath: dir.path) else {
            keeper?.cancel(); keeper = nil
            process?.terminate()
            return
        }
        if keeper == nil {
            keeper = Task {
                while !Task.isCancelled {
                    // install.sh's service owns the port: starting ours would race it at login.
                    if !FileManager.default.fileExists(atPath: Self.agent.path), await !Self.answers() { await run(dir) }
                    try? await Task.sleep(for: .seconds(3)) // it stopped, or someone else's may: look again
                }
            }
        }
        for _ in 0..<50 where !Task.isCancelled {
            if await Self.answers() { return }
            try? await Task.sleep(for: .milliseconds(200))
        }
    }

    /// Runs gorkd until it exits.
    private func run(_ dir: URL) async {
        guard !Task.isCancelled else { return }
        let p = Process()
        p.executableURL = dir.appending(path: "bun")
        p.arguments = [dir.appending(path: "src/main.ts").path]
        p.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:" + (env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin") // an app opened from Finder doesn't get Homebrew's
        env["GORK_PORT"] = "7777"
        env["GORK_CHILD"] = "1"
        p.environment = env
        p.standardInput = Pipe() // never written to: it closes when the app goes, however it goes, and gorkd stops with it
        try? FileManager.default.createDirectory(at: Self.log.deletingLastPathComponent(), withIntermediateDirectories: true)
        FileManager.default.createFile(atPath: Self.log.path, contents: nil) // a fresh log each start
        if let out = try? FileHandle(forWritingTo: Self.log) { p.standardOutput = out; p.standardError = out }
        await withCheckedContinuation { done in
            p.terminationHandler = { _ in done.resume() }
            do { try p.run(); process = p } catch { p.terminationHandler = nil; done.resume() }
        }
        process = nil
    }

    private static func answers() async -> Bool {
        var req = URLRequest(url: URL(string: url + "/api/health")!)
        req.timeoutInterval = 2
        return ((try? await URLSession.shared.data(for: req))?.1 as? HTTPURLResponse)?.statusCode == 200
    }
}
