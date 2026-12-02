import Foundation

public enum ReaderError: LocalizedError {
    case message(String)
    public var errorDescription: String? { if case let .message(text) = self { return text }; return nil }
}

public enum ReadingMode: String, Codable, CaseIterable, Sendable {
    case bilingual, chinese, english
    public var title: String {
        switch self { case .bilingual: return "双语"; case .chinese: return "中文"; case .english: return "英文" }
    }
}

public struct DriverSnapshot: Codable, Equatable, Sendable {
    public let id: String
    public let number: Int
    public let nameZh: String
    public let teamName: String
    public let color: String
}
public struct TextRun: Codable, Equatable, Sendable {
    public let text: String
    public let driver: DriverSnapshot?
}
public struct WatchedSource: Codable, Equatable, Sendable {
    public let id: String
    public let sourceCueId: String?
    public let en: String
    public let startMs: Int64
    public let endMs: Int64?
}
public struct TranscriptRow: Codable, Identifiable, Equatable, Sendable {
    public let id: String
    public let en: String
    public let zh: String
    public let startMs: Int64
    public let endMs: Int64?
    public let status: String
    public let natural: Bool
    public let runs: [TextRun]
    public let sources: [WatchedSource]
    public let timingSource: String
    public var hasTranslation: Bool { !zh.isEmpty }
    public func matches(_ query: String) -> Bool {
        (en + " " + zh).lowercased().contains(query.lowercased())
    }
}
public struct VideoProgress: Codable, Identifiable, Equatable, Sendable {
    public let id: String
    public let deviceId: String
    public let createdAt: String
    public let positionMs: Int64
}
public struct ArchiveFlag: Codable, Identifiable, Equatable, Sendable {
    public let id: String
    public let positionMs: Int64
    public let en: String
    public let zh: String
    public let enCueId: String?
    public let zhCueId: String?
}
public struct RaceRecord: Codable, Identifiable, Equatable, Sendable {
    public let id: String
    public let title: String
    public let updatedAt: String
    public let total: Int
    public let translated: Int
    public let visits: Int
    public let progress: [VideoProgress]
    public let flags: [ArchiveFlag]
    public let rows: [TranscriptRow]
}
public struct ReaderLibrary: Codable, Equatable, Sendable {
    public let media: [RaceRecord]
    public static let empty = ReaderLibrary(media: [])
    public func race(_ id: String) -> RaceRecord? { media.first { $0.id == id } }
    public func search(_ query: String) -> [SearchGroup] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !term.isEmpty else { return [] }
        return media.compactMap { race in
            let rows = race.rows.filter { $0.matches(term) }
            guard race.title.lowercased().contains(term) || !rows.isEmpty else { return nil }
            return SearchGroup(raceID: race.id, title: race.title, rows: rows)
        }
    }
}
public struct SearchGroup: Identifiable, Sendable {
    public let raceID: String
    public let title: String
    public let rows: [TranscriptRow]
    public var id: String { raceID }
}
public struct ReadingPosition: Codable, Equatable, Sendable {
    public let rowID: String
    public let timeMs: Int64
    public init(rowID: String, timeMs: Int64) { self.rowID = rowID; self.timeMs = timeMs }
}
public struct RowDestination: Equatable, Sendable {
    public let rowID: String?
    public let notice: String?
    public init(rowID: String?, notice: String?) { self.rowID = rowID; self.notice = notice }
}
public enum InitialReadingDestination: Equatable, Sendable {
    case row(RowDestination)
    case chooseProgress([VideoProgress])
}
public enum ReaderNavigation {
    public static func nearest(in race: RaceRecord, timeMs: Int64) -> RowDestination {
        if let row = race.rows.first(where: { $0.startMs <= timeMs && ($0.endMs ?? $0.startMs) >= timeMs }) {
            return RowDestination(rowID: row.id, notice: nil)
        }
        let row = race.rows.min { abs($0.startMs - timeMs) < abs($1.startMs - timeMs) }
        return RowDestination(rowID: row?.id, notice: row == nil ? "本场还没有已保存的字幕。" : "该时刻没有已保存的字幕，已定位到邻近记录。")
    }
    public static func flag(_ flag: ArchiveFlag, in race: RaceRecord) -> RowDestination {
        if let id = flag.zhCueId, let row = race.rows.first(where: { $0.id == id }) {
            return RowDestination(rowID: row.id, notice: nil)
        }
        if let id = flag.enCueId, let row = race.rows.first(where: { $0.id == id || $0.sources.contains(where: { $0.id == id }) }) {
            return RowDestination(rowID: row.id, notice: nil)
        }
        return nearest(in: race, timeMs: flag.positionMs)
    }
    public static func initial(in race: RaceRecord, local: ReadingPosition?, explicitRowID: String? = nil) -> InitialReadingDestination {
        if let id = explicitRowID, race.rows.contains(where: { $0.id == id }) { return .row(RowDestination(rowID: id, notice: nil)) }
        if let local {
            if race.rows.contains(where: { $0.id == local.rowID }) { return .row(RowDestination(rowID: local.rowID, notice: nil)) }
            return .row(nearest(in: race, timeMs: local.timeMs))
        }
        if race.progress.count > 1 { return .chooseProgress(race.progress) }
        if let progress = race.progress.first { return .row(nearest(in: race, timeMs: progress.positionMs)) }
        return .row(RowDestination(rowID: race.rows.first?.id, notice: nil))
    }
}

public struct LocalReaderState: Codable, Sendable {
    public var sourceID: String?
    public var bookmark: Data?
    public var sourceName: String?
    public var mode: ReadingMode = .bilingual
    public var positions: [String: ReadingPosition] = [:]
    public var lastChecked: Date?
    public var issues: [String] = []
    public init() {}
}
public struct ReaderUpdate: Sendable {
    public let library: ReaderLibrary
    public let state: LocalReaderState
}
public enum ReaderTime {
    public static func string(_ ms: Int64) -> String {
        let seconds = max(0, ms) / 1000
        return String(format: "%02lld:%02lld:%02lld", seconds / 3600, seconds / 60 % 60, seconds % 60)
    }
}
