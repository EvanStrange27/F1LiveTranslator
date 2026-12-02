import Foundation

public struct SourceFile: Equatable, Sendable {
    public let url: URL
    public let namespace: String
    public let relativePath: String
    public let size: Int64
    public let modified: TimeInterval
}
public struct SourceListing: Sendable {
    public let files: [SourceFile]
    public let issues: [String]
    public let hasRecordsDirectory: Bool
}
public struct SourceRead: Sendable {
    public let data: Data
    public let receipt: SourceFile?
}

// Deliberately has no write, remove, move, create, or synchronization methods.
public protocol ReadOnlyArchiveSource: Sendable {
    func enumerate(root: URL, control: ImportControl) throws -> SourceListing
    func read(_ file: SourceFile, root: URL, control: ImportControl) throws -> SourceRead
}

// Cancellation can reach a blocking file-provider coordination request without
// waiting for ArchiveRepository's actor. Backgrounding/reset cancels this first.
public final class ImportControl: @unchecked Sendable {
    private let lock = NSLock()
    private var cancelled = false
    private var coordinators: [NSFileCoordinator] = []
    public init() {}
    public func cancel() {
        lock.lock(); cancelled = true; let active = coordinators; lock.unlock()
        active.forEach { $0.cancel() }
    }
    public func check() throws {
        lock.lock(); let stopped = cancelled; lock.unlock()
        if stopped || Task<Never, Never>.isCancelled { throw CancellationError() }
    }
    fileprivate func add(_ coordinator: NSFileCoordinator) throws {
        lock.lock()
        if cancelled { lock.unlock(); throw CancellationError() }
        coordinators.append(coordinator); lock.unlock()
    }
    fileprivate func remove(_ coordinator: NSFileCoordinator) {
        lock.lock(); coordinators.removeAll { $0 === coordinator }; lock.unlock()
    }
}

public struct ReadOnlyFolderSource: ReadOnlyArchiveSource {
    public init() {}
    private static let allowed = ["records", "annotations", "subtitles"]
    private static let resourceKeys: Set<URLResourceKey> = [.isDirectoryKey, .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey, .contentModificationDateKey]

    private func isWithin(_ url: URL, root: URL) -> Bool {
        let base = root.resolvingSymlinksInPath().standardizedFileURL.path
        let target = url.resolvingSymlinksInPath().standardizedFileURL.path
        return target.hasPrefix(base.hasSuffix("/") ? base : base + "/")
    }
    private func coordinated<T>(_ url: URL, control: ImportControl, read: (URL) throws -> T) throws -> T {
        try control.check()
        let coordinator = NSFileCoordinator(filePresenter: nil)
        try control.add(coordinator); defer { control.remove(coordinator) }
        var coordinationError: NSError?, operationError: Error?, result: T?
        coordinator.coordinate(readingItemAt: url, options: .withoutChanges, error: &coordinationError) { coordinatedURL in
            do { try control.check(); result = try read(coordinatedURL) }
            catch { operationError = error }
        }
        try control.check()
        if let operationError { throw operationError }
        if let coordinationError { throw coordinationError }
        guard let result else { throw ReaderError.message("记录文件暂时无法读取。") }
        return result
    }
    private func directory(_ url: URL, root: URL) throws -> Bool {
        guard isWithin(url, root: root) else { return false }
        do {
            let values = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            return values.isDirectory == true && values.isSymbolicLink != true
        } catch let error as NSError where error.domain == NSCocoaErrorDomain && [NSFileNoSuchFileError, NSFileReadNoSuchFileError].contains(error.code) {
            return false
        }
    }
    private func fingerprint(_ url: URL, namespace: String, relative: String, root: URL) throws -> SourceFile {
        guard isWithin(url, root: root) else { throw ReaderError.message("跳过记录目录之外的文件。") }
        let values = try url.resourceValues(forKeys: Self.resourceKeys)
        guard values.isSymbolicLink != true, values.isRegularFile == true else { throw ReaderError.message("记录包不是普通文件。") }
        guard let size = values.fileSize, let modified = values.contentModificationDate else { throw ReaderError.message("记录文件仍在准备中，请稍后刷新。") }
        return SourceFile(url: url, namespace: namespace, relativePath: relative, size: Int64(size), modified: modified.timeIntervalSince1970)
    }
    public func enumerate(root: URL, control: ImportControl) throws -> SourceListing {
        var files: [SourceFile] = [], issues: [String] = [], hasRecords = false
        for namespace in Self.allowed {
            try control.check()
            let folder = root.appendingPathComponent(namespace, isDirectory: true)
            do {
                guard try directory(folder, root: root) else { continue }
                if namespace == "records" { hasRecords = true }
                let devices = try coordinated(folder, control: control) {
                    try FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: Array(Self.resourceKeys), options: [.skipsHiddenFiles])
                }
                for device in devices.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                    try control.check()
                    guard device.lastPathComponent.range(of: "^[A-Za-z0-9:_-]{1,150}$", options: .regularExpression) != nil else { continue }
                    do {
                        guard try directory(device, root: root) else { continue }
                        let entries = try coordinated(device, control: control) {
                            try FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: Array(Self.resourceKeys), options: [.skipsHiddenFiles])
                        }
                        for file in entries.sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                            guard file.lastPathComponent.range(of: "^[a-f0-9-]{36}\\.json$", options: .regularExpression) != nil else { continue }
                            do {
                                let relative = [namespace, device.lastPathComponent, file.lastPathComponent].joined(separator: "/")
                                files.append(try fingerprint(file, namespace: namespace, relative: relative, root: root))
                            } catch { issues.append("\(file.lastPathComponent)：\(error.localizedDescription)") }
                        }
                    } catch is CancellationError { throw CancellationError() }
                    catch { issues.append("\(namespace)：\(error.localizedDescription)") }
                }
            } catch is CancellationError { throw CancellationError() }
            catch { issues.append("\(namespace)：\(error.localizedDescription)") }
        }
        return SourceListing(files: files, issues: issues, hasRecordsDirectory: hasRecords)
    }
    public func read(_ file: SourceFile, root: URL, control: ImportControl) throws -> SourceRead {
        guard Self.allowed.contains(file.namespace), file.relativePath.hasPrefix(file.namespace + "/"), isWithin(file.url, root: root) else {
            throw ReaderError.message("不支持的记录路径。")
        }
        return try coordinated(file.url, control: control) { url in
            let before = try fingerprint(url, namespace: file.namespace, relative: file.relativePath, root: root)
            let limit = 32 * 1024 * 1024
            guard before.size <= limit else { throw ReaderError.message("同步包超过 32 MiB，未导入。") }
            let handle = try FileHandle(forReadingFrom: url); defer { try? handle.close() }
            var data = Data()
            while true {
                try control.check()
                let part = try handle.read(upToCount: min(1024 * 1024, limit + 1 - data.count)) ?? Data()
                if part.isEmpty { break }
                data.append(part)
                guard data.count <= limit else { throw ReaderError.message("同步包超过 32 MiB，未导入。") }
            }
            let after = try fingerprint(url, namespace: file.namespace, relative: file.relativePath, root: root)
            let stable = before.size == after.size && before.modified == after.modified
            return SourceRead(data: data, receipt: stable ? after : nil)
        }
    }
}
