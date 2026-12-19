const fs = require('fs');
const path = require('path');
const { withMainApplication, withDangerousMod } = require('expo/config-plugins');
module.exports = function withUpdates(config) {
  config = withMainApplication(config, (cfg) => {
    const hook = 'val packages = PackageList(this).packages';
    const line = 'packages.add(il.board.transit.UpdatesPackage())';
    const main = cfg.modResults.contents;
    if (!main.includes(hook)) throw Error('Unsupported application template');
    if (!main.includes(line)) cfg.modResults.contents = main.replace(hook, hook + '\n            ' + line);
    return cfg;
  });
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const root = path.join(cfg.modRequest.platformProjectRoot, 'app/src/main/java/il/board/transit');
      fs.mkdirSync(root, { recursive: true });
      for (const file of ['Schema.java', 'Timetable.java', 'UpdatesPackage.java', 'FeedStatus.java', 'TransitPosition.java']) {
        fs.copyFileSync(path.join(__dirname, 'native', file), path.join(root, file));
      }
      return cfg;
    },
  ]);
};
