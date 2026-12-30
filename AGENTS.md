## Changelog policy

- Read the root `CHANGELOG.md` before editing. For every project change, including data, tests, documentation and tooling, add or revise a concise entry describing the effect. Read-only tasks need no entry. A changelog correction counts as its own update.
- Follow the existing language, format and release process. Otherwise use `## [Unreleased]` at the top and move released entries into dated sections. Keep secrets and private data out of the log.
- Before finishing, compare the entry with the actual changes. When a commit is authorized, stage the corresponding entry with it and verify `git diff --cached -- CHANGELOG.md`. Never bypass the check or stage unrelated work. Run the check before any automatic version bump.
