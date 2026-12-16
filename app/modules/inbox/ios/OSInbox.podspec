Pod::Spec.new do |s|
  s.name           = 'OSInbox'
  s.version        = '0.1.0'
  s.summary        = 'What Siri and Shortcuts asked OS for, kept until the app takes it'
  s.license        = { type: 'MIT' }
  s.author         = 'OS'
  s.homepage       = 'https://github.com/seyhunak/os-app'
  s.platforms      = { :ios => '18.0' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/seyhunak/os-app.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = '*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
