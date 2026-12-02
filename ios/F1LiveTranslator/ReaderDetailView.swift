import SwiftUI
import ReaderCore

struct ReaderDetailView: View {
    @EnvironmentObject private var model: ReaderModel
    let mediaID: String
    var body: some View {
        if let race = model.library.race(mediaID) {
            RaceReaderView(race: race)
        } else { ContentUnavailableView("暂无本场记录", systemImage: "text.page") }
    }
}

private struct RaceReaderView: View {
    @EnvironmentObject private var model: ReaderModel
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    let race: RaceRecord
    @State private var rowID: String?
    @State private var anchorTime: Int64 = 0
    @State private var initialized = false
    @State private var notice: String?
    @State private var showingSearch = false
    @State private var showingFlags = false
    @State private var choosingProgress = false
    @State private var readingSourceID: String?
    @State private var showingOptions = false

    var body: some View {
        VStack(spacing: 0) {
            if let notice {
                HStack(alignment: .top) {
                    Text(notice).font(.caption)
                    Spacer(minLength: 8)
                    Button("关闭提示", systemImage: "xmark") { self.notice = nil }.labelStyle(.iconOnly)
                }.padding(12).background(.quaternary)
            }
            if race.rows.isEmpty {
                ContentUnavailableView("还没有已保存的字幕", systemImage: "text.page", description: Text("已到达的比赛资料会保留，后续字幕将在检查更新后显示。"))
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(race.rows) { row in
                            TranscriptCard(row: row, mode: model.state.mode)
                                .padding(.horizontal, 16)
                                .id(row.id)
                                .accessibilityIdentifier("caption-\(row.id)")
                        }
                    }
                    .scrollTargetLayout()
                    .frame(maxWidth: 820)
                    .frame(maxWidth: .infinity, alignment: .center)
                }
                .scrollPosition(id: $rowID, anchor: .top)
                .accessibilityIdentifier("transcriptScroll")
                .onChange(of: rowID) { _, id in
                    guard initialized, let row = race.rows.first(where: { $0.id == id }) else { return }
                    anchorTime = row.startMs
                    model.remember(row: row, mediaID: race.id, sourceID: readingSourceID)
                }
            }
        }
        .navigationTitle(race.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: dynamicTypeSize.isAccessibilitySize ? .bottomBar : .topBarTrailing) {
                Button("场内搜索", systemImage: "magnifyingglass") { showingSearch = true }.accessibilityIdentifier("searchWithinRace")
                Button("时刻标记", systemImage: "flag") { showingFlags = true }.accessibilityIdentifier("savedFlags")
                Button("阅读选项", systemImage: "ellipsis.circle") { showingOptions = true }
                    .accessibilityIdentifier("readingOptions")
                    .confirmationDialog("阅读选项", isPresented: $showingOptions, titleVisibility: .visible) {
                        ForEach(ReadingMode.allCases, id: \.self) { mode in Button(mode.title) { model.setMode(mode) } }
                        Button("从头阅读") { position(RowDestination(rowID: race.rows.first?.id, notice: nil)) }
                        Button("检查更新") { model.refresh(force: true) }.disabled(model.busy)
                        Button("设置") { model.showingSettings = true }.accessibilityIdentifier("readingSettings")
                        Button("取消", role: .cancel) {}
                    }
            }
        }
        .task { readingSourceID = model.state.sourceID; initialPosition() }
        .onChange(of: model.navigation) { _, navigation in
            guard let navigation, navigation.mediaID == race.id else { return }
            if let row = navigation.rowID { position(RowDestination(rowID: row, notice: navigation.notice)) }
            else { initialPosition() }
        }
        .onChange(of: race.rows.map(\.id)) { _, _ in
            guard initialized else { return }
            if let rowID {
                if !race.rows.contains(where: { $0.id == rowID }) { position(ReaderNavigation.nearest(in: race, timeMs: anchorTime)) }
            } else { initialPosition() }
        }
        .onChange(of: scenePhase) { _, phase in if phase != .active { flushPosition() } }
        .onDisappear { flushPosition() }
        .sheet(isPresented: $showingSearch) {
            RaceSearchView(race: race) { row in
                showingSearch = false
                model.open(race.id, rowID: row.id)
            }
        }
        .sheet(isPresented: $showingFlags) {
            FlagListView(race: race) { flag in
                showingFlags = false
                let destination = ReaderNavigation.flag(flag, in: race)
                model.open(race.id, rowID: destination.rowID, notice: destination.notice)
                if destination.rowID == nil { notice = destination.notice }
            }
        }
        .sheet(isPresented: $choosingProgress) {
            NavigationStack {
                List {
                    Section {
                        ForEach(race.progress) { progress in
                            Button {
                                position(ReaderNavigation.nearest(in: race, timeMs: progress.positionMs))
                                choosingProgress = false
                            } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(ReaderTime.string(progress.positionMs)).font(.headline.monospacedDigit())
                                    Text("设备 \(progress.deviceId.prefix(8)) · \(displayDate(progress.createdAt))").font(.caption).foregroundStyle(.secondary)
                                }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4).contentShape(Rectangle())
                            }.accessibilityIdentifier("progress-\(progress.id)")
                        }
                    } header: { Text("选择首次阅读的起点") }
                    footer: { Text("这些是电脑端保存的视频进度。选择起点只影响本机阅读。") }
                    Button("从首条记录开始") {
                        position(RowDestination(rowID: race.rows.first?.id, notice: nil)); choosingProgress = false
                    }.accessibilityIdentifier("readFromBeginning")
                }.navigationTitle("多个视频进度").navigationBarTitleDisplayMode(.inline)
            }.interactiveDismissDisabled()
        }
    }
    private func position(_ destination: RowDestination) {
        rowID = destination.rowID; notice = destination.notice; initialized = true
        if let row = race.rows.first(where: { $0.id == rowID }) {
            anchorTime = row.startMs; model.remember(row: row, mediaID: race.id, sourceID: readingSourceID)
        }
    }
    private func initialPosition() {
        let explicit = model.navigation?.mediaID == race.id ? model.navigation?.rowID : nil
        switch ReaderNavigation.initial(in: race, local: model.state.positions[race.id], explicitRowID: explicit) {
        case .row(let destination): position(destination)
        case .chooseProgress: initialized = false; choosingProgress = true
        }
    }
    private func flushPosition() {
        guard initialized, let row = race.rows.first(where: { $0.id == rowID }) else { return }
        model.flushPosition(row: row, mediaID: race.id, sourceID: readingSourceID)
    }
}

