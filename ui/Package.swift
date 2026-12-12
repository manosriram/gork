// swift-tools-version:5.10
import PackageDescription

let package = Package(
    name: "Gork",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(name: "Gork", path: "Sources/Gork")
    ]
)
