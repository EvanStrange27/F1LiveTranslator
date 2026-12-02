import Foundation
import SQLite3

private let sqliteTransient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

final class SQLiteStore {
    private var db: OpaquePointer?

    init(url: URL) throws {
        guard sqlite3_open_v2(url.path, &db, SQLITE_OPEN_CREATE | SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK else {
            if let db { sqlite3_close(db) }; db = nil
            throw ReaderError.message("无法打开本机档案。")
        }
        do {
            try execute("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;")
            let version = try query("PRAGMA user_version").first?.first ?? "0"
            guard version == "0" || version == "1" else { throw ReaderError.message("本机档案由更新版本创建，请更新 App。") }
            try execute("""
                CREATE TABLE IF NOT EXISTS items (
                    ordinal INTEGER PRIMARY KEY AUTOINCREMENT, domain TEXT NOT NULL,
                    id TEXT NOT NULL, body TEXT NOT NULL, digest TEXT NOT NULL,
                    verified INTEGER NOT NULL DEFAULT 0, UNIQUE(domain,id));
                CREATE INDEX IF NOT EXISTS item_domain ON items(domain,ordinal);
                CREATE TABLE IF NOT EXISTS receipts(path TEXT PRIMARY KEY,size INTEGER NOT NULL,mtime TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
                PRAGMA user_version=1;
                """)
        } catch { sqlite3_close(db); db = nil; throw error }
    }
    deinit { sqlite3_close(db) }

    func execute(_ sql: String) throws {
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw failure() }
    }
    private func failure() -> ReaderError { .message("本机数据库操作失败：" + String(cString: sqlite3_errmsg(db))) }
    private func prepare(_ sql: String, _ values: [String]) throws -> OpaquePointer {
        var statement: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &statement, nil) == SQLITE_OK, let statement else { throw failure() }
        for (index, value) in values.enumerated() {
            let status = value.withCString { sqlite3_bind_text(statement, Int32(index + 1), $0, -1, sqliteTransient) }
            if status != SQLITE_OK { sqlite3_finalize(statement); throw failure() }
        }
        return statement
    }
    func run(_ sql: String, _ values: [String] = []) throws {
        let statement = try prepare(sql, values); defer { sqlite3_finalize(statement) }
        guard sqlite3_step(statement) == SQLITE_DONE else { throw failure() }
    }
    func query(_ sql: String, _ values: [String] = []) throws -> [[String]] {
        let statement = try prepare(sql, values); defer { sqlite3_finalize(statement) }
        var rows: [[String]] = []
        while true {
            let result = sqlite3_step(statement)
            if result == SQLITE_DONE { return rows }
            guard result == SQLITE_ROW else { throw failure() }
            rows.append((0..<sqlite3_column_count(statement)).map { column in
                guard let text = sqlite3_column_text(statement, column) else { return "" }
                // Explicit byte length preserves embedded NULs in imported JSON.
                let count = Int(sqlite3_column_bytes(statement, column))
                return String(decoding: UnsafeBufferPointer(start: text, count: count), as: UTF8.self)
            })
        }
    }
    func transaction<T>(_ body: () throws -> T) throws -> T {
        try execute("BEGIN IMMEDIATE")
        do { let result = try body(); try execute("COMMIT"); return result }
        catch { try? execute("ROLLBACK"); throw error }
    }
    func ingest(_ items: [PreparedItem], receipt: SourceFile?) throws -> Int {
        try transaction {
            var changes = 0
            for item in items {
                if let old = try query("SELECT digest,verified FROM items WHERE domain=? AND id=?", [item.domain, item.id]).first {
                    if item.domain == "sources" {
                        if item.verified && old[1] == "0" {
                            try run("UPDATE items SET body=?,digest=?,verified=1 WHERE domain=? AND id=?", [item.body, item.digest, item.domain, item.id]); changes += 1
                        }
                    } else if old[0] != item.digest { throw ReaderError.message("记录 ID 冲突，已保留原记录。") }
                    continue
                }
                try run("INSERT INTO items(domain,id,body,digest,verified) VALUES(?,?,?,?,?)", [item.domain, item.id, item.body, item.digest, item.verified ? "1" : "0"])
                changes += 1
            }
            if let receipt {
                try run("INSERT INTO receipts VALUES(?,?,?) ON CONFLICT(path) DO UPDATE SET size=excluded.size,mtime=excluded.mtime", [receipt.relativePath, String(receipt.size), String(receipt.modified)])
            }
            return changes
        }
    }
    func hasReceipt(_ file: SourceFile) throws -> Bool {
        guard let row = try query("SELECT size,mtime FROM receipts WHERE path=?", [file.relativePath]).first else { return false }
        return Int64(row[0]) == file.size && Double(row[1]) == file.modified
    }
    func projectionInput() throws -> String {
        let groups = try ["records", "annotations", "sources"].map { domain in
            let bodies = try query("SELECT body FROM items WHERE domain=? ORDER BY ordinal", [domain]).map { $0[0] }
            return "\"\(domain)\":[" + bodies.joined(separator: ",") + "]"
        }
        return "{" + groups.joined(separator: ",") + "}"
    }
    func state() throws -> LocalReaderState {
        guard let value = try query("SELECT value FROM metadata WHERE key='state'").first?.first else { return LocalReaderState() }
        return try JSONDecoder().decode(LocalReaderState.self, from: Data(value.utf8))
    }
    func save(_ state: LocalReaderState) throws {
        let text = String(decoding: try JSONEncoder().encode(state), as: UTF8.self)
        try run("INSERT INTO metadata VALUES('state',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [text])
    }
    func replaceLibrary(state: LocalReaderState) throws {
        try transaction { try execute("DELETE FROM items; DELETE FROM receipts;"); try save(state) }
        try execute("PRAGMA wal_checkpoint(TRUNCATE)")
    }
}
