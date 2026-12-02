#if DEBUG
import Foundation
import ReaderCore

// Synthetic local-only fixtures. Enabled solely by an explicit UI-test argument.
// No writes occur through the production source reader or inside iCloud.
enum UITestSupport {
    static var enabled: Bool { ProcessInfo.processInfo.arguments.contains("--ui-testing") }
    static func prepare(_ repository: ArchiveRepository) async throws {
        if ProcessInfo.processInfo.arguments.contains("--reset-ui-test") { _ = try await repository.reset() }
        let existing = try await repository.current()
        if existing.state.bookmark != nil { return }
        guard let resource = Bundle.main.url(forResource: "ui-scenario", withExtension: "json") else {
            throw ReaderError.message("缺少合成测试档案。")
        }
        let scenario = try JSONSerialization.jsonObject(with: Data(contentsOf: resource)) as! [String: Any]
        let source = FileManager.default.temporaryDirectory.appendingPathComponent("F1ReaderSyntheticUITests", isDirectory: true)
        for item in scenario["packages"] as! [[String: Any]] {
            let directory = source.appendingPathComponent(item["namespace"] as! String).appendingPathComponent("fixture-device")
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try JSONSerialization.data(withJSONObject: item["body"]!).write(to: directory.appendingPathComponent(item["file"] as! String), options: .atomic)
        }
        _ = try await repository.connect(to: source, control: ImportControl())
        _ = try await repository.refresh(control: ImportControl())
    }
}
#endif
