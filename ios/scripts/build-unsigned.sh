#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build
python3 scripts/generate-project.py
if [ ! -f F1LiveTranslator/Assets.xcassets/AppIcon.appiconset/AppIcon.png ]; then
  swift scripts/make-icon.swift
fi
xcodebuild -project F1LiveTranslator.xcodeproj -scheme F1LiveTranslator \
  -configuration Release -destination 'generic/platform=iOS' \
  -derivedDataPath build/ReleaseDerivedData \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO build \
  > build/unsigned-build.log 2>&1 || { tail -80 build/unsigned-build.log; exit 1; }
python3 scripts/package-ipa.py
