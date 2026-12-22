const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withAppBuildGradle, withMainApplication, withDangerousMod } = require('expo/config-plugins');
module.exports = function withUpdates(config) {
  config = withMainApplication(config, (cfg) => {
    const hook = 'val packages = PackageList(this).packages';
    const line = 'packages.add(il.board.transit.UpdatesPackage())';
    const main = cfg.modResults.contents;
    if (!main.includes(hook)) throw Error('Unsupported application template');
    if (!main.includes(line)) cfg.modResults.contents = main.replace(hook, hook + '\n            ' + line);
    return cfg;
  });
  config = withAppBuildGradle(config, (cfg) => {
    const hook = 'dependencies {';
    const gradle = cfg.modResults.contents;
    if (!gradle.includes(hook)) throw Error('Unsupported build file');
    // The live bus file is Brotli-compressed JSON.
    const lines = ["implementation('org.brotli:dec:0.1.2')", "implementation('com.google.code.gson:gson:2.11.0')"];
    if (!gradle.includes(lines[0]))
      cfg.modResults.contents = gradle.replace(hook, [hook, ...lines].join('\n    '));
    return cfg;
  });
  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application[0];
    const add = (kind, name, extra) => {
      app[kind] = (app[kind] ?? []).filter((x) => x.$['android:name'] !== name);
      app[kind].push({ $: { 'android:name': name, 'android:exported': 'false', ...extra } });
    };
    add('service', 'il.board.transit.TripService', { 'android:foregroundServiceType': 'dataSync|location' });
    add('receiver', 'il.board.transit.TripAlarm', {});
    return cfg;
  });
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const root = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/java/il/board/transit');
      fs.mkdirSync(root, { recursive: true });
      for (const file of ['Schema.java', 'Timetable.java', 'UpdatesPackage.java', 'FeedStatus.java', 'TransitPosition.java', 'LiveFeed.java', 'LiveBuses.java', 'TripWatch.java', 'TripService.java', 'TripAlarm.java']) {
        fs.copyFileSync(path.join(__dirname, 'native', file), path.join(root, file));
      }
      return cfg;
    },
  ]);
};
