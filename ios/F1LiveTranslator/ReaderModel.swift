import SwiftUI
import ReaderCore

struct NavigationRequest: Equatable {
    let id = UUID()
    let mediaID: String
    let rowID: String?
    let notice: String?
}

@MainActor
final class ReaderModel: ObservableObject {
    @Published private(set) var library = ReaderLibrary.empty
    @Published private(set) var state = LocalReaderState()
    @Published private(set) var booting = true
    @Published private(set) var busy = false
    @Published private(set) var progressText = ""
    @Published var error: String?
    @Published var selectedMediaID: String?
    @Published var phonePath: [String] = []
    @Published var navigation: NavigationRequest?
    @Published var showingSettings = false
    @Published var showingPicker = false
    @Published var pendingFolder: URL?
    @Published var confirmingReplacement = false
    @Published private(set) var searchResults: [SearchGroup] = []

    private var repository: ArchiveRepository?
    private var control: ImportControl?
    private var operation: UUID?
    private var scanTask: Task<Void, Never>?
    private var positionTask: Task<Void, Never>?
    private var foreground = true
    private var searchGeneration = 0
    var connected: Bool { state.bookmark != nil }

    func boot() async {
        guard repository == nil else { return }
        do {
            var directory = try ArchiveRepository.defaultDirectory()
            #if DEBUG
            if UITestSupport.enabled { directory = directory.appendingPathComponent("UITests", isDirectory: true) }
            #endif
            let repo = try await Task.detached(priority: .userInitiated) { try ArchiveRepository(directory: directory) }.value
            #if DEBUG
            if UITestSupport.enabled { try await UITestSupport.prepare(repo) }
            #endif
            repository = repo
            apply(try await repo.current())
            booting = false
            refresh()
        } catch { self.error = error.localizedDescription; booting = false }
    }
    private func apply(_ update: ReaderUpdate, preservingReading: Bool = false) {
        var next = update.state
        if preservingReading && state.sourceID == next.sourceID {
            next.positions.merge(state.positions) { _, latest in latest }
            next.mode = state.mode
        }
        library = update.library; state = next
    }
    func setForeground(_ active: Bool) {
        foreground = active
        if active { refresh() }
        else { stopScan() }
    }
    func refresh(force: Bool = false) {
        guard foreground, !busy, connected, let repository else { return }
        let id = UUID(), control = ImportControl()
        operation = id; self.control = control; busy = true; progressText = "正在检查记录…"
        scanTask = Task {
            defer { if operation == id { busy = false; self.control = nil; progressText = "" } }
            do {
                let update = try await repository.refresh(force: force, control: control) { [weak self] done, total in
                    Task { @MainActor in
                        guard let self, self.operation == id else { return }
                        self.progressText = "正在检查记录 \(done)/\(total)"
                    }
                }
                guard operation == id else { return }
                apply(update, preservingReading: true)
            } catch is CancellationError { }
            catch { if operation == id { self.error = error.localizedDescription } }
        }
    }
    private func stopScan() {
        control?.cancel(); scanTask?.cancel(); operation = nil
        busy = false; progressText = ""
    }
    func picked(_ url: URL) {
        if connected { pendingFolder = url; confirmingReplacement = true }
        else { connect(url) }
    }
    func replaceFolder() {
        guard let folder = pendingFolder else { return }
        pendingFolder = nil; connect(folder)
    }
    private func connect(_ url: URL) {
        guard let repository else { return }
        stopScan(); positionTask?.cancel()
        let id = UUID(), control = ImportControl()
        self.control = control; operation = id; busy = true; progressText = "正在打开记录文件夹…"
        scanTask = Task {
            do {
                let update = try await repository.connect(to: url, control: control)
                guard operation == id else { return }
                selectedMediaID = nil; phonePath = []; navigation = nil; searchResults = []
                apply(update)
                busy = false; self.control = nil; progressText = ""
                refresh(force: true)
            } catch {
                guard operation == id else { return }
                busy = false; self.control = nil; progressText = ""
                if !(error is CancellationError) { self.error = error.localizedDescription }
            }
        }
    }
    func reset() {
        guard let repository else { return }
        stopScan(); positionTask?.cancel()
        let id = UUID(); operation = id; busy = true
        Task {
            defer { if operation == id { busy = false } }
            do {
                let update = try await repository.reset()
                guard operation == id else { return }
                apply(update); selectedMediaID = nil; phonePath = []; navigation = nil; searchResults = []
                showingSettings = false
            } catch { self.error = error.localizedDescription }
        }
    }
    func setMode(_ mode: ReadingMode) {
        state.mode = mode
        guard let repository else { return }
        Task { do { try await repository.setMode(mode) } catch { self.error = error.localizedDescription } }
    }
    func remember(row: TranscriptRow, mediaID: String, sourceID: String?) {
        guard let repository, let sourceID, sourceID == state.sourceID,
              library.race(mediaID)?.rows.contains(where: { $0.id == row.id }) == true else { return }
        let position = ReadingPosition(rowID: row.id, timeMs: row.startMs)
        state.positions[mediaID] = position
        positionTask?.cancel()
        positionTask = Task {
            do {
                try await Task.sleep(for: .milliseconds(250))
                try Task.checkCancellation()
                try await repository.savePosition(position, mediaID: mediaID, sourceID: sourceID)
            } catch is CancellationError { }
            catch { self.error = error.localizedDescription }
        }
    }
    func flushPosition(row: TranscriptRow, mediaID: String, sourceID: String?) {
        positionTask?.cancel()
        guard let repository, let sourceID, sourceID == state.sourceID,
              library.race(mediaID)?.rows.contains(where: { $0.id == row.id }) == true else { return }
        let position = ReadingPosition(rowID: row.id, timeMs: row.startMs)
        state.positions[mediaID] = position
        Task { do { try await repository.savePosition(position, mediaID: mediaID, sourceID: sourceID) } catch { self.error = error.localizedDescription } }
    }
    func open(_ mediaID: String, rowID: String? = nil, notice: String? = nil) {
        navigation = NavigationRequest(mediaID: mediaID, rowID: rowID, notice: notice)
        selectedMediaID = mediaID
        if phonePath.last != mediaID { phonePath = [mediaID] }
    }
    func search(_ query: String) async {
        searchGeneration += 1
        let generation = searchGeneration
        let snapshot = library
        let results = await Task.detached(priority: .userInitiated) { snapshot.search(query) }.value
        guard !Task.isCancelled, generation == searchGeneration else { return }
        searchResults = results
    }
}
