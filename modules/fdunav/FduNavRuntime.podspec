Pod::Spec.new do |s|
  s.name = 'FduNavRuntime'
  s.version = '1.0.0'
  s.summary = 'FduNav'
  s.homepage = 'https://github.com/CPJiNan/FduNav-Desktop'
  s.author = 'CPJiNan'
  s.license = 'AGPL-3.0'
  s.platform = :ios, '15.1'
  s.source = { :git => 'https://github.com/CPJiNan/FduNav-Desktop.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.vendored_frameworks = 'vendor/NodeMobile.xcframework'
  s.resources = ['assets/runtime.cjs', 'assets/runtime.bin']
  s.source_files = 'ios/*.{swift,mm,h}'
  s.swift_version = '5.9'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
