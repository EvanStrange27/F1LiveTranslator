import SwiftUI
import ReaderCore
import UniformTypeIdentifiers

@main
struct F1LiveTranslatorApp: App {
    @StateObject private var model = ReaderModel()
    var body: some Scene {
        WindowGroup { ReaderRootView().environmentObject(model).tint(Color(red: 0.84, green: 0.10, blue: 0.14)) }
    }
}

struct ReaderRootView: View {
    @EnvironmentObject private var model: ReaderModel
    @Environment(\.scenePhase) private var scenePhase
    @State private var compactColumn: NavigationSplitViewColumn = .sidebar
    @State private var columnVisibility: NavigationSplitViewVisibility = .all
    @State private var pickedDirectory: URL?
    private let timer = Timer.publish(every: 60, on: .main, in: .common).autoconnect()

    var body: some View {
        Group {
            if UIDevice.current.userInterfaceIdiom == .pad {
                NavigationSplitView(columnVisibility: $columnVisibility, preferredCompactColumn: $compactColumn) {
                    LibraryView().navigationSplitViewColumnWidth(min: 280, ideal: 330, max: 420)
                } detail: {
                    if let id = model.selectedMediaID {
                        ReaderDetailView(mediaID: id).id(id)
                    } else {
                        ContentUnavailableView("选择一场比赛", systemImage: "text.book.closed", description: Text("从左侧打开已保存的双语档案。"))
                    }
                }
                .navigationSplitViewStyle(.balanced)
                .onChange(of: model.selectedMediaID) { _, id in
                    compactColumn = id == nil ? .sidebar : .detail
                    if id == nil { columnVisibility = .all }
                }
            } else {
                NavigationStack(path: $model.phonePath) {
                    LibraryView().navigationDestination(for: String.self) { id in ReaderDetailView(mediaID: id).id(id) }
                }
            }
        }
        .task { await model.boot() }
        .onChange(of: scenePhase) { _, phase in model.setForeground(phase == .active) }
        .onReceive(timer) { _ in if scenePhase == .active { model.refresh() } }
        .sheet(isPresented: $model.showingSettings) { SettingsView() }
        .sheet(isPresented: $model.showingPicker, onDismiss: {
            guard let directory = pickedDirectory else { return }
            pickedDirectory = nil
            model.picked(directory)
        }) {
            DirectoryPicker { directory in
                pickedDirectory = directory
                model.showingPicker = false
            }
        }
        .confirmationDialog("更换记录文件夹？", isPresented: $model.confirmingReplacement, titleVisibility: .visible) {
            Button("更换并重建本机档案", role: .destructive) { model.replaceFolder() }
            Button("取消", role: .cancel) { model.pendingFolder = nil }
        } message: { Text("当前本机档案和阅读位置将清除。iCloud 中的源文件保持不变。") }
        .alert("暂时无法完成", isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })) {
            Button("好", role: .cancel) { model.error = nil }
        } message: { Text(model.error ?? "") }
    }
}

struct DirectoryPicker: UIViewControllerRepresentable {
    let onSelect: (URL?) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(onSelect: onSelect) }
    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
        picker.allowsMultipleSelection = false; picker.delegate = context.coordinator
        return picker
    }
    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
    final class Coordinator: NSObject, UIDocumentPickerDelegate {
        let onSelect: (URL?) -> Void
        init(onSelect: @escaping (URL?) -> Void) { self.onSelect = onSelect }
        func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
            onSelect(urls.first)
        }
        func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { onSelect(nil) }
    }
}
