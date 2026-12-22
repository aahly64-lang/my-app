// The geofence background task must be defined before the app is registered.
import './src/geoTask';
// ✨ Claude / ChatGPT link: push + background sync tasks
import './src/aiLinkTask';
// 👣 yesterday's steps in the morning summary
import './src/stepsTask';
// 🚌 the transit timetable stays up to date
import './src/transitTask';
import { I18nManager } from 'react-native';
import { registerRootComponent } from 'expo';
import App from './App';

// Hebrew app: always right-to-left.
I18nManager.allowRTL(true);
I18nManager.forceRTL(true);

registerRootComponent(App);
