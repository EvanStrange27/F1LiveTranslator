"""Create stable GitHub asset names, an AltStore Classic source and SHA-256 sums."""

import argparse
import hashlib
import json
import plistlib
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parent.parent
WINDOWS = "F1LiveTranslator-Setup.exe"
READER = "F1LiveTranslator-Reader-unsigned.ipa"


def reader_info(ipa):
    app = "Payload/F1LiveTranslator.app/"
    with ZipFile(ipa) as archive:
        if archive.testzip():
            raise ValueError("Corrupt IPA")
        names = archive.namelist()
        for name in names:
            parts = PurePosixPath(name).parts
            if not name.startswith(app) or ".." in parts or "\\" in name:
                raise ValueError("Unexpected IPA path")
            if any(p in {"_CodeSignature", "embedded.mobileprovision", "Fixtures", ".DS_Store"}
                   or p.endswith((".sqlite", ".log", ".p12")) for p in parts):
                raise ValueError(f"Unexpected IPA content: {name}")
        info = plistlib.loads(archive.read(app + "Info.plist"))
        if (info["CFBundleIdentifier"] != "org.f1livetranslator.reader"
                or info["CFBundleSupportedPlatforms"] != ["iPhoneOS"]
                or sorted(info["UIDeviceFamily"]) != [1, 2]
                or app + info["CFBundleExecutable"] not in names
                or app + "ReaderCore_ReaderCore.bundle/ReaderRuntime.js" not in names):
            raise ValueError("IPA does not contain the expected device reader")
        return info


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag", required=True)
    parser.add_argument("--repository", required=True, help="GitHub owner/repository")
    parser.add_argument("--installer", type=Path, required=True)
    parser.add_argument("--ipa", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    if args.tag != f"v{version}" or not re.fullmatch(r"v\d+\.\d+\.\d+", args.tag):
        parser.error("Tag must match the stable version in package.json")
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", args.repository):
        parser.error("Expected a GitHub owner/repository")
    if args.installer.name != f"F1LiveTranslator-Setup-{version}.exe":
        parser.error("Installer filename must match the tag")
    with args.installer.open("rb") as installer:
        if installer.read(2) != b"MZ":
            parser.error("Invalid Windows installer")
    info = reader_info(args.ipa)
    if args.ipa.name != f"F1LiveTranslator-{info['CFBundleShortVersionString']}-unsigned.ipa":
        parser.error("IPA filename must match its Info.plist")
    destination = args.output
    destination.mkdir(parents=True, exist_ok=True)
    root_url = f"https://github.com/{args.repository}"
    release_url = f"{root_url}/releases/download/{args.tag}"
    icon = ("ios/F1LiveTranslator/Assets.xcassets/AppIcon.appiconset/AppIcon.png")
    feed = {
        "name": "F1LiveTranslator",
        "identifier": "org.f1livetranslator.source",
        "sourceURL": f"{root_url}/releases/latest/download/source.json",
        "website": root_url,
        "apps": [{
            "name": "F1LiveTranslator Reader",
            "bundleIdentifier": info["CFBundleIdentifier"],
            "developerName": "F1LiveTranslator",
            "localizedDescription": "Read and search your bilingual race archive offline on iPhone and iPad.",
            "iconURL": f"https://raw.githubusercontent.com/{args.repository}/{args.tag}/{icon}",
            "versions": [{
                "version": info["CFBundleShortVersionString"],
                "buildVersion": info["CFBundleVersion"],
                "date": datetime.now(timezone.utc).date().isoformat(),
                "size": args.ipa.stat().st_size,
                "minOSVersion": info["MinimumOSVersion"],
                "downloadURL": f"{release_url}/{READER}",
            }],
            "appPermissions": {"entitlements": [], "privacy": {}},
        }],
        "news": [],
    }
    shutil.copyfile(args.installer, destination / WINDOWS)
    shutil.copyfile(args.ipa, destination / READER)
    (destination / "source.json").write_text(
        json.dumps(feed, indent=2) + "\n", encoding="utf-8", newline="\n")
    sums = []
    for name in (WINDOWS, READER, "source.json"):
        with (destination / name).open("rb") as file:
            sums.append(f"{hashlib.file_digest(file, 'sha256').hexdigest()}  {name}\n")
    (destination / "SHA256SUMS.txt").write_text("".join(sums), encoding="ascii", newline="\n")


if __name__ == "__main__":
    main()
