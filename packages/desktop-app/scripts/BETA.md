# Windows Beta delivery

## Before merging

A push to main can publish a Windows Beta. Confirm that the exact changes are approved for distribution before merging. The workflow listens for completed test and typecheck runs on main. It checks the latest matching runs for the same commit, the source of the workflow and any existing build. A failed test run requires the narrowly scoped K63 evidence enforced by `beta-ci.ts`. A successful PR run alone cannot authorize delivery.

Continuous delivery reserves the next available version on the 0.3 line. The first choice is `0.3.0-beta.1`, displayed as **Beta 0.3.0**. A reserved number stays taken, even if the build failed. Check the public pointer, the immutable version inventory and reservations before promising a particular number. Older 0.2 releases remain valid upgrade sources. Never replace an existing release.

Update both languages in `packages/app-ui/src/release-notes/next.json`. The gate compares this file against the commit in the last published Beta manifest. The prepare script writes the assigned version into the app and its release notes at build time. The package version in a development checkout does not identify the published build.

## Delivery paths

- **Continuous.** The Windows workflow builds x64 NSIS, verifies the packaged channel and signing policy, refreshes CI evidence and can publish immediately. Check the repository signing setting before approving distribution. The continuous path selects an unsigned Beta when `WINDOWS_SIGNING_ENABLED` differs from `true`.
- **Manual build.** Select `build_only`, the reviewed main SHA and the reviewed version. This path produces an artifact for inspection. Its unsigned option requires an explicit choice.
- **Manual publish.** Supply the reviewed SHA, build run ID and evaluator approval reference. The protected `beta-publish` environment requires the configured evaluator and prevents self-review. The workflow compares the artifact to fresh CI and the selected signing policy before upload.

Keep bucket-scoped credentials, signing credentials and approval settings out of source and release notes. Only the release workflow needs them.

## Offline checks and rollout

Use `beta-release.ts` without `--publish` for a local dry run. It checks the installer size and SHA-512 against the generated metadata and requires a blockmap. A dry run cannot establish that the production signature or update service is valid.

During publication the uploader stores immutable files under `beta/<version>/`, checks their public hashes and then conditionally writes `beta/beta.yml`. If readback fails, the uploader attempts to restore the previous pointer. Verify the actual public pointer and its versioned manifest after any failure. The retention pass keeps the five newest owned versions. Review unreferenced uploads before any cleanup.

Before `quitAndInstall`, the main process creates a local SQLite backup under `userData/update-backups` and runs `quick_check`. The backup includes committed WAL pages. Backup errors block installation. A missing or in-memory database requires no backup.
