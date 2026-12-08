# Hunkmunk implementation plan

Status: History, staging, commits, branches, and remote operations implemented. See the [development walkthrough](../README.md) to try it in VS Code.

## Goal

Create a visual VS Code Git extension that connects repository history to commit details, changed files, and diffs in one workspace. Provide a separate Local Changes view for inspecting working-tree and staged changes and managing the Git index.

The first milestone is to press F5, open a sample repository, browse its graph, inspect commit changes below, then switch to Local Changes and stage files.

## Proposed layout

The extension opens in an editor tab with repository navigation on the left, the commit graph above, and changed files and a diff below.

```text
┌─────────────────┬──────────────────────────────────────────┐
│ Local Changes   │ Commit graph   Message   Author   Date   │
│                 │  ●──╮         Latest commit             │
│ Branches        │  │  ●         Feature work              │
│   main          │  ●──╯         Earlier commit            │
│   feature       ├──────────────────────────────────────────┤
│                 │ Changed files │ Diff                    │
│                 │               │                         │
└─────────────────┴───────────────┴──────────────────────────┘
```

Selecting Local Changes switches the main area to staged and unstaged files with an adjacent diff.

```text
┌──────────────────────┬────────────────────────────────────┐
│ Unstaged changes     │ Diff for selected file             │
│   file.ts       [+]  │                                    │
│                      │                                    │
│ Staged changes       │                                    │
│   other.ts      [−]  │                                    │
└──────────────────────┴────────────────────────────────────┘
```

## 1. Scaffold the extension

- Create a TypeScript extension with a `Hunkmunk: Open Repository` command.
- Build a React/TypeScript UI in an editor-tab webview, using VS Code theme colors.
- Run Git commands in the extension host and connect the UI through typed messages.
- Use a webview panel to support the graph, resizable split panes, and embedded diffs.
- Separate repository discovery, Git execution, graph layout, and UI state so each can be maintained and tested independently.
- Discover Git repositories in workspace folders and offer a repository selector when more than one is available. Show a useful empty state when none is found.
- Validate messages from the webview, restrict its content security policy, and render commit messages and filenames as text.
- Invoke Git with argument arrays rather than shell interpolation, and treat file paths as literal paths.
- Require a trusted workspace for Git operations and report a missing Git executable clearly.

