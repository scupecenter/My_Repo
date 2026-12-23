#!/usr/bin/env python3
"""Connect Mobile build exchange: the runner side of activation-only builds.

The admin presses Build in Settings > Connect > Mobile. The server mints a
one-time token and dispatches the Android/iOS workflow with it. This script
is what the workflow runs:

  inventory  Exchange the one-time token plus this runner's GitHub Actions
             OIDC identity (audience sham-connect-mobile-build) for the
             sealed build inventory the admin entered in settings:
             google-services.json, the Android release keystore, the iOS
             certificate + provisioning profile, signing switches, version,
             and the white-label native identity (names/colours/bundle id)
             apply_branding.py stamps into the checkout after cap sync.
             Material is written only under RUNNER_TEMP, secrets are masked,
             and the non-secret facts are exported for the build steps.
             Without a build token (pull-request / push test builds) it is
             a no-op and the workflow keeps its CI-secret/test behaviour.

  register   Upload the finished APK/IPA back to the system, which stores it
             and enables it in the system's own App Marketplace. The file is
             distributed only from there; the workflow artifact is a copy
             for the build log, never the distribution channel.

Standard library only. No secret is ever printed.
"""
import base64
import json
import os
import sys
import urllib.request

AUDIENCE = "sham-connect-mobile-build"


def fail(message):
    print(f"build exchange: {message}", file=sys.stderr)
    raise SystemExit(1)


