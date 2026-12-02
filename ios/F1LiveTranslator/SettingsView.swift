import SwiftUI
import ReaderCore

struct SettingsView: View {
    @EnvironmentObject private var model: ReaderModel
    @Environment(\.dismiss) private var dismiss
    @State private var confirmingReset = false
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("记录文件夹", value: model.state.sourceName ?? "尚未选择")
                    Button(model.connected ? "更换记录文件夹" : "选择记录文件夹", systemImage: "folder") {
                        dismiss()
                        // Present the system picker after this sheet has dismissed.
                        Task { @MainActor in try? await Task.sleep(for: .milliseconds(350)); model.showingPicker = true }
                    }.disabled(model.busy)
                    Button("立即检查更新", systemImage: "arrow.clockwise") { model.refresh(force: true) }
                        .disabled(!model.connected || model.busy)
                    if let date = model.state.lastChecked {
                        LabeledContent("最近检查", value: date.formatted(date: .abbreviated, time: .shortened))
                    }
                    if model.busy { HStack { ProgressView(); Text(model.progressText) } }
                } header: { Text("记录来源") }
                footer: { Text("只读取电脑端已保存的观看记录。打开 App 后检查更新，已读取的内容可离线使用。") }

                Section("阅读") {
                    Picker("显示语言", selection: Binding(get: { model.state.mode }, set: { model.setMode($0) })) {
                        ForEach(ReadingMode.allCases, id: \.self) { mode in Text(mode.title).tag(mode) }
                    }
                    Text("外观与字号跟随系统设置。本机阅读位置不会覆盖电脑端的视频进度。")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                if !model.state.issues.isEmpty {
                    Section("读取问题") {
                        ForEach(Array(model.state.issues.enumerated()), id: \.offset) { _, issue in
                            Text(issue).font(.footnote).foregroundStyle(.secondary)
                        }
                        Text("其他已成功读取的记录仍可使用。稍后刷新，或重新选择记录目录以恢复访问。")
                            .font(.footnote)
                    }
                }
                Section {
                    LabeledContent("本机档案", value: "\(model.library.media.count) 场")
                    Button("仅清除本机数据", role: .destructive) { confirmingReset = true }
                        .accessibilityIdentifier("resetLocalData")
                } header: { Text("本机存储") }
                footer: { Text("清除后将忘记所选目录，移除本机副本和阅读位置。iCloud 中的记录不会被修改或删除。") }
                Section {
                    LabeledContent("阅读器版本", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "—")
                    Link("在 GitHub 查看最新版本", destination: URL(string: "https://github.com/EvanStrange27/F1LiveTranslator/releases/latest")!)
                }
            }
            .navigationTitle("设置").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
            .confirmationDialog("仅清除本机数据？", isPresented: $confirmingReset, titleVisibility: .visible) {
                Button("清除并忘记记录目录", role: .destructive) { model.reset() }
                Button("取消", role: .cancel) {}
            } message: { Text("本机档案和阅读位置将清除，iCloud 源文件保持不变。") }
        }
    }
}
