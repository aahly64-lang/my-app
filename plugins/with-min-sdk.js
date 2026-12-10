// Android 8 (API 26) minimum, from 1.40.0: Health Connect's library needs it.
// Expo's android/build.gradle reads android.minSdkVersion from gradle.properties.
const { withGradleProperties } = require('expo/config-plugins');

module.exports = function withMinSdk(config, minSdk = 26) {
  return withGradleProperties(config, (c) => {
    c.modResults = c.modResults.filter((p) => !(p.type === 'property' && p.key === 'android.minSdkVersion'));
    c.modResults.push({ type: 'property', key: 'android.minSdkVersion', value: String(minSdk) });
    return c;
  });
};
