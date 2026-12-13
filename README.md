# Hunkmunk

<img src="docs/assets/hunkmunk.png" alt="Hunkmunk mascot" width="128" height="128">

A VS Code extension for browsing Git history, reviewing diffs, staging changes, and managing branches, stashes, worktrees, and submodules. Built with TypeScript, React, and the Git CLI.

## Screenshots

Browse branches and merges while inspecting a commit’s changed files and diff.

![Commit history with branches, merges, tags, and a selected file diff](docs/assets/screenshots/history.png)

Review staged and unstaged changes, then compose your next commit.

![Local changes with staged and unstaged files, a code diff, and a commit message](docs/assets/screenshots/local-changes.png)

Select two branches to compare their snapshots.

![Comparison of main and a feature branch with changed files and a code diff](docs/assets/screenshots/branch-comparison.png)

## Run locally

Requires **VS Code 1.95+**, **Git 2.28+**, and **Node.js 20.19+**. Use **Node.js 22+** for VSIX packaging.

```sh
npm ci
```

In Run and Debug, select **Hunkmunk: Try sample repository** and press **F5**. This builds the extension, prepares a disposable repository, and opens an Extension Development Host. Run **Hunkmunk: Open Repository** there in a trusted workspace.

Choose **Hunkmunk: Try current workspace** to open this project instead. For another repository, use **File → Open Folder…** in the development host.

## Code map

| Path | Responsibility |
| --- | --- |
| `src/extension.ts` | Extension activation, VS Code integration, and webview request handling. |
| `src/git.ts`, `src/operations.ts` | Git queries, staging, commits, and branch/remote operations. |
| `src/` | Repository services, including rebase/merge, stashes, worktrees, submodules, and saved panel placement. |
| `src/types.ts` | Shared data and operation types. |
| `webview/` | React UI: history graph, sidebar, diffs, commit composer, and file trees. |
| `webview/rpc.ts` | Typed webview messaging and query hooks. |
| `tests/` | Unit tests, Git integration tests, and VS Code host checks. |
| `scripts/` | esbuild bundling and sample repository setup. |

## Commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Type-check and bundle into `dist/`. |
| `npm run watch` | Rebuild on changes; reload the development host to activate rebuilt code. |
| `npm run typecheck` | Check TypeScript without emitting files. |
| `npm test` | Run tests, including Git operations in temporary repositories. |
| `npm run demo` | Prepare or reuse `.hunkmunk-demo/`; preserves existing demo edits. |
| `npm run package:vsix` | Build an installable `hunkmunk-<version>.vsix` in the project root. |

Install the package with **Extensions: Install from VSIX…**. Packaging downloads `vsce` on first use and uses [EXTENSION.md](EXTENSION.md) as the extension description. This README stays focused on the repository.

## CI and releases

GitHub Actions runs tests and builds a VSIX for every pull request and push to `main`. Download the `hunkmunk-vsix` artifact from the CI run to install that build.

To release, create and publish a GitHub release with a tag such as `v1.2.3` or `1.2.3`. The release workflow checks out that tag, sets the package and lockfile versions to `1.2.3`, runs tests, builds `hunkmunk-1.2.3.vsix`, and attaches it to the release. The release title can be any text; the tag determines the version. Draft releases build when published. Tags must have three numeric components; prerelease status can be selected on the GitHub release while keeping the tag numeric.

Version changes happen only in the build workspace. The workflow does not commit version changes or publish to the VS Code Marketplace. Release uploads use the built-in `GITHUB_TOKEN`; no additional secrets are required.

## Further reading

- [Development guide](docs/development.md): sample walkthrough, packaging, activation smoke test, and icon regeneration.
- [Usage guide](docs/guide.md): workflows, shortcuts, branch symbols, and Git operation details.
- [Extension overview](EXTENSION.md): user-facing features and getting started.
