require 'digest'
require 'fileutils'

# Phonon text to speech, on the phone. PhononTTS/ is the Swift side of gradium-ai/xn-ptts at the
# release below, unchanged. Its compiled core is a 50 MB binary per platform, so it isn't kept in
# git: it is fetched from the same release the first time `pod install` reads this file, and
# checked against the release's SHA-256 before it is used.
ptts_version = '0.8.0'
ptts_core_sha256 = '6b3a4f53cc932a70000c69734e3cf8bdf141a6e5b88535a72d3054c1e8c14639'

core = File.join(__dir__, 'PhononCore.xcframework')
unless File.exist?(File.join(core, 'Info.plist'))
  zip = File.join(__dir__, 'PhononCore.xcframework.zip')
  url = "https://github.com/gradium-ai/xn-ptts/releases/download/v#{ptts_version}/PhononCore.xcframework.zip"
  Pod::UI.puts "[OSPhonon] Downloading PhononCore #{ptts_version}"
  system('curl', '-fsSL', '--retry', '3', '-o', zip, url) or raise "[OSPhonon] Couldn't download #{url}"
  actual = Digest::SHA256.file(zip).hexdigest
  unless actual == ptts_core_sha256
    FileUtils.rm_f(zip)
    raise "[OSPhonon] PhononCore.xcframework.zip has SHA-256 #{actual}, expected #{ptts_core_sha256}"
  end
  FileUtils.rm_rf(core)
  system('unzip', '-q', '-o', zip, '-d', __dir__) or raise '[OSPhonon] Couldn\'t unzip PhononCore'
  FileUtils.rm_f(zip)
end

Pod::Spec.new do |s|
  s.name           = 'OSPhonon'
  s.version        = ptts_version
  s.summary        = 'Phonon text to speech on the device, for OS'
  s.description    = 'Wraps the PhononTTS Swift package (gradium-ai/xn-ptts) as an Expo module.'
  s.license        = { type: 'MIT OR Apache-2.0' }
  s.author         = 'OS'
  s.homepage       = 'https://github.com/gradium-ai/xn-ptts'
  # The models are Core ML 8 programs, and PhononTTS uses the Synchronization module.
  s.platforms      = { :ios => '18.0' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/gradium-ai/xn-ptts.git', tag: "v#{ptts_version}" }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.dependency 'ZIPFoundation', '~> 0.9'

  s.source_files = '*.swift', 'PhononTTS/*.swift'
  s.vendored_frameworks = 'PhononCore.xcframework'
  s.frameworks = 'CoreML', 'CoreVideo', 'Accelerate', 'AVFoundation'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    # The compiled core is arm64 only.
    'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'x86_64',
  }
end
