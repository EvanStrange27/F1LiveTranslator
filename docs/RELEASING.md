# Publishing updates

The default branch is `main`. A stable release groups a Windows desktop version and an independently versioned iOS reader. The Git tag follows the desktop version, for example `v0.6.1`.

1. Update the desktop version in `package.json` and the lockfile together, for example with `npm version patch --no-git-tag-version`. If the reader changes, increment `MARKETING_VERSION` and `CURRENT_PROJECT_VERSION` in `ios/scripts/generate-project.py`, then run `python3 ios/scripts/generate-project.py`. Keep the public bundle identifier and NSIS GUID stable for upgrades.
2. Commit the release changes on `main`. Run `npm ci` and `npm test`. Push the commit and the matching tag. The [release workflow](../.github/workflows/release.yml) tests and builds Windows on Windows, runs native ReaderCore tests on macOS, and packages an unsigned device IPA. A manual workflow run on a branch produces testable build artifacts.
3. A successful tag build creates a **draft** GitHub Release. Download the assets, check the hashes, and add notes that identify both platform versions. Publish the draft as the latest release. The repository's existing download buttons and the AltStore Classic subscription now resolve to that release.

| Asset | Stable latest-release path |
| --- | --- |
| Windows x64 installer | `releases/latest/download/F1LiveTranslator-Setup.exe` |
| Unsigned iOS / iPadOS reader | `releases/latest/download/F1LiveTranslator-Reader-unsigned.ipa` |
| AltStore Classic source | `releases/latest/download/source.json` |
| SHA-256 for the three files above | `releases/latest/download/SHA256SUMS.txt` |

The [asset preparation script](../tools/prepare-release.py) reads the reader's version, build, minimum OS and bundle identifier from the IPA. The source feed points to the **tagged** IPA so its recorded byte length belongs to that exact download. The feed itself has a stable URL. [GitHub release links](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases) · [AltStore source format](https://faq.altstore.io/developers/make-a-source)

On Windows, run `Get-FileHash .\F1LiveTranslator-Setup.exe -Algorithm SHA256` and compare with the line of the same name in `SHA256SUMS.txt`. On macOS, download all four files into one folder and run `shasum -a 256 -c SHA256SUMS.txt`.
