// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "ReaderCore",
    platforms: [.iOS("18.0"), .macOS(.v13)],
    products: [.library(name: "ReaderCore", targets: ["ReaderCore"])],
    targets: [
        .target(name: "ReaderCore", path: ".", exclude: ["Tests"], sources: ["Sources"],
                resources: [.process("Resources")],
                linkerSettings: [.linkedLibrary("sqlite3"), .linkedFramework("JavaScriptCore")]),
        .testTarget(name: "ReaderCoreTests", dependencies: ["ReaderCore"], path: "Tests",
                    resources: [.copy("Fixtures")])
    ]
)
