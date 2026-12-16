import AppIntents
internal import OSInbox

// Siri and Shortcuts actions. iOS finds them only in the app's own target, so plugins/withIntents.js
// copies this file there. Each one leaves a note in OSInbox, and the app does the work.

enum OSIntentError: Error, CustomLocalizedStringResourceConvertible {
  case tooLong

  var localizedStringResource: LocalizedStringResource {
    "Keep updates under 1,000 characters."
  }
}

/// Logs what's been done without opening the app. A shortcut can hand it any text, such as a note's.
struct LogUpdateIntent: AppIntent {
  static let title: LocalizedStringResource = "Log an Update"
  static let description = IntentDescription("Adds what you've done to OS. Your next brief reads it.")

  @Parameter(title: "Update", requestValueDialog: "What have you done?")
  var text: String

  static var parameterSummary: some ParameterSummary {
    Summary("Log \(\.$text) in OS")
  }

  func perform() async throws -> some IntentResult & ProvidesDialog {
    let update = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if update.isEmpty { throw $text.needsValueError("What have you done?") }
    // Counted as JavaScript counts, so the ledger takes whatever passes here.
    if update.utf16.count > 1000 { throw OSIntentError.tooLong }
    OSInbox.add(update: update)
    return .result(dialog: "Logged. Your next brief will use it.")
  }
}

/// Opens the app and writes the brief that fits the time of day. The model needs the app open.
struct WriteBriefIntent: AppIntent {
  static let title: LocalizedStringResource = "Write My Brief"
  static let description = IntentDescription("Opens OS and writes the brief that fits the time of day.")
  static let openAppWhenRun = true

  func perform() async throws -> some IntentResult {
    OSInbox.askForBrief()
    return .result()
  }
}

struct OSShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: WriteBriefIntent(),
      phrases: ["Write my brief in \(.applicationName)", "Write my \(.applicationName) brief"],
      shortTitle: "Write My Brief",
      systemImageName: "text.alignleft"
    )
    AppShortcut(
      intent: LogUpdateIntent(),
      phrases: ["Log an update in \(.applicationName)", "Add an update to \(.applicationName)"],
      shortTitle: "Log an Update",
      systemImageName: "checkmark.circle"
    )
  }
}
