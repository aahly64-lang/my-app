// 1.68.0: keep only the native libraries of the processors the build is for (-PreactNativeArchitectures).
// Ready-made libraries (MediaPipe, OCR…) used to bring x86 / x86_64 copies too – about a third of the APK.
const { withAppBuildGradle } = require('expo/config-plugins');

module.exports = function withAbiFilters(config) {
  return withAppBuildGradle(config, (c) => {
    const hook = 'defaultConfig {';
    const gradle = c.modResults.contents;
    if (!gradle.includes(hook)) throw Error('Unsupported build file');
    if (!gradle.includes('// abi-filters'))
      c.modResults.contents = gradle.replace(
        hook,
        `${hook}
        // abi-filters
        ndk {
            abiFilters.addAll((findProperty('reactNativeArchitectures') ?: 'arm64-v8a,armeabi-v7a').split(',').collect { it.trim() })
        }`
      );
    return c;
  });
};
