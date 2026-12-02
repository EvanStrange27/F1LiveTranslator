import SwiftUI
import ReaderCore

struct LibraryView: View {
    @EnvironmentObject private var model: ReaderModel
    @State private var query = ""
    var body: some View {
        Group {
            if model.booting {
                ProgressView("正在打开本机档案…").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if !model.connected {
                ContentUnavailableView {
                    Label("随时重读比赛", systemImage: "text.book.closed")
                } description: {
                    Text("选择 iCloud 云盘中电脑端使用的 F1LiveTranslator 记录文件夹。已保存的双语内容可在这里离线阅读。")
                } actions: {
                    Button("选择记录文件夹", systemImage: "folder.badge.plus") { model.showingPicker = true }
                        .buttonStyle(.borderedProminent).accessibilityIdentifier("chooseArchiveFolder")
                }
            } else {
                List {
                    Section { SyncStatusView() }
                    if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        ForEach(model.library.media) { race in
                            Button { model.open(race.id) } label: { RaceSummaryView(race: race) }
                                .buttonStyle(.plain)
                                .accessibilityIdentifier("race-\(race.id)")
                                .listRowBackground(model.selectedMediaID == race.id && UIDevice.current.userInterfaceIdiom == .pad ? Color.accentColor.opacity(0.08) : Color(uiColor: .secondarySystemGroupedBackground))
                        }
                    } else {
                        ForEach(model.searchResults) { group in
                            Section {
                                Button { model.open(group.raceID) } label: {
                                    Label(group.title, systemImage: "text.book.closed").font(.headline).foregroundStyle(.primary)
                                }
                                ForEach(group.rows) { row in
                                    Button { model.open(group.raceID, rowID: row.id) } label: { SearchResultRow(row: row, query: query) }
                                        .buttonStyle(.plain)
                                }
                            }
                        }
                        if model.searchResults.isEmpty { Text("没有匹配的标题或中英文记录。").foregroundStyle(.secondary) }
                    }
                    if model.library.media.isEmpty {
                        ContentUnavailableView("还没有可阅读的记录", systemImage: "text.page", description: Text(model.busy ? "正在读取已发现的记录。" : "电脑端保存的记录到达此目录后，会显示在这里。"))
                            .listRowBackground(Color.clear)
                    }
                }
                .listStyle(.insetGrouped)
                .searchable(text: $query, prompt: "搜索比赛、英文或中文")
                .task(id: query + String(model.library.media.reduce(0) { $0 + $1.rows.count })) { await model.search(query) }
                .onChange(of: model.library) { _, _ in Task { await model.search(query) } }
                .refreshable { model.refresh(force: true) }
            }
        }
        .navigationTitle("比赛档案")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("设置", systemImage: "gearshape") { model.showingSettings = true }.accessibilityIdentifier("readerSettings")
            }
        }
    }
}

struct RaceSummaryView: View {
    let race: RaceRecord
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(race.title).font(.headline).foregroundStyle(.primary).fixedSize(horizontal: false, vertical: true)
            Text("\(race.total) 条原文 · \(race.translated) 条译文就绪").font(.subheadline).foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline) {
                if race.progress.count == 1, let progress = race.progress.first {
                    Label(ReaderTime.string(progress.positionMs), systemImage: "play.rectangle").monospacedDigit()
                } else if race.progress.count > 1 {
                    Label("\(race.progress.count) 个视频进度", systemImage: "point.3.connected.trianglepath.dotted")
                } else { Text("\(race.visits) 次观看记录") }
                Spacer(minLength: 8)
                if !race.flags.isEmpty { Label("\(race.flags.count)", systemImage: "flag.fill") }
            }.font(.caption).foregroundStyle(.secondary)
        }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 8).contentShape(Rectangle())
    }
}

struct SearchResultRow: View {
    let row: TranscriptRow
    let query: String
    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(ReaderTime.string(row.startMs)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            if !row.en.isEmpty { Text(context(row.en)).font(.subheadline).foregroundStyle(.primary) }
            if !row.zh.isEmpty { Text(context(row.zh)).font(.subheadline).foregroundStyle(.primary) }
        }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 4).contentShape(Rectangle())
    }
    private func context(_ text: String) -> String {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let range = text.range(of: term, options: .caseInsensitive), !term.isEmpty else {
            return text.count > 120 ? String(text.prefix(120)) + "…" : text
        }
        let start = text.index(range.lowerBound, offsetBy: -32, limitedBy: text.startIndex) ?? text.startIndex
        let end = text.index(range.upperBound, offsetBy: 88, limitedBy: text.endIndex) ?? text.endIndex
        return (start == text.startIndex ? "" : "…") + text[start..<end] + (end == text.endIndex ? "" : "…")
    }
}

struct SyncStatusView: View {
    @EnvironmentObject private var model: ReaderModel
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            if model.busy { ProgressView().controlSize(.small) }
            else { Image(systemName: model.state.issues.isEmpty ? "checkmark.icloud" : "icloud.slash").foregroundStyle(.secondary) }
            VStack(alignment: .leading, spacing: 4) {
                if model.busy { Text(model.progressText) }
                else if !model.state.issues.isEmpty { Text("已有本机副本可阅读") }
                else if let date = model.state.lastChecked { Text("最近检查 \(date.formatted(date: .omitted, time: .shortened))") }
                else { Text("已连接记录文件夹") }
                if !model.state.issues.isEmpty {
                    Button("查看读取问题（\(model.state.issues.count)）") { model.showingSettings = true }
                } else { Text("源记录只读 · 支持离线阅读").foregroundStyle(.secondary) }
            }.font(.caption)
            Spacer(minLength: 0)
        }.accessibilityElement(children: .contain)
    }
}
