#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
READER_DESTINATION="${1:-platform=iOS Simulator,name=iPhone 16 Pro}"
mkdir -p build
(cd ReaderCore && swift test)
READER_RESULT="build/ui-$(date +%Y%m%d-%H%M%S).xcresult"
xcodebuild -project F1LiveTranslator.xcodeproj -scheme F1LiveTranslator \
  -configuration Debug -destination "$READER_DESTINATION" \
  -derivedDataPath build/DerivedData -parallel-testing-enabled NO \
  -resultBundlePath "$READER_RESULT" CODE_SIGN_IDENTITY=- CODE_SIGNING_ALLOWED=YES test
