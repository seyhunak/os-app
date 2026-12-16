import ExpoModulesCore

/// What Siri and Shortcuts asked for while the app's JavaScript may not be running. The actions
/// (native/OSIntents.swift) run in the app's own process, so the app's own defaults hold it until
/// the app takes it, and it's removed as it's taken.
public enum OSInbox {
  static let changed = Notification.Name("OSInboxChanged")
  private static let updatesKey = "os.inbox.updates"
  private static let briefKey = "os.inbox.brief"
  private static let lock = NSLock()

  /// Keeps an update for the ledger, with the moment it was said.
  public static func add(update text: String) {
    lock.withLock {
      let defaults = UserDefaults.standard
      var updates = defaults.array(forKey: updatesKey) as? [[String: String]] ?? []
      // With milliseconds and in UTC, as JavaScript writes dates, since the ledger compares them as text.
      let at = Date().formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
      updates.append(["text": text, "at": at])
      defaults.set(updates, forKey: updatesKey)
    }
    NotificationCenter.default.post(name: changed, object: nil)
  }

  public static func askForBrief() {
    lock.withLock { UserDefaults.standard.set(true, forKey: briefKey) }
    NotificationCenter.default.post(name: changed, object: nil)
  }

  static func take() -> [String: Any] {
    lock.withLock {
      let defaults = UserDefaults.standard
      let updates = defaults.array(forKey: updatesKey) as? [[String: String]] ?? []
      let brief = defaults.bool(forKey: briefKey)
      defaults.removeObject(forKey: updatesKey)
      defaults.removeObject(forKey: briefKey)
      return ["updates": updates, "brief": brief]
    }
  }
}

public final class OSInboxModule: Module {
  private var observer: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("OSInbox")
    Events("onChange")

    Function("take") { OSInbox.take() }

    OnStartObserving { [weak self] in
      self?.observer = NotificationCenter.default.addObserver(forName: OSInbox.changed, object: nil, queue: .main) { _ in
        self?.sendEvent("onChange", [:])
      }
    }
    OnStopObserving {
      if let observer = self.observer { NotificationCenter.default.removeObserver(observer) }
      self.observer = nil
    }
  }
}
