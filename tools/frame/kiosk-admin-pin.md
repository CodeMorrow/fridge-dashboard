# Kiosk admin PIN

The frame runs Wes Bos's Home HQ kiosk (MIT, https://github.com/wesbos/photo-frame-dashboard, `dashboard/kiosk`, built from commit 346b712 of 2026-11-16, version 1.2). Its two-finger-hold menu lists Open launcher, Android settings and Wi-Fi settings, which is how someone ends up on a web page by accident. `kiosk-admin-pin.patch` (against that commit) adds an optional admin PIN:

- With no PIN set nothing changes.
- With a PIN set, the menu shows only **Reload dashboard** and **Admin**. Admin asks for the PIN, then shows the old four entries. The offline screen's "Open Wi-Fi settings" button asks for the PIN too.
- It stops wandering, not a determined user: any app on the frame can set or clear the PIN.

## Build and install (Mac, USB adb)
```
git clone https://github.com/wesbos/photo-frame-dashboard && cd photo-frame-dashboard && git checkout 346b712
git apply <this repo>/tools/frame/kiosk-admin-pin.patch
cd dashboard/kiosk
JAVA_HOME=$(/usr/libexec/java_home -v 17) ANDROID_HOME=$HOME/Library/Android/sdk bash build.sh
adb install -r build/homehq.apk     # same debug key as before, so the saved URL and Home setting stay
```

## Set, change or remove the PIN (the PIN is not in this repo)
Use digits only (the PIN box is a number keypad) and `--es`, not `--ei`: a number extra reads as empty and removes the PIN. If the PIN is ever forgotten or the box will not open, clear it over USB with the second command below.
```
adb shell am start -n com.wesbos.homehq/.MainActivity --es admin_pin 1234
adb shell am start -n com.wesbos.homehq/.MainActivity --es admin_pin ""      # remove
```
To test the menu without two fingers: `--ez menu_button true` shows a Menu button at the bottom left; `--ez menu_button false` hides it again.
