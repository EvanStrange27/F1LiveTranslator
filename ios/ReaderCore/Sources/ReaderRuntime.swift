import Foundation
import JavaScriptCore
import CryptoKit

struct PreparedItem: Decodable {
    let domain: String
    let id: String
    let body: String
    let digest: String
    let verified: Bool
}
private struct PreparedPackage: Decodable { let items: [PreparedItem] }

// Confined to ArchiveRepository's actor. There is no I/O or evaluation bridge.
final class ReaderRuntime {
    private let context: JSContext
    private let runtime: JSValue

    init() throws {
        guard let context = JSContext(), let url = Bundle.module.url(forResource: "ReaderRuntime", withExtension: "js") else {
            throw ReaderError.message("无法加载档案阅读组件。")
        }
        let hash: @convention(block) (String) -> String = { text in
            SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
        }
        context.setObject(hash, forKeyedSubscript: "__sha256" as NSString)
        context.evaluateScript(try String(contentsOf: url, encoding: .utf8))
        if let exception = context.exception { throw ReaderError.message(exception.toString() ?? "阅读组件初始化失败。") }
        guard let runtime = context.objectForKeyedSubscript("ReaderRuntime"), !runtime.isUndefined else {
            throw ReaderError.message("无法初始化档案阅读组件。")
        }
        self.context = context; self.runtime = runtime
    }

    private func call(_ method: String, arguments: [Any]) throws -> String {
        context.exception = nil
        let result = runtime.objectForKeyedSubscript(method)?.call(withArguments: arguments)
        if let error = context.exception { throw ReaderError.message(error.toString() ?? "档案解析失败。") }
        guard let result, result.isString, let text = result.toString() else { throw ReaderError.message("档案阅读结果无效。") }
        return text
    }
    func canonicalJSON(_ raw: String) throws -> String { try call("canonicalJSON", arguments: [raw]) }
    func decode(_ data: Data, namespace: String) throws -> [PreparedItem] {
        guard let raw = String(data: data, encoding: .utf8) else { throw ReaderError.message("记录不是有效的 UTF-8 文本。") }
        let text = try call("decode", arguments: [raw, namespace])
        return try JSONDecoder().decode(PreparedPackage.self, from: Data(text.utf8)).items
    }
    func project(_ raw: String) throws -> ReaderLibrary {
        let text = try call("project", arguments: [raw])
        return try JSONDecoder().decode(ReaderLibrary.self, from: Data(text.utf8))
    }
}
