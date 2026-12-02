import Foundation

public actor ArchiveRepository {
    private let directory: URL
    private let database: SQLiteStore
    private let runtime: ReaderRuntime
    private let source: any ReadOnlyArchiveSource
    private var state: LocalReaderState
    private var library: ReaderLibrary?

    public static func defaultDirectory() throws -> URL {
        try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("F1LiveTranslatorReader", isDirectory: true)
    }
    public init(directory: URL, source: any ReadOnlyArchiveSource = ReadOnlyFolderSource()) throws {
        self.directory = directory; self.source = source
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Self.excludeFromBackup(directory)
        database = try SQLiteStore(url: directory.appendingPathComponent("reader.sqlite"))
        runtime = try ReaderRuntime()
        state = try database.state()
        try Self.protectLocalFiles(directory)
    }
    private static func excludeFromBackup(_ url: URL) throws {
        var url = url, values = URLResourceValues(); values.isExcludedFromBackup = true
        try url.setResourceValues(values)
    }
    private static func protectLocalFiles(_ directory: URL) throws {
        try excludeFromBackup(directory)
        // Includes SQLite WAL/SHM files and future locally generated files.
        for file in try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) {
            try excludeFromBackup(file)
        }
    }
    private func saveState() throws {
        try database.save(state)
        try Self.protectLocalFiles(directory)
    }
    public func current() throws -> ReaderUpdate {
        if library == nil { library = try runtime.project(database.projectionInput()) }
        return ReaderUpdate(library: library ?? .empty, state: state)
    }
    public func connect(to root: URL, control: ImportControl) throws -> ReaderUpdate {
        let scoped = root.startAccessingSecurityScopedResource()
        defer { if scoped { root.stopAccessingSecurityScopedResource() } }
        guard root.isFileURL else { throw ReaderError.message("请选择 iCloud 云盘中的记录文件夹。") }
        // A folder cannot be both the source and our private cache.
        let sourcePath = root.resolvingSymlinksInPath().standardizedFileURL.path
        let localPath = directory.resolvingSymlinksInPath().standardizedFileURL.path
        guard sourcePath != localPath && !localPath.hasPrefix(sourcePath + "/") && !sourcePath.hasPrefix(localPath + "/") else {
            throw ReaderError.message("记录目录不能与本机缓存目录重叠。")
        }
        let listing = try source.enumerate(root: root, control: control)
        guard listing.hasRecordsDirectory else {
            throw ReaderError.message(listing.issues.first ?? "未找到 records 子目录，请选择电脑端使用的项目记录文件夹。")
        }
        try control.check()
        var next = LocalReaderState()
        next.sourceID = UUID().uuidString
        next.mode = state.mode
        next.bookmark = try root.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
        next.sourceName = root.lastPathComponent
        try database.replaceLibrary(state: next)
        state = next; library = .empty
        try Self.protectLocalFiles(directory)
        return try current()
    }
    public func refresh(force: Bool = false, control: ImportControl,
                        progress: @Sendable (Int, Int) -> Void = { _, _ in }) throws -> ReaderUpdate {
        guard let bookmark = state.bookmark else { return try current() }
        var changed = false
        do {
            try control.check()
            var stale = false
            let root = try URL(resolvingBookmarkData: bookmark, options: [.withoutUI], relativeTo: nil, bookmarkDataIsStale: &stale)
            let scoped = root.startAccessingSecurityScopedResource()
            defer { if scoped { root.stopAccessingSecurityScopedResource() } }
            if stale {
                state.bookmark = try root.bookmarkData(options: .minimalBookmark, includingResourceValuesForKeys: nil, relativeTo: nil)
            }
            let listing = try source.enumerate(root: root, control: control)
            var issues = listing.issues
            if !listing.hasRecordsDirectory { issues.append("暂时无法读取记录目录；已保存的本机副本仍可阅读。可稍后刷新或重新选择目录。") }
            for (index, file) in listing.files.enumerated() {
                try control.check()
                do {
                    let alreadyImported = try database.hasReceipt(file)
                    if force || !alreadyImported {
                        let read = try source.read(file, root: root, control: control)
                        let items = try runtime.decode(read.data, namespace: file.namespace)
                        try control.check()
                        if try database.ingest(items, receipt: read.receipt) > 0 { changed = true; library = nil }
                    }
                } catch is CancellationError { throw CancellationError() }
                catch { issues.append("\(file.url.lastPathComponent)：\(error.localizedDescription)") }
                progress(index + 1, listing.files.count)
            }
            try control.check()
            state.lastChecked = Date(); state.issues = issues
            try saveState()
        } catch is CancellationError { throw CancellationError() }
        catch {
            state.lastChecked = Date()
            state.issues = ["暂时无法读取目录，已有本机副本仍可阅读。\(error.localizedDescription)"]
            try saveState()
        }
        if changed { library = nil }
        return try current()
    }
    public func setMode(_ mode: ReadingMode) throws { state.mode = mode; try saveState() }
    public func savePosition(_ position: ReadingPosition, mediaID: String, sourceID: String?) throws {
        guard !Task<Never, Never>.isCancelled, let sourceID, sourceID == state.sourceID else { return }
        guard library?.race(mediaID)?.rows.contains(where: { $0.id == position.rowID }) == true else { return }
        state.positions[mediaID] = position
        try saveState()
    }
    public func reset() throws -> ReaderUpdate {
        let next = LocalReaderState()
        try database.replaceLibrary(state: next)
        state = next; library = .empty
        try Self.protectLocalFiles(directory)
        return try current()
    }
}
