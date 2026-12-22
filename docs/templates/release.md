# Release template

Copy the applicable sections into `CHANGELOG.md`. Describe the observable changes and any upgrade steps. Start the annotation and the GitHub Release notes with the same dated heading. Save that complete section to a file outside the repository or under ignored `artifacts/`.

```markdown
## [X.Y.Z] - YYYY-MM-DD

### Added

- Explain each new capability and how users can access it.

### Changed

- Explain changes to workflows, defaults, and compatibility.

### Fixed

- Describe the affected behavior and the corrected result.

### Removed

- List removals and any supported migration paths.

### Security

- Explain verification or trust changes relevant to users.

### Upgrade

- State which builds can update automatically and provide migration steps.
- Mention known limitations and the status of relevant checks.
```

Use the release notes file to annotate the tag.

```powershell
git tag -a vX.Y.Z --cleanup=verbatim -F artifacts/release-notes.md
git push origin refs/tags/vX.Y.Z
```

The Windows release workflow reads the same section from `CHANGELOG.md` and checks it against the annotation. It prepares a signed draft release for review.

## Explicit publication from main

For a release that the repository owner explicitly wants published, change
`.github/release-request.json` on main to the new stable tag and `"publish": true`
in the version/changelog release commit. The release workflow creates the annotated
tag from that commit, verifies the version and annotation, tests and signs the
Windows builds, checks the installer/manifest/signature pair, and publishes only
the matching complete draft. It will not move a tag or edit an existing published
release. Ordinary tag pushes still prepare drafts for review; ordinary pushes to
main that do not change the release request only run CI.