def oidc_token():
    url = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL", "")
    token = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN", "")
    if not url or not token:
        fail("GitHub OIDC identity is unavailable (id-token: write permission missing)")
    sep = "&" if "?" in url else "?"
    req = urllib.request.Request(
        f"{url}{sep}audience={AUDIENCE}",
        headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        value = json.load(res).get("value", "")
    if not value:
        fail("GitHub OIDC identity request returned no token")
    print(f"::add-mask::{value}")
    return value


def server_url():
    url = (os.environ.get("CONNECT_SERVER_URL_RESOLVED") or os.environ.get("INPUT_SERVER_URL") or "").rstrip("/")
    if not url.startswith("https://") or " " in url or url.count("/") != 2:
        fail("a bare https production server address is required for the build exchange")
    return url


def export(name, value):
    if value is None or value == "":
        return
    if any(c in str(value) for c in "\r\n"):
        fail(f"refusing to export a multiline value for {name}")
    with open(os.environ["GITHUB_ENV"], "a", encoding="utf-8") as fh:
        fh.write(f"{name}={value}\n")


def mask(value):
    if value:
        print(f"::add-mask::{value}")


def write_temp(name, data):
    path = os.path.join(os.environ.get("RUNNER_TEMP", "/tmp"), name)
    with open(path, "wb") as fh:
        fh.write(data)
    os.chmod(path, 0o600)
    return path


def inventory(platform):
    token = os.environ.get("BUILD_TOKEN", "")
    if not token:
        print("build exchange: no build token (test build), sealed inventory not requested")
        return
    mask(token)
    body = json.dumps({"token": token, "platform": platform, "oidc_token": oidc_token()}).encode()
    req = urllib.request.Request(
        f"{server_url()}/api/v1/connect-mobile/build-inventory",
        data=body,
        headers={"Content-Type": "application/json", "Accept": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as res:
            inv = json.load(res)
    except urllib.error.HTTPError as e:
        fail(f"sealed inventory exchange refused ({e.code}); check the build settings and token")
    if inv.get("platform") != platform:
        fail("sealed inventory platform mismatch")

    export("CONNECT_INVENTORY", "1")
    export("CONNECT_BUNDLE_ID", inv.get("bundle_id"))
    export("CONNECT_VERSION_NAME", inv.get("version_name"))
    version_code = inv.get("version_code")
    if inv.get("auto_increment_build_number") and os.environ.get("GITHUB_RUN_NUMBER"):
        version_code = os.environ["GITHUB_RUN_NUMBER"]
    export("CONNECT_VERSION_CODE", version_code)
    export("CONNECT_FCM_PROJECT_ID", inv.get("fcm_project_id"))
    # White-label native identity (Settings > Connect > Mobile > Branding),
    # resolved server-side; apply_branding.py validates and stamps it.
    export("CONNECT_BRANDING_ENABLED", "1" if inv.get("branding_enabled") else "0")
    export("CONNECT_APP_NAME_EN", inv.get("app_name_en"))
    export("CONNECT_APP_NAME_AR", inv.get("app_name_ar"))
    export("CONNECT_APP_SHORT_NAME_EN", inv.get("app_short_name_en"))
    export("CONNECT_APP_SHORT_NAME_AR", inv.get("app_short_name_ar"))
    export("CONNECT_BRANDING_PRIMARY_COLOR", inv.get("branding_primary_color"))
    export("CONNECT_BRANDING_ACCENT_COLOR", inv.get("branding_accent_color"))
    export("CONNECT_BRANDING_BACKGROUND_COLOR", inv.get("branding_background_color"))
    export("CONNECT_BRANDING_SPLASH_COLOR", inv.get("branding_splash_color"))
    export("CONNECT_BRANDING_ICON_BACKGROUND_COLOR", inv.get("branding_icon_background_color"))
    export("CONNECT_BRANDING_STATUS_BAR_STYLE", inv.get("branding_status_bar_style"))

    google = inv.get("google_services_json")
    if google:
        try:
            json.loads(google)
        except ValueError:
            fail("google-services.json from settings is not valid JSON")
        path = write_temp("google-services.json", google.encode())
        export("CONNECT_GOOGLE_SERVICES_PATH", path)
        print("build exchange: google-services.json received from system settings (FCM on)")
    else:
        print("build exchange: no google-services.json in the inventory (FCM off or not entered)")

    export("CONNECT_ANDROID_SIGNING_ENABLED", "1" if inv.get("android_signing_enabled") else "0")
    export("CONNECT_SIGNING_CERT_SHA256_INVENTORY", inv.get("android_signing_cert_sha256"))
    keystore = inv.get("android_keystore_base64")
    if keystore:
        mask(keystore)
        export("CONNECT_KEYSTORE_PATH", write_temp("connect-release.keystore", base64.b64decode(keystore)))
        for env_name, field in (
            ("CONNECT_STORE_PASSWORD_INVENTORY", "android_keystore_password"),
            ("CONNECT_KEY_PASSWORD_INVENTORY", "android_keystore_password"),
            ("CONNECT_KEY_ALIAS_INVENTORY", "android_key_alias"),
        ):
            mask(inv.get(field))
            export(env_name, inv.get(field))
        print("build exchange: Android release keystore received sealed from system settings")

    export("CONNECT_IOS_SIGNING_ENABLED", "1" if inv.get("ios_signing_enabled") else "0")
    export("CONNECT_IOS_SIGNING_STYLE", inv.get("ios_signing_style"))
    export("CONNECT_IOS_TEAM_ID", inv.get("ios_team_id"))
    cert = inv.get("ios_certificate_base64")
    if cert:
        mask(cert)
        export("CONNECT_IOS_CERT_PATH", write_temp("connect-ios-cert.p12", base64.b64decode(cert)))
        mask(inv.get("ios_certificate_password"))
        export("CONNECT_IOS_CERT_PASSWORD", inv.get("ios_certificate_password"))
        print("build exchange: iOS distribution certificate received sealed from system settings")
    profile = inv.get("ios_profile_base64")
    if profile:
        mask(profile)
        export("CONNECT_IOS_PROFILE_PATH", write_temp("connect-ios.mobileprovision", base64.b64decode(profile)))
        print("build exchange: iOS provisioning profile received sealed from system settings")


def register(platform, file_path, signed, version):
    token = os.environ.get("BUILD_TOKEN", "")
    if not token:
        print("build exchange: no build token (test build), marketplace registration skipped")
        return
    mask(token)
    if not os.path.isfile(file_path) or os.path.getsize(file_path) == 0:
        fail(f"build file {file_path} is missing or empty")
    with open(file_path, "rb") as fh:
        data = fh.read()
    req = urllib.request.Request(
        f"{server_url()}/api/v1/connect-mobile/build-release",
        data=data,
        headers={
            "Content-Type": "application/octet-stream",
            "x-build-platform": platform,
            "x-build-oidc-token": oidc_token(),
            "x-build-file-name": os.path.basename(file_path),
            "x-build-signed": "true" if signed == "true" else "false",
            "x-build-version": version or "0.0.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=300) as res:
            result = json.load(res)
    except urllib.error.HTTPError as e:
        fail(f"marketplace registration refused ({e.code})")
    print(
        "build exchange: registered in the App Marketplace "
        f"card={result.get('card_key')} enabled={result.get('enabled')} signed={result.get('signed')}"
    )


if __name__ == "__main__":
    args = sys.argv[1:]
    if len(args) == 2 and args[0] == "inventory" and args[1] in ("android", "ios"):
        inventory(args[1])
    elif len(args) == 5 and args[0] == "register" and args[1] in ("android", "ios"):
        register(args[1], args[2], args[3], args[4])
    else:
        fail("usage: build_exchange.py inventory <android|ios> | register <android|ios> <file> <true|false> <version>")
