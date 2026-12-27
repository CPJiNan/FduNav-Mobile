import ExpoModulesCore
import WebKit

@_silgen_name("FduNavStart")
private func startNode(_ script: UnsafePointer<CChar>, _ config: UnsafePointer<CChar>)

public class FduNavModule: Module {
    private static var started = false
    private static let lock = NSLock()

    public func definition() -> ModuleDefinition {
        Name("FduNav")
        AsyncFunction("start") { (input: String) throws -> String in
            Self.lock.lock()
            defer { Self.lock.unlock() }
            let manager = FileManager.default
            var home = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("FduNav")
            try manager.createDirectory(at: home, withIntermediateDirectories: true)
            var flags = URLResourceValues()
            flags.isExcludedFromBackup = true
            try home.setResourceValues(flags)
            let ready = home.appendingPathComponent("ready")
            if !Self.started {
                try? manager.removeItem(at: ready)
                guard let script = Bundle.main.path(forResource: "runtime", ofType: "cjs"),
                      var settings = try JSONSerialization.jsonObject(with: Data(input.utf8)) as? [String:Any] else {
                    throw CocoaError(.fileReadUnknown)
                }
                let config = home.appendingPathComponent("config")
                settings["home"] = home.path
                settings["ready"] = ready.path
                try JSONSerialization.data(withJSONObject: settings).write(to: config, options: .atomic)
                let worker = Thread {
                    script.withCString { s in config.path.withCString { c in startNode(s,c) } }
                }
                worker.stackSize = 8388608
                worker.start()
                Self.started = true
            }
            for _ in 0..<600 {
                if manager.fileExists(atPath: ready.path) { break }
                Thread.sleep(forTimeInterval: 0.05)
            }
            return try String(contentsOf: ready,encoding:.utf8)
        }
        AsyncFunction("saveFile") { (data: [String:String]) throws -> Bool in
            guard let path = data["path"], let name = data["name"], let uri = data["folder"],
                  let folder = URL(string: uri), folder.isFileURL else {
                throw CocoaError(.fileWriteInvalidFileName)
            }
            let access = folder.startAccessingSecurityScopedResource()
            defer { if access { folder.stopAccessingSecurityScopedResource() } }
            do {
                try FileManager.default.copyItem(at: URL(fileURLWithPath: path), to: folder.appendingPathComponent(name))
                return true
            } catch CocoaError.fileWriteFileExists {
                return false
            }
        }
        AsyncFunction("seed") { (list: [[String:String]], origins: [String], promise: Promise) in
            DispatchQueue.main.async {
                let store = WKWebsiteDataStore.default().httpCookieStore
                store.getAllCookies { cookies in
                    let cleared = DispatchGroup()
                    for cookie in cookies where Self.school(cookie.domain) || Self.matches(cookie.domain, origins) {
                        cleared.enter()
                        store.delete(cookie) { cleared.leave() }
                    }
                    if !origins.isEmpty {
                        cleared.enter()
                        let data = WKWebsiteDataStore.default()
                        let types = WKWebsiteDataStore.allWebsiteDataTypes()
                        data.fetchDataRecords(ofTypes: types) { records in
                            let targets = records.filter { Self.matches($0.displayName, origins) }
                            data.removeData(ofTypes: types, for: targets) { cleared.leave() }
                        }
                    }
                    cleared.notify(queue: .main) {
                        let seeded = DispatchGroup()
                        for item in list {
                            guard let url = URL(string:item["url"] ?? ""), let value = item["cookie"] else { continue }
                            for cookie in HTTPCookie.cookies(withResponseHeaderFields:["Set-Cookie":value], for:url) {
                                seeded.enter()
                                store.setCookie(cookie) { seeded.leave() }
                            }
                        }
                        seeded.notify(queue:.main) { promise.resolve(true) }
                    }
                }
            }
        }
        AsyncFunction("readCookies") { (origins: [String], promise: Promise) in
            DispatchQueue.main.async {
                WKWebsiteDataStore.default().httpCookieStore.getAllCookies { cookies in
                    let allowed = cookies.filter { origins.isEmpty ? Self.school($0.domain) : Self.matches($0.domain, origins) }
                    promise.resolve(allowed.map { cookie -> [String:Any] in
                        let host = cookie.domain.trimmingCharacters(in:CharacterSet(charactersIn:"."))
                        var result: [String:Any] = ["url":"https://"+host+cookie.path,"domain":cookie.domain,"path":cookie.path,
                                "hostOnly":!cookie.domain.hasPrefix("."),"name":cookie.name,"value":cookie.value,
                                "secure":cookie.isSecure,"httpOnly":cookie.isHTTPOnly]
                        if let expiry = cookie.expiresDate { result["expirationDate"] = expiry.timeIntervalSince1970 }
                        return result
                    })
                }
            }
        }
    }

    private static func school(_ domain:String) -> Bool {
        domain == "fudan.edu.cn" || domain.hasSuffix(".fudan.edu.cn")
    }

    private static func matches(_ domain: String, _ urls: [String]) -> Bool {
        let host = domain.trimmingCharacters(in: CharacterSet(charactersIn: "."))
        return urls.contains {
            guard let target = URL(string: $0)?.host else { return false }
            return target == host || target.hasSuffix("." + host)
        }
    }
}
