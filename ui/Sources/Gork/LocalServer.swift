import Foundation

/// The gorkd that ships inside the app (Contents/Resources/gorkd, put there by `make app`), run by launchd so it stays up if the
/// app crashes or is updated. It's not in LaunchAgents: after a restart of the Mac, opening the app starts it. Quitting from the menu
/// bar, or picking another computer in Settings, stops it. One already answering here (`make run`, or install.sh's) is used instead.
@MainActor
final class LocalServer {
    static let shared = LocalServer()
    nonisolated static let url = "http://127.0.0.1:7777"
    nonisolated static let label = "app.gork.server" // also in install.sh and the Makefile
    private static let home = FileManager.default.homeDirectoryForCurrentUser
    static let log = home.appending(path: "Library/Logs/Gork/gorkd.log")
    private static let agent = home.appending(path: "Library/LaunchAgents/app.gork.gorkd.plist")
    private static let plist = home.appending(path: ".gork/\(label).plist")
    private static let domain = "gui/\(getuid())"

    private var keeper: Task<Void, Never>?

    /// Starts or stops it for the server picked in Settings; when starting, waits (up to 10 seconds) until it answers.
    func use(_ server: String) async {
        guard server == Self.url else {
            await stop()
            return
        }
        guard let dir = Bundle.main.resourceURL?.appending(path: "gorkd"), FileManager.default.fileExists(atPath: dir.path) else { return }
        if keeper == nil {
            await start(dir)
            guard !Task.isCancelled, keeper == nil else { return }
            keeper = Task {
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(3)) // launchd restarts ours; someone else's may stop
                    if !Task.isCancelled, await !Self.answers() { await start(dir) }
                }
            }
        }
        for _ in 0..<50 where !Task.isCancelled {
            if await Self.answers() { return }
            try? await Task.sleep(for: .milliseconds(200))
        }
    }

    /// How many replies and tasks stopping the app's gorkd would cut off, from any device. 0 when it isn't the one running.
    func inProgress() async -> Int {
        struct Health: Decodable { let running: Int }
        guard await Self.launchctl("print", "\(Self.domain)/\(Self.label)"), let data = await Self.health() else { return 0 }
        return (try? JSONDecoder().decode(Health.self, from: data))?.running ?? 0
    }

    /// Stops the app's gorkd; one started by `make run` or install.sh stays.
    func stop() async {
        keeper?.cancel(); keeper = nil
        await Self.launchctl("bootout", "\(Self.domain)/\(Self.label)")
    }

    /// Hands gorkd to launchd, replacing the one an older or moved copy of the app left running.
    private func start(_ dir: URL) async {
        // install.sh's service owns the port: starting ours would race it at login.
        guard !FileManager.default.fileExists(atPath: Self.agent.path) else { return }
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""
        let job = Self.job(dir, build: build)
        if await Self.launchctl("print", "\(Self.domain)/\(Self.label)") {
            if NSDictionary(contentsOf: Self.plist) == job { return }
            await Self.launchctl("bootout", "\(Self.domain)/\(Self.label)")
        } else if await Self.answers() { return }
        guard !Task.isCancelled else { return }
        for file in [Self.plist, Self.log] {
            try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        }
        FileManager.default.createFile(atPath: Self.log.path, contents: nil) // a fresh log each start
        do { try job.write(to: Self.plist) } catch { return }
        await Self.launchctl("bootstrap", Self.domain, Self.plist.path)
    }

    /// The launchd job. The build is in it so that an updated app sees a different job and restarts gorkd.
    static func job(_ dir: URL, build: String) -> NSDictionary {
        [
            "Label": label,
            "ProgramArguments": [dir.appending(path: "bun").path, dir.appending(path: "src/main.ts").path],
            "EnvironmentVariables": [
                "GORK_PORT": "7777",
                "GORK_APP_BUILD": build,
                "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            ],
            "WorkingDirectory": home.path,
            "RunAtLoad": true,
            "KeepAlive": true,
            "StandardOutPath": log.path,
            "StandardErrorPath": log.path,
        ]
    }

    /// Whether launchctl succeeded.
    @discardableResult
    private static func launchctl(_ args: String...) async -> Bool {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        p.arguments = args
        p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice
        return await withCheckedContinuation { done in
            p.terminationHandler = { done.resume(returning: $0.terminationStatus == 0) }
            do { try p.run() } catch { p.terminationHandler = nil; done.resume(returning: false) }
        }
    }

    private static func answers() async -> Bool { await health() != nil }

    private static func health() async -> Data? {
        var req = URLRequest(url: URL(string: url + "/api/health")!)
        req.timeoutInterval = 2
        guard let (data, r) = try? await URLSession.shared.data(for: req), (r as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return data
    }
}
