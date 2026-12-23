#!/usr/bin/env bash
# 🧪 1.67.0: automated alarm tests on an Android emulator (run by .github/workflows/alarm-tests.yml).
# Talks to the app through the CiHook receiver (adb only) and reads the answers / ring log from logcat.
set -u
PKG=com.avi.personalboard
HOOK="$PKG/expo.modules.geoalarm.CiHook"
FAIL=0
RESULTS=()

say() { echo "::group::$1"; }
done_group() { echo "::endgroup::"; }

# hook <cmd> [sec] → prints the JSON answer
hook() {
  adb logcat -c
  if [ -n "${2:-}" ]; then
    adb shell am broadcast -f 0x20 -n "$HOOK" --es cmd "$1" --ei sec "$2" >/dev/null
  else
    adb shell am broadcast -f 0x20 -n "$HOOK" --es cmd "$1" >/dev/null
  fi
  for _ in $(seq 1 10); do
    sleep 1
    line=$(adb logcat -d -s PBTest:I | grep -o '{.*}' | tail -1)
    if [ -n "$line" ]; then echo "$line"; return; fi
  done
  echo '{}'
}

check() { # check <name> <condition>
  if eval "$2"; then RESULTS+=("✅ $1"); echo "✅ $1"; else RESULTS+=("❌ $1"); echo "❌ $1"; FAIL=1; fi
}

wait_boot() {
  adb wait-for-device
  for _ in $(seq 1 120); do
    [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = "1" ] && break
    sleep 2
  done
  sleep 25 # boot broadcasts reach the app
}

open_app() {
  adb shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  sleep 25
  adb shell input keyevent KEYCODE_HOME
  sleep 2
}

say "Setup"
adb install -r -g personal-board.apk
adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS 2>/dev/null
adb shell appops set "$PKG" SCHEDULE_EXACT_ALARM allow 2>/dev/null
adb shell dumpsys deviceidle whitelist +"$PKG" >/dev/null 2>&1 || true
open_app
done_group

# 1. a ring is registered with Android as an alarm clock
say "1. Registration"
r=$(hook schedule 600); echo "$r"
at=$(echo "$r" | jq -r '.at // 0')
check "1. שעון נרשם באנדרואיד" "[ \"$(echo "$r" | jq -r .registered)\" = true ]"
check "1. אנדרואיד מכיר אותו כשעון מעורר הבא" "[ \"$(echo "$r" | jq -r .systemNextAt)\" = \"$at\" ]"
done_group

# 2. the phone "forgets" the ring → the check before the alarm (canary) registers it again
say "2. Canary repairs a dropped ring"
r=$(hook drop); echo "$r"
check "2. סימולציה: הטלפון שכח את השעון" "[ \"$(echo "$r" | jq -r .unregistered)\" -ge 1 ]"
r=$(hook canary); echo "$r"
check "2. הבדיקה לפני השעון רשמה אותו מחדש" "[ \"$(echo "$r" | jq -r .registered)\" = true ]"
check "2. שורת 🐤 ביומן" "echo '$r' | jq -r .lastLog | grep -q '🐤'"
done_group

# 3. rings in deep sleep (Doze)
say "3. Doze"
hook schedule 75 >/dev/null
adb shell dumpsys battery unplug
adb shell dumpsys deviceidle force-idle
adb logcat -c
sleep 100
rang=$(adb logcat -d -s RingLog:I | grep -c 'צלצל: בדיקה אוטומטית' || true)
check "3. צלצל במצב שינה עמוקה (Doze)" "[ \"$rang\" -ge 1 ]"
adb shell dumpsys deviceidle unforce
adb shell dumpsys battery reset
hook stop >/dev/null
done_group

# 4. survives a restart
say "4. Reboot"
hook schedule 1200 >/dev/null
adb reboot
wait_boot
r=$(hook status); echo "$r"
check "4. רשום אחרי הפעלה מחדש" "[ \"$(echo "$r" | jq -r .registered)\" = true ]"
done_group

# 5. restart at night with a PIN, before anyone unlocks (direct boot – the 17/12 case)
say "5. Direct boot (locked)"
adb shell locksettings set-pin 1111
hook schedule 1200 >/dev/null
adb reboot
wait_boot
r=$(hook status); echo "$r"
check "5. רשום אחרי הפעלה מחדש – לפני פתיחת נעילה" "[ \"$(echo "$r" | jq -r .registered)\" = true ]"
adb shell input keyevent KEYCODE_WAKEUP; sleep 1
adb shell input swipe 500 1500 500 300; sleep 1
adb shell input text 1111; adb shell input keyevent KEYCODE_ENTER; sleep 5
adb shell locksettings clear --old 1111
done_group

# 6. force stop wipes the alarms (Android rule) – opening the app registers them again
say "6. Force stop"
hook schedule 1200 >/dev/null
adb shell am force-stop "$PKG"
sleep 2
open_app
r=$(hook status); echo "$r"
check "6. אחרי עצירה בכוח – פתיחת האפליקציה רושמת מחדש" "[ \"$(echo "$r" | jq -r .registered)\" = true ]"
hook clear >/dev/null
done_group

adb logcat -d -s RingLog:I PBTest:I > ring-log.txt
{
  echo "## 🧪 בדיקות השעון המעורר"
  for x in "${RESULTS[@]}"; do echo "- $x"; done
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
exit $FAIL
