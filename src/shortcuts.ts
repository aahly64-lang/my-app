// App-icon shortcuts (long-press on the icon). Android shows up to 4: the documents set 3 and the timer 1
// (1.53.0), so each part registers its own and the list is put together here.
import { GeoAlarm } from '../modules/geo-alarm';

const groups: Record<string, [string, string][]> = {
  // set here too, so the timer's shortcut never pushes these out before the documents tab was opened
  docs: [
    ['scan', '📷 סרוק מסמך'],
    ['show-id', '🪪 הצג תעודה'],
    ['personal', '🗂️ תיק אישי'],
  ],
};
const ORDER = ['timer', 'docs'];

export function setShortcutGroup(name: string, items: [string, string][]) {
  groups[name] = items;
  const all = ORDER.flatMap((g) => groups[g] ?? []);
  GeoAlarm.setDocShortcuts(all.slice(0, 4));
}
