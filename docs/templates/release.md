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
