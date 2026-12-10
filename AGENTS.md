# Downmusic project instructions

Downmusic is a Windows Tauri application. Keep React responsible for interaction, Rust responsible for network and filesystem operations, and Tauri commands responsible for translating between them.

## Project structure

- Keep application composition and global styles in `src/app/`. Keep feature UI and its models in `src/features/<feature>/`.
- Group Rust code in `src-tauri/src/<domain>/`. The catalog owns Jamendo integration, the library owns media and playlist operations, and updates own the release channel. Keep the Tauri entry point focused on setup and command registration.
- Apply object-oriented design through encapsulation, clear responsibilities, interfaces, and composition. Use Rust structs, enums, and traits for domain behavior and replaceable boundaries. Use typed React components and models for the UI. Add a class or trait when it expresses behavior or a meaningful contract.
- Keep catalog and file-processing details out of the UI. Preserve existing file formats and download behavior when moving code. Keep entry points, project configuration, and project-wide documentation at the root and put support scripts in `scripts/`.
- Reuse existing models and adapters when their contracts fit. Keep private credentials outside version control and use GitHub Actions Secrets for release signing.

## Git commits

Write all commit messages in English. Use the imperative mood in the subject, with verbs such as `add`, `fix`, and `move`.

```text
<type>(<scope>): <imperative summary>

Why
Explain why the project needs the change.

Changes
Describe the behavior or structure that changes.

Validation
List checks and their outcomes. Identify any verification that is pending.
```

- Use a lowercase scope such as `catalog`, `downloads`, `metadata`, `playlists`, `ui`, `updates`, `ci`, or `release`. Keep the summary short, aim for 72 characters or fewer for the whole subject, and omit a final period.
- Include the full body in every commit, with a blank line after the subject. Keep commits focused and separate independent changes.
- Add issue references as trailers when relevant. For an incompatible change, use `type(scope)!: summary` and add a `BREAKING CHANGE: ...` trailer with migration instructions.
- Apply the same format to squash commits and reverts. Inspect the worktree and staged diff before committing. Preserve other contributors' changes and published history.
- Use `git config --local commit.template .gitmessage` to enable the template in each clone. Use `git commit -F <message-file>` for a prepared multi-line message or `git log -1 --format=%B` to review the saved message.

| Type | Use | Example |
| --- | --- | --- |
| `feat` | User-facing capability | `feat(updates): check GitHub for newer releases` |
| `fix` | Correct behavior | `fix(metadata): preserve FLAC audio frames` |
| `refactor` | Restructure with equivalent behavior | `refactor(catalog): move Jamendo models into the catalog` |
| `perf` | Improve performance | `perf(downloads): reduce repeated catalog requests` |
| `test` | Add or correct tests | `test(playlists): cover Unicode paths` |
| `docs` | Change documentation | `docs(release): describe the signing workflow` |
| `style` | Apply formatting without changing behavior | `style(ui): format catalog component` |
| `build` | Change packaging, dependencies, or tooling | `build(windows): package the portable executable` |
| `ci` | Change GitHub Actions | `ci(release): validate annotated release tags` |
| `chore` | Perform maintenance | `chore(release): prepare version 0.1.1` |
| `revert` | Revert a prior change | `revert(updates): remove the retry timer` |

## Tags and releases

- Keep an English `CHANGELOG.md` entry for every release. Write detailed notes grouped by Added, Changed, Fixed, Removed, Security, or Upgrade, using the sections that apply. Include user-visible behavior, availability, migrations, and known limitations where relevant.
- Update version fields in npm, Tauri, and Cargo, with both lockfiles. Run formatting, Windows CI, and packaging checks before release.
- Use an annotated stable SemVer tag `vX.Y.Z`. Use the complete dated changelog section for both the tag annotation and GitHub Release body. See [the release template](docs/templates/release.md).
- Publish the GitHub Release after checking the portable EXE, installer, signature, and `latest.json`. Keep an existing published release and its tag intact. Use a new version for follow-up fixes.

## Verification

Run `npm ci`, `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`, and `npm run build:portable` for changes affecting the application. Also run `npm run build:windows` for packaging changes. For metadata, playlist, or upgrade changes, exercise the affected path with a representative local fixture.
