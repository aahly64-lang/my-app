const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// 🚌 the timetable and the addresses ship as SQLite files
config.resolver.assetExts.push('db');
module.exports = config;
