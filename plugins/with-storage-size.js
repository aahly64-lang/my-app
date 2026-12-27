// 1.68.0: AsyncStorage keeps everything in one database that is capped at 6 MB by default.
// Its android/build.gradle reads this property.
const { withGradleProperties } = require('expo/config-plugins');

module.exports = function withStorageSize(config, sizeMb = 60) {
  return withGradleProperties(config, (c) => {
    c.modResults = c.modResults.filter((p) => !(p.type === 'property' && p.key === 'AsyncStorage_db_size_in_MB'));
    c.modResults.push({ type: 'property', key: 'AsyncStorage_db_size_in_MB', value: String(sizeMb) });
    return c;
  });
};
