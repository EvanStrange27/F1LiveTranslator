import XCTest
import CryptoKit
@testable import ReaderCore

final class ReaderCoreTests: XCTestCase {
    private func temporaryDirectory() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("F1ReaderTests-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }
    private func fixture(_ name: String) throws -> Data {
        try Data(contentsOf: XCTUnwrap(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures")))
    }
    private func scenario() throws -> (packages: [(String, String, Data)], expected: ReaderLibrary) {
        let object = try XCTUnwrap(JSONSerialization.jsonObject(with: fixture("scenario")) as? [String: Any])
        let values = try XCTUnwrap(object["packages"] as? [[String: Any]])
        let packages = try values.map { value -> (String, String, Data) in
            (try XCTUnwrap(value["namespace"] as? String), try XCTUnwrap(value["file"] as? String), try JSONSerialization.data(withJSONObject: XCTUnwrap(value["body"])))
        }
        let expected = try JSONDecoder().decode(ReaderLibrary.self, from: JSONSerialization.data(withJSONObject: XCTUnwrap(object["expected"])))
        return (packages, expected)
    }
    private func populatedStore() throws -> (SQLiteStore, ReaderRuntime, ReaderLibrary) {
        let directory = try temporaryDirectory(), runtime = try ReaderRuntime(), store = try SQLiteStore(url: directory.appendingPathComponent("test.sqlite"))
        let fixture = try scenario()
        for (namespace, _, data) in fixture.packages { _ = try store.ingest(runtime.decode(data, namespace: namespace), receipt: nil) }
        return (store, runtime, fixture.expected)
    }
    private func createSource(in root: URL) throws -> URL {
        let source = root.appendingPathComponent("source", isDirectory: true)
        for (namespace, file, data) in try scenario().packages {
            let folder = source.appendingPathComponent(namespace).appendingPathComponent("test-device")
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try data.write(to: folder.appendingPathComponent(file))
        }
        let secrets = source.appendingPathComponent("secrets")
        try FileManager.default.createDirectory(at: secrets, withIntermediateDirectories: true)
        try Data("This synthetic file must never be read by the source reader.".utf8).write(to: secrets.appendingPathComponent("vault.json"))
        try Data("{partial".utf8).write(to: source.appendingPathComponent("records/test-device/incomplete.tmp"))
        return source
    }
    private func treeHash(_ root: URL) throws -> [String: String] {
        let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: [.isRegularFileKey, .contentModificationDateKey]))
        var result: [String: String] = [:]
        for case let url as URL in enumerator {
            let info = try url.resourceValues(forKeys: [.isRegularFileKey, .contentModificationDateKey])
            if info.isRegularFile == true {
                let hash = SHA256.hash(data: try Data(contentsOf: url)).map { String(format: "%02x", $0) }.joined()
                result[String(url.path.dropFirst(root.path.count))] = hash + ":" + String(info.contentModificationDate!.timeIntervalSince1970)
            }
        }
        return result
    }

    func testCanonicalVectorsInRealJavaScriptCore() throws {
        struct Vector: Decodable { let raw: String; let canonical: String; let sha256: String }
        let runtime = try ReaderRuntime()
        for vector in try JSONDecoder().decode([Vector].self, from: fixture("canonical")) {
            let text = try runtime.canonicalJSON(vector.raw)
            XCTAssertEqual(text, vector.canonical)
            XCTAssertEqual(SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined(), vector.sha256)
        }
        XCTAssertThrowsError(try runtime.canonicalJSON("1e400"))
    }

    func testSQLiteProjectionMatchesDesktopGoldenAndDuplicateImport() throws {
        let (store, runtime, expected) = try populatedStore()
        XCTAssertEqual(try runtime.project(store.projectionInput()), expected)
        for (namespace, _, data) in try scenario().packages {
            XCTAssertEqual(try store.ingest(runtime.decode(data, namespace: namespace), receipt: nil), 0)
        }
        XCTAssertEqual(try runtime.project(store.projectionInput()), expected)
    }

    func testEventConflictRollsBackWholeTransaction() throws {
        let (store, runtime, expected) = try populatedStore()
        let items = try runtime.decode(scenario().packages[0].2, namespace: "records")
        let first = try XCTUnwrap(items.first)
        let newItem = PreparedItem(domain: first.domain, id: "new-before-conflict", body: first.body, digest: first.digest, verified: false)
        let conflict = PreparedItem(domain: first.domain, id: first.id, body: first.body, digest: "conflict", verified: false)
        XCTAssertThrowsError(try store.ingest([newItem, conflict], receipt: nil))
        XCTAssertTrue(try store.query("SELECT id FROM items WHERE id='new-before-conflict'").isEmpty)
        XCTAssertEqual(try runtime.project(store.projectionInput()), expected)
    }

    func testVerifiedSourceNeverDowngrades() throws {
        let (store, runtime, expected) = try populatedStore()
        let old = try scenario().packages.first { $0.0 == "subtitles" }!
        XCTAssertEqual(try store.ingest(runtime.decode(old.2, namespace: old.0), receipt: nil), 0)
        XCTAssertEqual(try runtime.project(store.projectionInput()), expected)
    }

    func testSearchNavigationAndBranchedProgress() throws {
        let library = try scenario().expected, race = try XCTUnwrap(library.media.first)
        XCTAssertEqual(library.search("BOX").first?.rows.first?.id, "legacy-cue")
        XCTAssertEqual(library.search("进站").first?.rows.first?.id, "legacy-cue")
        XCTAssertTrue(library.search("%_").isEmpty)
        guard case .chooseProgress(let heads) = ReaderNavigation.initial(in: race, local: nil) else { return XCTFail("Must ask which video branch to use") }
        XCTAssertEqual(heads.count, 2)
        let local = ReadingPosition(rowID: "source-only-cue", timeMs: 11000)
        XCTAssertEqual(ReaderNavigation.initial(in: race, local: local), .row(RowDestination(rowID: local.rowID, notice: nil)))
        XCTAssertEqual(ReaderNavigation.initial(in: race, local: local, explicitRowID: "legacy-cue"), .row(RowDestination(rowID: "legacy-cue", notice: nil)))
        XCTAssertEqual(ReaderNavigation.flag(try XCTUnwrap(race.flags.first), in: race).rowID, String(repeating: "b", count: 64))
        XCTAssertNotNil(ReaderNavigation.nearest(in: race, timeMs: 100000).notice)
    }

    func testFolderSourceDoesNotReadSecretsOrChangeSourceAndSurvivesRestartOffline() async throws {
        let root = try temporaryDirectory(), source = try createSource(in: root), cache = root.appendingPathComponent("cache")
        let before = try treeHash(source), spy = SourceSpy()
        let repository = try ArchiveRepository(directory: cache, source: spy)
        _ = try await repository.connect(to: source, control: ImportControl())
        let imported = try await repository.refresh(control: ImportControl())
        XCTAssertEqual(imported.library, try scenario().expected)
        XCTAssertTrue(imported.state.issues.isEmpty)
        XCTAssertEqual(spy.paths.count, 4)
        XCTAssertFalse(spy.paths.contains { $0.contains("secrets") || $0.hasSuffix(".tmp") })
        _ = try await repository.refresh(control: ImportControl())
        XCTAssertEqual(spy.paths.count, 4, "Unchanged packages should use durable receipts")
        let position = ReadingPosition(rowID: "source-only-cue", timeMs: 11000)
        try await repository.savePosition(position, mediaID: imported.library.media[0].id, sourceID: imported.state.sourceID)

        let restarted = try ArchiveRepository(directory: cache, source: spy)
        let reopened = try await restarted.current()
        XCTAssertEqual(reopened.library, imported.library)
        XCTAssertEqual(reopened.state.positions[imported.library.media[0].id], position)
        spy.fail = true
        let offline = try await restarted.refresh(control: ImportControl())
        XCTAssertEqual(offline.library, imported.library)
        XCTAssertFalse(offline.state.issues.isEmpty)
        XCTAssertEqual(try treeHash(source), before)
        let reset = try await restarted.reset()
        XCTAssertTrue(reset.library.media.isEmpty)
        XCTAssertNil(reset.state.bookmark)
        XCTAssertTrue(reset.state.positions.isEmpty)
        XCTAssertEqual(try treeHash(source), before)
        XCTAssertEqual(try cache.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        for file in try FileManager.default.contentsOfDirectory(at: cache, includingPropertiesForKeys: nil) {
            XCTAssertEqual(try file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        }
    }

    func testBadPackageDoesNotBlockGoodPackagesAndCompactionIsNotDeletion() async throws {
        let root = try temporaryDirectory(), source = try createSource(in: root)
        let badFile = source.appendingPathComponent("records/test-device/00000000-0000-4000-8000-000000000099.json")
        try Data("{bad".utf8).write(to: badFile)
        let repository = try ArchiveRepository(directory: root.appendingPathComponent("cache"))
        _ = try await repository.connect(to: source, control: ImportControl())
        let first = try await repository.refresh(control: ImportControl())
        XCTAssertEqual(first.library, try scenario().expected)
        XCTAssertEqual(first.state.issues.count, 1)
        let original = source.appendingPathComponent("records/test-device/" + (try scenario()).packages[0].1)
        let replacement = source.appendingPathComponent("records/test-device/00000000-0000-4000-8000-000000000098.json")
        try FileManager.default.copyItem(at: original, to: replacement)
        try FileManager.default.removeItem(at: original)
        let compacted = try await repository.refresh(control: ImportControl())
        XCTAssertEqual(compacted.library, first.library)
    }

    func testCancellationAndChangingFolderKeepSourceReadOnly() async throws {
        let root = try temporaryDirectory(), source = try createSource(in: root), before = try treeHash(source)
        let repository = try ArchiveRepository(directory: root.appendingPathComponent("cache"))
        _ = try await repository.connect(to: source, control: ImportControl())
        let initial = try await repository.refresh(control: ImportControl())
        let cancelled = ImportControl(); cancelled.cancel()
        do { _ = try await repository.refresh(control: cancelled); XCTFail("Expected cancellation") }
        catch is CancellationError { }
        let other = root.appendingPathComponent("other-source")
        try FileManager.default.createDirectory(at: other.appendingPathComponent("records"), withIntermediateDirectories: true)
        let changed = try await repository.connect(to: other, control: ImportControl())
        XCTAssertNotEqual(changed.state.sourceID, initial.state.sourceID)
        XCTAssertTrue(changed.library.media.isEmpty)
        try await repository.savePosition(ReadingPosition(rowID: "legacy-cue", timeMs: 1000), mediaID: initial.library.media[0].id, sourceID: initial.state.sourceID)
        let current = try await repository.current()
        XCTAssertTrue(current.state.positions.isEmpty)
        XCTAssertEqual(try treeHash(source), before)
    }

    func testPartialReadFailureKeepsOtherPackagesAndRetriesFailedFile() async throws {
        let root = try temporaryDirectory(), source = try createSource(in: root), spy = SourceSpy()
        let repository = try ArchiveRepository(directory: root.appendingPathComponent("cache"), source: spy)
        _ = try await repository.connect(to: source, control: ImportControl())
        spy.unreadableNamespace = "annotations"
        let partial = try await repository.refresh(control: ImportControl())
        XCTAssertEqual(partial.library.media.first?.rows, try scenario().expected.media.first?.rows)
        XCTAssertTrue(try XCTUnwrap(partial.library.media.first).flags.isEmpty)
        XCTAssertEqual(partial.state.issues.count, 1)
        spy.unreadableNamespace = nil
        let recovered = try await repository.refresh(control: ImportControl())
        XCTAssertEqual(recovered.library, try scenario().expected)
        XCTAssertTrue(recovered.state.issues.isEmpty)
    }
}

private final class SourceSpy: ReadOnlyArchiveSource, @unchecked Sendable {
    private let lock = NSLock()
    private var storedPaths: [String] = []
    private var failing = false
    private var unreadable: String?
    var unreadableNamespace: String? {
        get { lock.lock(); defer { lock.unlock() }; return unreadable }
        set { lock.lock(); unreadable = newValue; lock.unlock() }
    }
    var paths: [String] { lock.lock(); defer { lock.unlock() }; return storedPaths }
    var fail: Bool {
        get { lock.lock(); defer { lock.unlock() }; return failing }
        set { lock.lock(); failing = newValue; lock.unlock() }
    }
    func enumerate(root: URL, control: ImportControl) throws -> SourceListing {
        if fail { throw ReaderError.message("模拟目录暂不可用") }
        return try ReadOnlyFolderSource().enumerate(root: root, control: control)
    }
    func read(_ file: SourceFile, root: URL, control: ImportControl) throws -> SourceRead {
        lock.lock(); storedPaths.append(file.relativePath); lock.unlock()
        if file.namespace == unreadableNamespace { throw URLError(.timedOut) }
        return try ReadOnlyFolderSource().read(file, root: root, control: control)
    }
}
