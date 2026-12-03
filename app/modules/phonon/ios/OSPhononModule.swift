import AVFoundation
import CryptoKit
import ExpoModulesCore
import ZIPFoundation

/// Phonon for the app: installs the model bundle the app downloaded, and reads text aloud with
/// it on this phone. Nothing is sent anywhere.
public final class OSPhononModule: Module {
  public func definition() -> ModuleDefinition {
    Name("OSPhonon")
    Events("onEnd")

    Function("isInstalled") { PhononModels.isInstalled() }

    /// Unzips a downloaded `phonon-31m-en-coreml.zip`, checks every file against its
    /// bundle.json, installs it, then loads it once so Core ML compiles the models now rather
    /// than on the first Listen.
    AsyncFunction("install") { (zipPath: String) in
      try await PhononEngine.shared.install(zip: URL(fileURLWithPath: zipPath.replacingOccurrences(of: "file://", with: "")))
    }

    AsyncFunction("remove") {
      try await PhononEngine.shared.remove()
    }

    /// Starts reading and returns once audio is on its way. `onEnd` fires with this `id` when
    /// the last of it has played, or with an `error` if it failed.
    AsyncFunction("speak") { (id: String, text: String, voice: String) in
      try await PhononEngine.shared.speak(id: id, text: text, voice: voice) { [weak self] error in
        var body: [String: Any] = ["id": id]
        if let error { body["error"] = error }
        self?.sendEvent("onEnd", body)
      }
    }

    AsyncFunction("stop") {
      await PhononEngine.shared.stop()
    }
  }
}

/// One loaded model and one player for the whole app, used one utterance at a time.
actor PhononEngine {
  static let shared = PhononEngine()

  private var tts: Phonon?
  private var loading: Task<Phonon, Error>?
  private var player: StreamPlayer?
  private var current: Task<Void, Never>?

  private func load() async throws -> Phonon {
    if let tts { return tts }
    if let loading { return try await loading.value }
    guard PhononModels.isInstalled() else {
      throw PhononError(description: "The Phonon voice isn't downloaded yet")
    }
    let task = Task { try await Phonon.load(models: PhononModels.defaultDirectory, language: .english) }
    loading = task
    defer { loading = nil }
    let loaded = try await task.value
    tts = loaded
    return loaded
  }

  func install(zip: URL) async throws {
    let fm = FileManager.default
    let work = fm.temporaryDirectory.appending(path: "phonon-\(UUID().uuidString)", directoryHint: .isDirectory)
    defer {
      try? fm.removeItem(at: work)
      try? fm.removeItem(at: zip)
    }
    try fm.unzipItem(at: zip, to: work)
    guard let root = Self.bundleRoot(in: work) else {
      throw PhononError(description: "The download has no Phonon model in it")
    }
    try Self.verify(root)
    await stop()
    tts = nil
    try PhononModels.install(bundled: root)
    _ = try await load()
  }

  func remove() async throws {
    await stop()
    tts = nil
    player = nil
    let dir = PhononModels.defaultDirectory
    if FileManager.default.fileExists(atPath: dir.path) { try FileManager.default.removeItem(at: dir) }
  }

  func speak(id: String, text: String, voice: String, onEnd: @escaping @Sendable (String?) -> Void) async throws {
    await stop()
    let tts = try await load()
    if tts.voice != voice, tts.voices.contains(voice) { try await tts.setVoice(voice) }
    let player = try player ?? StreamPlayer()
    self.player = player
    try player.start()
    current = Task {
      do {
        try await tts.speak(text) { player.enqueue($0) }
        if !Task.isCancelled { await player.drain() }
        onEnd(nil)
      } catch {
        onEnd(Task.isCancelled ? nil : String(describing: error))
      }
    }
  }

  func stop() async {
    current?.cancel()
    current = nil
    player?.stop()
  }

  /// The folder holding bundle.json: the zip's top folder, or the zip itself.
  private static func bundleRoot(in dir: URL) -> URL? {
    let fm = FileManager.default
    if fm.fileExists(atPath: dir.appending(path: "bundle.json").path) { return dir }
    let children = (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? []
    return children.first { fm.fileExists(atPath: $0.appending(path: "bundle.json").path) }
  }

  private struct Manifest: Decodable {
    struct File: Decodable {
      let path: String
      let size: Int
      let sha256: String
    }
    let files: [File]
  }

  /// Every file the bundle lists must be there, with its size and SHA-256.
  private static func verify(_ root: URL) throws {
    let manifest = try JSONDecoder().decode(Manifest.self, from: Data(contentsOf: root.appending(path: "bundle.json")))
    for file in manifest.files {
      let url = root.appending(path: file.path)
      let size = (try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? -1
      guard size == file.size, try sha256(url) == file.sha256 else {
        throw PhononError(description: "\(file.path) in the download is damaged. Try again.")
      }
    }
  }

  private static func sha256(_ url: URL) throws -> String {
    let handle = try FileHandle(forReadingFrom: url)
    defer { try? handle.close() }
    var hasher = SHA256()
    while let chunk = try handle.read(upToCount: 8 << 20), !chunk.isEmpty { hasher.update(data: chunk) }
    return hasher.finalize().map { String(format: "%02x", $0) }.joined()
  }
}

/// Plays Phonon's chunks as they arrive, like PhononPlayer, and can also wait for the last one
/// to finish so the app knows when reading is over.
final class StreamPlayer: @unchecked Sendable {
  private let engine = AVAudioEngine()
  private let node = AVAudioPlayerNode()
  private let format = AVAudioFormat(standardFormatWithSampleRate: Phonon.sampleRate, channels: 1)!

  init() throws {
    engine.attach(node)
    engine.connect(node, to: engine.mainMixerNode, format: format)
  }

  /// Takes the audio session for playback, since dictation may have set it up for recording.
  func start() throws {
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playback, mode: .spokenAudio)
    try session.setActive(true)
    if !engine.isRunning { try engine.start() }
    node.play()
  }

  func enqueue(_ samples: [Float]) {
    guard !samples.isEmpty,
          let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(samples.count))
    else { return }
    buffer.frameLength = AVAudioFrameCount(samples.count)
    samples.withUnsafeBufferPointer { buffer.floatChannelData![0].update(from: $0.baseAddress!, count: samples.count) }
    node.scheduleBuffer(buffer)
  }

  /// Returns once everything queued so far has played, or playback was stopped.
  func drain() async {
    guard let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 1) else { return }
    silence.frameLength = 1
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      node.scheduleBuffer(silence, completionCallbackType: .dataPlayedBack) { _ in done.resume() }
    }
  }

  /// Drops everything queued. A pending `drain` returns.
  func stop() {
    node.stop()
  }
}
