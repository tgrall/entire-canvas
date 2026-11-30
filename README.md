# Entire canvas

A read-only Copilot canvas for searching and browsing Entire checkpoints and sessions, hosted trails and brain status. It uses the same Entire CLI primitives as [Entire for VS Code](https://github.com/entireio/entire-vscode), rather than accessing Entire's services directly.

See [Canvas commands and APIs](CLI-AND-API.md) for the complete integration inventory.

Licensed under the [MIT License](LICENSE). Bundled third-party components retain their own license notices.

The header displays the Entire wordmark in black or white to match the Copilot theme.

A small arrow immediately after the trail title opens it on Entire.com in a new tab.

The trail subtitle follows Entire's metadata row: colored status and type SVGs, priority glyphs, and assignee avatars and names. The SVG geometry is adapted from Entire's icon components. Missing priority and assignees appear as **No priority** and **Unassigned**. Assignee profiles load independently through the CLI's read-only API; failures show a retry without blocking the trail. These properties are display-only; edit them on Entire.com.

The unofficial Marvin loader follows the canvas theme and respects reduced-motion settings. To replace it, update `ui/loader.mjs` and `ui/loader.css` while keeping the `createLoader(message, { compact })` interface.

The selected change opens with Entire's agent status cards, ported from Entire.com's `ChangeAgents`, `MonitorGrid`, and `MonitorCard`. Each agent (for example **Code review** or **Slop**) shows its latest verdict in green or amber over its last six runs. A run in flight pulses in the rightmost column, and canceled or failed runs show ✕. Hover over a column to preview that run's value. Repository runner monitors follow the agents. The cards read `GET /api/v1/repos/{repository}/changes/{number}?agent_history=runs` through `entire api`. On open changes they refresh every 5 seconds while a run is queued or running and every 30 seconds otherwise, skipping refreshes while the canvas is hidden.

On open changes, the merge-readiness card starts with the trail's snapshot and refreshes independently through Entire's read-only mergeability endpoint. The card summarizes blockers, shows branch lag and gate status, and expands **Checks** to show CI runs or explain why none are listed. Use **Open in Entire** for merge, approval, and branch-update controls.

**View changes** sits in the branch comparison block and opens the selected change's Entire.com diff in a new tab.

**Fix open findings** is shown only after current open findings are confirmed for the selected change, regardless of the active findings filter; stale, resolved, and dismissed findings do not make it visible.

The **Memories** section below Sessions loads independently using the selected change's commit, checkpoint, and session provenance, including all memory pages. Expand a row to read its full text; superseded memories are struck through. Lookup errors remain visible with a retry option rather than showing an empty list.

The trail-wide **Timeline** in the left pane below the changes shows description, assignee, priority, status, comment, and change-membership events, grouped by day with actor avatars and timestamps. It loads independently in pages of 20. **Change activity** remains scoped to the selected change's commits and reviews. GitHub avatars load directly from `avatars.githubusercontent.com`, with initials used when unavailable.

## Install

The repository root is the extension package, following the same manifest and entry-point convention as [Arcade Canvas](https://github.com/github/awesome-copilot/tree/main/extensions/arcade-canvas) and [AI Credits Breakdown](https://github.com/github/awesome-copilot/tree/main/extensions/ai-credits-breakdown). No build or npm installation is required. Use a GitHub Copilot app version that supports extension canvases.

Ask Copilot in the app:

```text
Install this canvas extension for my user across all projects, using the name "entire":
https://github.com/tgrall/entire-canvas/tree/main
```

For a repository-only installation, ask to install the same URL into the current project instead. Installation reloads extensions; then ask Copilot to open the **Entire** canvas.

Keep the installed directory named `entire` so project/user precedence stays consistent. The installed folder includes its manifest, runtime modules, UI assets, MIT license, and bundled third-party license notices. The app supplies `@github/copilot-sdk`; do not install it separately. The manifest's `version: 1` is the package format version, not a release number.

Installing from `main` takes a snapshot of the current code, not an automatically updating checkout. Reinstall from the same URL to update. To pin an installation, replace `main` in the URL with a commit SHA.

For a manual user-wide installation into a new directory:

```sh
mkdir -p "${COPILOT_HOME:-$HOME/.copilot}/extensions"
git clone https://github.com/tgrall/entire-canvas.git "${COPILOT_HOME:-$HOME/.copilot}/extensions/entire"
```

For project scope, clone into `.github/extensions/entire` in the target repository instead. Reload extensions after installing. If you already have an installation, update it rather than cloning over it; a Git-cloned installation can be updated with `git -C "${COPILOT_HOME:-$HOME/.copilot}/extensions/entire" pull --ff-only`, followed by a reload.

## Package layout

| Path | Purpose |
| --- | --- |
| `copilot-extension.json` | Extension identity and package format version. |
| `extension.mjs` | Canvas registration, loopback HTTP routes, asset allowlist, and Copilot integration. |
| Root `.mjs` helpers | CLI execution, navigation, search, memories, and modules shared with the UI. |
| `ui/` | Canvas HTML, browser modules, styles, and vendored Markdown renderer with its license notices. |
| `assets/` | Entire wordmarks, canvas icon, and agent logos. |
| `test/` | Node tests for the backend, UI, and packaged asset routing. |
| `CLI-AND-API.md` | Exhaustive command and API inventory. |
| `LICENSE` | MIT license. |

The package is no longer nested under `.github/extensions/entire` in this source repository. That path is only an installation location in a consuming project. Root-level source files are not auto-discovered by Copilot; install a copy in one of the extension directories to run it.

## Development

Run the test suite from the repository root:

```sh
node --test test/*.test.mjs
```

There is no compilation step. After changes, update the installed copy and reload extensions. Keep the whole package together: `extension.mjs` loads the UI and assets relative to itself, independently of the current project directory.

## Requirements and usage

Install the [Entire CLI](https://docs.entire.io/installation) (0.12.0 or later) and Git. Reload Copilot extensions and open the **Entire** canvas, which starts on the **Trails** tab. The canvas uses the current Copilot session's working directory, including its worktree, for all CLI commands, Brain viewers, and terminals. It never substitutes another repository or the session's artifact directory.

For use across projects, install this package in `~/.copilot/extensions/entire` (or `$COPILOT_HOME/extensions/entire` when set), then reload extensions. The copy is independent of this worktree and must be updated after changes; a project's own `entire` extension takes precedence over the user copy.

If the CLI is missing or Entire is disabled, the canvas shows a connected, numbered setup checklist: install the CLI, enable tracking, and connect Copilot. Step **4: Use the Entire cloud platform** walks through signing in or creating an account with `entire login` (4.1), repository hosting (4.2), connecting this checkout (4.3), and publishing (4.4). Hosting defaults to **Create an Entire Repository**: create a project, which contains one or many repositories, then select it in the repository wizard; alternatively select **Mirror GitHub Repository**. Local recording begins for new agent sessions after hooks are enabled, independently of a cloud account.

Before the checklist, choose to follow the walkthrough or copy the **Entire enablement prompt** for an agent. The prompt guides CLI installation, session tracking and Copilot setup, login, selecting and connecting a project/repository, publishing, and setting up Brain (global plugin install, repository setup, and an optional connection to Entire). It asks before consequential changes and preserves an existing Git origin.

Expand a step to preview its commands and choose **Run in terminal** to execute that specific action in the session's project, or **Copy** to copy a command or the first-Trail agent prompt. Publishing requires session tracking to be enabled and this checkout's origin to be connected to Entire; the button explains any missing prerequisite. Every tutorial command reuses the current project terminal by default, without an extra readiness checkbox. Wait for the previous command to finish; choose the unchecked **Open in a new terminal** option only when a separate shell is needed. That terminal becomes the shared terminal for later commands. On macOS, the page offers Homebrew installation; macOS and Linux also offer Entire's official install script. Choosing **Run in terminal** is the only confirmation needed: there are no extra consent checkboxes. Actions that install software, change remotes, upload code, or can spend tokens show a short note beside the command. Repository names are validated; arbitrary commands and project paths cannot be supplied by the page.

Step **5: Create your first Trail with your agent** supplies an example prompt asking Copilot or another agent to create the Trail "Update the readme saying that this project has Joined the Rebellion", create a branch, update the README, push, attach the branch to the Trail, and open it. The prompt is not a shell command and never runs automatically. Step **6: Add repository memory with Brain** is optional and, like Step 4, has sub-steps: **6.1** installs the Brain plugin once for your user (`entire plugin install brain`, checked with `entire plugin list`), **6.2** sets up Brain on this repository, and **6.3** optionally connects it to Entire with `entire brain connect`. The **Brain** tab shows the same three sub-steps when Brain is missing. Once the local Brain is ready but disconnected, it shows only a collapsed **Connect Brain to Entire** section with the command and a **Run in terminal** button. Connected Brains show no setup section.

Read-only progress checkboxes update automatically every 10 seconds while the guide is visible, or with **Check progress**. A checkmark means verified completion, an unchecked box means something is missing, and a dash means a check could not be verified; errors remain visible. Opening a terminal never marks a step complete. Publishing is checked against the current branch's last-known origin tracking state, not a network fetch; the Trail check verifies that this repository has at least one Trail. Agent hooks apply to new agent sessions. Brain is a separate optional step; global plugin installation, repository setup and the hosted connection are checked separately, and its default setup action disables token-spending backfill and the watcher, with background updates separately opt-in.

Step 4 checks `entire auth status --json` and `entire repo view --json` once per guide opening, not on the ten-second timer. After login or a repository change, use **Recheck cloud status** inside Step 4. Sign-in collapses independently; Creating a project is optional: Step 4.2 is checked as soon as an Entire-native repository or GitHub mirror attached to this checkout is visible, and Step 4.3 is checked when origin is an `entire://` remote (the cloud status is then rechecked automatically). A signed-in user with an attached repository sees the whole group collapsed. Expand it to review the local origin and branch publishing checks: repository readiness alone does not prove a push.

An enabled repository without an `entire://` origin shows the checklist in **Trails**, including a new Entire repository or an existing GitHub mirror. Preserve an existing origin under an unused name before adding the Entire origin, and review visibility before uploading source code and recorded session logs. The guide stays open after connection so you can finish the path. The **Trails** tab rechecks the checkout immediately when clicked, so you can browse after connecting without waiting for the progress timer. **Browse Trails** (at the top and in Step 5) also rechecks before leaving; **Setup checklist** reopens the guide. **Brain** also shows setup guidance when its plugin or local brain is missing.

Checkpoints show the current branch's latest 100 results and their CLI detail. Use the filter icon to narrow those results by agent. Checkpoints, Sessions, Trails, and Findings share the same filter button and checked-option menu. Trails and hosted sessions require an `entire://` origin and a saved Entire login. Brain status requires the Entire brain plugin. Errors, including a missing CLI or plugin, are displayed in the canvas.

The **Sessions** tab groups hosted sessions by their last activity date (UTC) and shows each session's author avatar, agent, model, and checkpoint count when available. Filter by branch, author, agent, model, or review sessions, and use **Load more** for older results. **Local sessions** still requires an explicit load, because `entire session list` can prune session state idle for more than seven days.

Open a hosted session to read its transcript, fetched with `entire api --jurisdiction <j> /api/v1/repos/<id>/sessions/<sid>/transcript`. Turns show each prompt (with collapsible additional context and runtime tags), the final Markdown reply, and checkpoints. Intermediate messages and tool calls are grouped in a collapsible summary per turn. Expand the summary to browse them, then open a tool call to see its arguments or edit diff and result; **Expand tool calls** opens the groups and their tool details. The subagent list (`.../subagents`) loads after the transcript, and captured subagents remain visible outside the group. A subagent row fetches its own transcript and handback only when expanded, and nested subagents load the same way. Pending or failed transcripts and parsing warnings appear as notices. Selecting a local session shows `entire session info <id> --json`: last prompt, status, turns, tokens, and touched files.

Transcript prompts show the first checkpoint author's GitHub avatar when available; replies use Entire's agent logos. Initials are shown when an avatar or logo is unavailable.

The **Search** tab runs `entire search "<q>" --json --compact`, scoped to the configured repository. Use inline `author:`, `date:week` / `date:month`, and `branch:` filters, or the labeled filter fields. It requires Entire login and a CLI version supporting compact search. Ranked results show their type, ID, author, date, branch, and available match snippets, with the matching tab icon where available. Checkpoint and commit hits open checkpoint detail; session hits open session detail. **Back to search** restores the results. **Send to Copilot** queues the top five result IDs (or all when fewer), with their types, repositories, and query context, for read-only investigation in the current conversation. It does not modify Entire data.

The **Brain** tab summarizes memories, documents, conversations, freshness, source coverage, and background update status. Run `overview`, `brief`, `query`, `get`, or `multi-get` using the command form; results are displayed as readable records, with missing IDs explicitly reported alongside partial results. These commands require the Entire Brain plugin and an existing brain.

**View the brain** starts `entire brain viz --no-open --port 0`, waits for its loopback server, and opens it in the embedded Browser canvas. **Stop visualization** stops only that viewer, not background Brain updates. Viewers are shared only between panels for the same project directory, survive closing a panel, and stop when the extension exits. **Open dashboard in terminal** runs `entire brain dash` in a new native Terminal canvas using the session's project directory. The host chooses terminal placement; the extension cannot force a bottom split. Exit the dashboard using `q` or Ctrl+C.

Switch between open, closed, and all trails in the **Trails** view. The list groups trails into collapsible phase sections, with counts that update as more trails load. Open a trail and select a change to see its branches, merge gates, CI checks, sessions, and activity. The **Sessions** section loads independently and shows each session's title, agent, model, and step count; it does not include the Insights token chart. The trail list and activity feed fetch 20 rows at a time as you scroll, with a **Load more** button for manual loading.

Edit the trail number in the detail breadcrumb and press **Enter** to load that trail. Select a session in the trail detail to open it by ID in the **Sessions** tab. Use **Back to trail** to return to the same change, or **Open session in Entire** to view it on the site.

Copilot can drive an open panel with `open_trail {number, change?: {repository, number}}`, `open_session {sessionId}`, `open_checkpoint {id}`, and `show_findings {repository, change, status}`. Findings status is `open`, `resolved`, `stale`, `dismissed`, or `all`; `change` is the change number. Navigation reaches only the targeted panel through its token-protected polling endpoint. Actions return `{title, status, openFindingCount}` after reading Entire data; the count includes every open-findings page for the selected change (or every change when opening a whole trail). Session and checkpoint summaries use `null` for unavailable status and finding count. Invalid references and failed reads return errors without navigating. The extension tells Copilot to use these actions, rather than the Browser canvas, when a prompt asks to open a trail, session, checkpoint, or findings.

Drag the divider between the trail sidebar and change details to resize them. When the divider has keyboard focus, use the left and right arrow keys to resize; double-click the divider to reset it. On narrow canvases the panes stack.

Select the compact **Description** preview in the trail sidebar to read the full Markdown in the right pane. Markdown rendering uses the bundled [markdown-it](https://github.com/markdown-it/markdown-it) 15.0.3 browser build under the MIT license.

The selected change's **Findings** section starts with **Open** findings, grouped from highest to lowest severity. Each card shows its Markdown details inline. Changing the filter reloads findings for the selected change. More findings load 20 at a time and join their severity groups.

The ↗ arrow beside a finding’s file location opens the comment on the change’s diff at Entire.com.

**Fix open findings** queues one Copilot prompt for all current open findings on the selected change, regardless of the visible filter or loaded pages. It asks for one commit per finding and resolution in Entire only after the fix is verified.

**Fix me** queues a prompt in the current Copilot conversation: Address Entire finding `[id]` *"[description excerpt]"*, then mark it as resolved. The excerpt starts with the first 50 characters and adds `...` when truncated. If no description is available, the prompt uses just the ID. The button itself does not change the finding in Entire.

Resolved, stale, and dismissed findings display their status in the top-right corner. Open findings have no badge. **View conversation** loads replies and any status note on demand. Conversations are read-only.

Hover over or focus the **Findings** heading to see totals for the selected change. The totals load only on demand, independently of the visible findings list.

The canvas never enables Entire or changes checkpoints. As in the VS Code extension, explaining a checkpoint may fetch missing checkpoint data from the configured checkpoint remote. Trail commands use the Entire CLI's authenticated network access.
