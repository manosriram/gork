// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "Gork",
    platforms: [.macOS("15.0")],
    targets: [
        .executableTarget(name: "Gork", path: "Sources/Gork"),
        .testTarget(name: "GorkTests", dependencies: ["Gork"], path: "Tests/GorkTests"),
    ]
)