Reference: [VS Code Webview API](https://code.visualstudio.com/api/extension-guides/webview).

## 2. Build the linked history view

- Display colored graph lanes, merge connections, branch labels, commit messages, authors, and dates.
- Update the changed-file list when a commit is selected.
- Update the adjacent diff when a file is selected, without leaving the view.
- Support resizable panes, loading states, and preserved selection.
- Initially show merge commit changes against the first parent.

### History data and selection behavior

- Load commit hashes, parent hashes, ref names, author information, timestamps, and subjects. Use topological ordering so parent relationships remain consistent with graph rows.
- Compute graph lanes from parent relationships, including branches and merges. Handle edges that continue beyond the loaded history and load more commits in bounded batches.
- Use commit hashes and file paths as selection identifiers. Keep repository, selected commit, selected file, and comparison base explicit in UI state.
- Compare ordinary commits with their parent, root commits with an empty tree, and merge commits with their first parent. Label the comparison base in the details pane.
- Show commit metadata and file status, including additions, modifications, deletions, and renames.
- Cancel or ignore outdated responses when users switch commits or files quickly, so details always match the visible selection.
- Preserve history selection and scroll position when switching to Local Changes and back.

### Diff presentation

- Start with an embedded unified text diff showing old/new line numbers, additions, deletions, and unchanged context.
- Support added and deleted files with an empty comparison side, and show the old and new names for renames.
- Show an explanatory state for binary files and cap large diff output to keep the UI responsive.
- Keep historical diffs read-only. Stage and unstage controls belong to Local Changes.

## 3. Build Local Changes

- Provide a separate navigation entry with a change count.
- Show distinct staged and unstaged file lists, including untracked files.
- Embed the selected file's diff with per-file stage and unstage actions.
- Provide stage-all and unstage-all actions.
- Correctly represent files that have both staged and unstaged edits.
- Refresh after actions and external repository changes.
- Start with whole-file staging; add hunk and line staging in a later iteration.

### Working-tree and index semantics

- Read machine-readable, null-delimited Git status output so spaces, Unicode, and newline characters in paths are handled correctly.
- For unstaged tracked files, compare the index with the working tree. For staged files, compare HEAD with the index. In a repository without commits, use an empty tree as the staged comparison base.
- Show untracked text files as additions. Respect Git ignore rules.
- Allow the same file to appear in both lists when it has staged and unstaged edits. Selecting each entry must display the corresponding comparison.
- Stage whole-file additions, edits, deletions, and renames. Unstaging must preserve working-tree content and work before the first commit.
- Define stage-all as staging all non-ignored changes in the selected repository. Define unstage-all as clearing its staged changes while preserving working-tree content.
- Display conflicted files explicitly and defer conflict resolution controls to a later iteration.
- Serialize index mutations per repository, disable duplicate actions while pending, and refresh status and the affected diff after completion.
- Watch working-tree and Git metadata changes with debouncing, refresh on window focus, and provide a manual refresh action. Handle worktrees where `.git` is a file.
- Keep selection after refresh when its entry still exists; otherwise select a nearby entry or show an empty state.
- Report Git failures with enough context to recover, including index lock errors, without claiming an action succeeded.

### Usability

- Support keyboard navigation between commits, files, and actions, with visible focus and accessible labels.
- Use theme colors and text/status indicators so meaning does not depend on graph or diff colors alone.
- Persist pane sizes and distinguish loading, empty, and error states.

## 4. Make the extension easy to try

- Add `.vscode/tasks.json` with build and watch tasks.
- Add `.vscode/launch.json` so F5 builds and opens an Extension Development Host.
- Provide a disposable sample repository containing branches, merges, and local changes.
- Write a README with launch instructions and a short walkthrough.
- Bundle both the extension host and webview assets through build/watch tasks, with source maps and build error reporting.
- Make the F5 configuration wait until the initial build succeeds and load the compiled extension from the project.
- Add a repeatable sample-repository setup command that writes to a dedicated disposable directory and never resets the developer's repository.
- Include a root commit, diverging branches, a merge, staged and unstaged edits to the same file, an untracked file, and a deletion in the sample repository.

## 5. Verify the core behavior

- Test graph relationships and Git operations against temporary repositories.
- Check commit and file selection, staging, renames, empty repositories, and filenames containing spaces.
- Smoke-test extension activation and the development launch configuration.
- Verify root and merge commit comparisons, graph continuation across history batches, and stale-response handling during rapid selection changes.
- Verify stage/unstage behavior before the first commit, partially staged files, tracked deletions, renames, unusual paths, and failed Git commands.
- Check theme integration, keyboard navigation, and bounded behavior for large histories and diffs.

Reference: [VS Code extension testing](https://code.visualstudio.com/api/working-with-extensions/testing-extension).

## Second milestone — branches, remotes, and commits

- List local branches and group remote branches by remote. Load refs independently of the visible history page. Show the checked-out branch and its upstream.
- Provide context menus on repository, branch, commit, and file controls. Keep actions specific to the selected item and support opening menus with the keyboard.
- Check out a local branch, or create a local tracking branch from a selected remote branch. Surface Git errors when a switch would overwrite local work.
- Fetch a chosen remote, fast-forward the current branch from its upstream, push a selected local branch to its upstream, or publish it to a chosen remote and set tracking.
- Add a commit message field and optional description to Local Changes. Commit the staged snapshot, retain unstaged edits, and preserve the draft if Git fails.
- Refresh history, branch labels, and local changes after an operation. Keep operations on one repository from racing each other.

### Second milestone acceptance criteria

1. A fresh sample contains two local branches with upstreams, an incoming commit to fetch and pull, and a remote-only branch available for tracking checkout.
2. A commit on `main` appears in the graph and pushing advances `origin/main`. Fetch updates a remote-tracking ref and pull advances a checked-out local branch.
3. A remote branch can be checked out as a new local branch with an upstream. Local branch menus allow returning to `main`.
4. The sample transfer workflow runs entirely on the local filesystem. Preparing an existing sample preserves staged and unstaged content.

## Follow-up scope

- Hunk and line staging.
- Conflict resolution.

## First milestone acceptance criteria

1. Pressing F5 builds the extension and opens an Extension Development Host.
2. The Hunkmunk command opens the repository view.
3. The sample repository displays branches and merges in the commit graph.
4. Selecting a commit updates the changed files below it.
5. Selecting a changed file displays its diff in the adjacent pane.
6. Local Changes displays staged, unstaged, and untracked files.
7. Staging and unstaging files updates both the UI and the repository index.
8. A file with both staged and unstaged edits shows the correct diff in each list, and unstaging preserves working-tree edits.
9. Refreshing or switching views preserves valid selections, and delayed responses cannot overwrite a newer selection.
10. Empty repositories, binary files, conflicts, and Git failures display clear states without breaking navigation.