private struct TranscriptCard: View {
    let row: TranscriptRow
    let mode: ReadingMode
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(ReaderTime.string(row.startMs)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                .accessibilityLabel("视频时间 \(ReaderTime.string(row.startMs))")
            if mode != .chinese || !row.hasTranslation {
                if row.en.isEmpty { Text("未保存关联英文").font(.subheadline).foregroundStyle(.secondary) }
                else { Text(row.en).font(.body).foregroundStyle(mode == .bilingual ? .secondary : .primary).fixedSize(horizontal: false, vertical: true) }
            }
            if mode != .english {
                if row.hasTranslation { RichCaption(text: row.zh, runs: row.runs).font(.body).fixedSize(horizontal: false, vertical: true) }
                else { Text("暂无已保存译文").font(.caption).foregroundStyle(.secondary) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 18)
        .overlay(alignment: .bottom) { Divider() }
        .accessibilityElement(children: .combine)
    }
}

private struct RichCaption: View {
    @Environment(\.colorScheme) private var colorScheme
    let text: String
    let runs: [TextRun]
    var body: some View { Text(attributed) }
    private var attributed: AttributedString {
        guard !runs.isEmpty else { return AttributedString(text) }
        var result = AttributedString()
        for (index, run) in runs.enumerated() {
            var value = run.text
            if let driver = run.driver {
                let next = index + 1 < runs.count ? runs[index + 1].text : ""
                if !next.hasPrefix("(\(driver.number))") && !next.hasPrefix("（\(driver.number)）") { value += "(\(driver.number))" }
            }
            var part = AttributedString(value)
            if let driver = run.driver { part.foregroundColor = readableColor(driver.color) }
            result.append(part)
        }
        return result
    }
    private func readableColor(_ hex: String) -> Color {
        guard let rgb = UInt32(hex.dropFirst(), radix: 16) else { return .primary }
        var r = Double((rgb >> 16) & 255) / 255, g = Double((rgb >> 8) & 255) / 255, b = Double(rgb & 255) / 255
        let brightness = 0.2126 * r + 0.7152 * g + 0.0722 * b
        if colorScheme == .light && brightness > 0.48 { let scale = 0.48 / brightness; r *= scale; g *= scale; b *= scale }
        if colorScheme == .dark && brightness < 0.3 { r = 0.3 + r * 0.7; g = 0.3 + g * 0.7; b = 0.3 + b * 0.7 }
        return Color(red: r, green: g, blue: b)
    }
}

private struct RaceSearchView: View {
    @Environment(\.dismiss) private var dismiss
    let race: RaceRecord
    let onSelect: (TranscriptRow) -> Void
    @State private var query = ""
    private var results: [TranscriptRow] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return term.isEmpty ? [] : race.rows.filter { $0.matches(term) }
    }
    var body: some View {
        NavigationStack {
            List {
                ForEach(results) { row in Button { dismiss(); onSelect(row) } label: { SearchResultRow(row: row, query: query) }.buttonStyle(.plain) }
                if !query.isEmpty && results.isEmpty { Text("没有匹配的中英文记录。").foregroundStyle(.secondary) }
            }
            .searchable(text: $query, prompt: "查找本场中英文记录")
            .navigationTitle("场内搜索").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
    }
}

private struct FlagListView: View {
    @Environment(\.dismiss) private var dismiss
    let race: RaceRecord
    let onSelect: (ArchiveFlag) -> Void
    var body: some View {
        NavigationStack {
            List {
                ForEach(race.flags) { flag in
                    Button { dismiss(); onSelect(flag) } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            Label(ReaderTime.string(flag.positionMs), systemImage: "flag.fill").font(.headline.monospacedDigit())
                            if !flag.en.isEmpty { Text(flag.en).font(.subheadline).foregroundStyle(.secondary) }
                            if !flag.zh.isEmpty { Text(flag.zh).foregroundStyle(.primary) }
                        }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6).contentShape(Rectangle())
                    }.accessibilityIdentifier("flag-\(flag.id)")
                }
                if race.flags.isEmpty { ContentUnavailableView("没有已保存的标记", systemImage: "flag") }
            }
            .navigationTitle("时刻标记").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
        }
    }
}

private func displayDate(_ text: String) -> String {
    let parser = ISO8601DateFormatter(); parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return parser.date(from: text)?.formatted(date: .abbreviated, time: .shortened) ?? text
}
