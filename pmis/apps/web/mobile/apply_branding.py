#!/usr/bin/env python3
"""Stamp the white-label native identity into the Connect Mobile checkout.

The admin enters the identity once in Settings > Connect > Mobile >
Branding (app display/short names Arabic + English, primary/accent/
background/splash/icon-background colours, status-bar style) together with
distribution.bundleId. Pressing Build sends those values to the runner in
the sealed inventory (build_exchange.py exports them as CONNECT_*); this
script, run by both mobile workflows after `cap sync`, writes them into
the native projects of this checkout only:

  android  res/values/strings.xml (app_name, title, package_name,
           custom_url_scheme), res/values-ar/strings.xml (Arabic name),
           res/values/colors.xml (colorPrimary/colorPrimaryDark/
           colorAccent), res/values/ic_launcher_background.xml
  ios      App/Info.plist (CFBundleDisplayName), App/ar.lproj/
           InfoPlist.strings (Arabic display name), LaunchScreen
           storyboard background colour

Capacitor itself reads CONNECT_BUNDLE_ID / CONNECT_APP_NAME_EN /
CONNECT_BRANDING_BACKGROUND_COLOR in capacitor.config.ts, and Android's
applicationId reads CONNECT_BUNDLE_ID in app/build.gradle, so the bundle
id the admin set is the one both files carry. With no inventory (test
builds) or branding off, every value falls back to the built-in Connect
Mobile identity and the checkout is rewritten with those same values.

Values are validated fail-closed: a malformed bundle id, colour or name
stops the build instead of stamping something broken. Standard library
only; no secret is involved.
"""
import os
import plistlib
import re
import sys
from html import unescape
from xml.sax.saxutils import escape

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
BUNDLE_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$")
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


def fail(message):
    print(f"apply branding: {message}", file=sys.stderr)
    raise SystemExit(1)


def env(name, fallback=""):
    value = os.environ.get(name, "").strip()
    return value or fallback


def color(name):
    value = env(name)
    if value and not COLOR_RE.match(value):
        fail(f"{name} is not a #rrggbb colour: {value!r}")
    return value.lower()


def app_name(name, fallback):
    value = env(name, fallback)
    if len(value) > 60 or any(ord(c) < 32 for c in value):
        fail(f"{name} is not a usable app name")
    return value


def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(text)
    print(f"apply branding: wrote {os.path.relpath(path, ROOT)}")


def strings_xml(entries):
    lines = ['<?xml version="1.0" encoding="utf-8"?>', "<resources>"]
    for key, value in entries:
        lines.append(f'    <string name="{key}">{escape(value)}</string>')
    lines.append("</resources>")
    return "\n".join(lines) + "\n"


def apply_android(bundle_id, name_en, name_ar, colors):
    res = os.path.join(ROOT, "android", "app", "src", "main", "res")
    strings_path = os.path.join(res, "values", "strings.xml")
    # Keep the App Links host/asset statements the checkout already carries;
    # only the identity strings are restamped.
    kept = []
    if os.path.exists(strings_path):
        with open(strings_path, encoding="utf-8") as fh:
            existing = fh.read()
        if "<!DOCTYPE" in existing or "<!ENTITY" in existing:
            fail("strings.xml carries a DOCTYPE/ENTITY; refusing to parse it")
        for name, value in re.findall(
                r'<string name="(host|asset_statements)"[^>]*>(.*?)</string>',
                existing, re.DOTALL):
            kept.append((name, unescape(value)))
    write(strings_path, strings_xml([
        ("app_name", name_en),
        ("title_activity_main", name_en),
        ("package_name", bundle_id),
        ("custom_url_scheme", bundle_id),
        *kept,
    ]))
    write(os.path.join(res, "values-ar", "strings.xml"), strings_xml([
        ("app_name", name_ar),
        ("title_activity_main", name_ar),
    ]))
    if colors["primary"] or colors["accent"]:
        entries = []
        if colors["primary"]:
            entries += [("colorPrimary", colors["primary"]),
                        ("colorPrimaryDark", colors["primary"])]
        if colors["accent"]:
            entries.append(("colorAccent", colors["accent"]))
        lines = ['<?xml version="1.0" encoding="utf-8"?>', "<resources>"]
        lines += [f'    <color name="{k}">{v}</color>' for k, v in entries]
        lines.append("</resources>")
        write(os.path.join(res, "values", "colors.xml"), "\n".join(lines) + "\n")
    if colors["icon_background"]:
        write(os.path.join(res, "values", "ic_launcher_background.xml"),
              '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
              f'    <color name="ic_launcher_background">{colors["icon_background"]}</color>\n'
              "</resources>\n")


def apply_ios(name_en, name_ar, colors):
    app = os.path.join(ROOT, "ios", "App", "App")
    plist_path = os.path.join(app, "Info.plist")
    with open(plist_path, "rb") as fh:
        plist = plistlib.load(fh)
    plist["CFBundleDisplayName"] = name_en
    with open(plist_path, "wb") as fh:
        plistlib.dump(plist, fh, fmt=plistlib.FMT_XML, sort_keys=False)
    print(f"apply branding: wrote {os.path.relpath(plist_path, ROOT)}")
    escaped = name_ar.replace("\\", "\\\\").replace('"', '\\"')
    write(os.path.join(app, "ar.lproj", "InfoPlist.strings"),
          f'"CFBundleDisplayName" = "{escaped}";\n')
    splash = colors["splash"] or colors["background"]
    if splash:
        board = os.path.join(app, "Base.lproj", "LaunchScreen.storyboard")
        with open(board, encoding="utf-8") as fh:
            text = fh.read()
        r, g, b = (int(splash[i:i + 2], 16) / 255 for i in (1, 3, 5))
        replacement = (f'<color key="backgroundColor" red="{r:.3f}" green="{g:.3f}" '
                       f'blue="{b:.3f}" alpha="1" colorSpace="custom" '
                       f'customColorSpace="sRGB"/>')
        text, count = re.subn(r'<color key="backgroundColor"[^/]*/>', replacement, text, count=1)
        if count != 1:
            fail("LaunchScreen storyboard has no backgroundColor to restamp")
        write(board, text)


def main(platform):
    if platform not in ("android", "ios"):
        fail("usage: apply_branding.py <android|ios>")
    bundle_id = env("CONNECT_BUNDLE_ID", "app.workspace.connect")
    if not BUNDLE_RE.match(bundle_id):
        fail(f"CONNECT_BUNDLE_ID is not a bundle/application id: {bundle_id!r}")
    name_en = app_name("CONNECT_APP_NAME_EN", "Connect Mobile")
    name_ar = app_name("CONNECT_APP_NAME_AR", name_en)
    colors = {
        "primary": color("CONNECT_BRANDING_PRIMARY_COLOR"),
        "accent": color("CONNECT_BRANDING_ACCENT_COLOR"),
        "background": color("CONNECT_BRANDING_BACKGROUND_COLOR"),
        "splash": color("CONNECT_BRANDING_SPLASH_COLOR"),
        "icon_background": color("CONNECT_BRANDING_ICON_BACKGROUND_COLOR"),
    }
    if platform == "android":
        apply_android(bundle_id, name_en, name_ar, colors)
    else:
        apply_ios(name_en, name_ar, colors)
    print(f"apply branding: {platform} identity '{name_en}' / '{name_ar}' ({bundle_id})")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "")
