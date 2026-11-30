# Canvas commands and APIs

This inventory covers the canvas package at the repository root (`extension.mjs`, its helper modules, and `ui/`), including automatic reads, user-initiated terminal commands, Entire API calls, and its local and Copilot interfaces. Placeholders such as `<repo-id>` and `<change>` represent validated runtime values; optional arguments are shown in brackets. Commands run in the current project directory. Entire API requests use `entire api` with the indicated method and target; jurisdiction-scoped requests pass `--jurisdiction <jurisdiction>`. API calls made internally by the Entire CLI itself are not enumerated here.

| Kind | Command or API | Why / when used |
| --- | --- | --- |
| CLI, automatic | `which entire` | Find the CLI on `PATH`; executable checks also search known installation paths. |
| CLI, automatic | `git remote get-url origin` | Identify the current origin and whether it is an `entire://` repository. |
| CLI, automatic | `git status --porcelain=v2 --branch --untracked-files=no` | Check whether the current branch matches its last-known origin tracking branch during setup. |
| CLI, automatic | `entire status --json` | Read repository enablement and agent hooks for the overview and setup progress. |
| CLI, automatic | `entire checkpoint explain --json --limit 100 --no-pager` | Load the latest checkpoints for the overview when tracking is enabled. |
| CLI, automatic | `entire checkpoint explain --checkpoint <id> --no-pager [--json]` | Load checkpoint detail in both readable text and JSON metadata; the navigation action also uses it. |
| CLI, automatic | `entire checkpoint explain --commit <sha> --no-pager [--json]` | Resolve a search result for a commit to checkpoint detail in text and JSON. |
| CLI, automatic | `entire session list --json` | Explicitly load local sessions; this CLI command may prune session state idle for over seven days. |
| CLI, automatic | `entire session info <id> --json` | Display local session metadata. |
| CLI, automatic | `entire search <query> --json --compact [--author=<author>] [--date=<week-or-month>] [--branch=<branch>]` | Search the configured repository and display compact ranked results. |
| CLI, automatic | `entire auth status --json` | Check sign-in during cloud setup. |
| CLI, automatic | `entire repo view --json` | Check whether an Entire-native repository or GitHub mirror is attached and report its hosting status. |
| CLI, automatic | `entire plugin list` | Check whether the Brain plugin is installed during setup. |
| CLI, automatic | `entire brain status --json` | Display Brain status and verify local setup and hosted connection. |
| CLI, automatic | `entire trail list --project <project> --repo <repo> --limit 1 --json` | Check whether the repository has a Trail during setup. |
| CLI, automatic | `entire trail list --project <project> --repo <repo> [--status <open-or-closed>] --json --limit 20 [--page-token=<token>]` | Browse paginated Trails; the all-status view omits `--status`. |
| CLI, automatic | `entire trail show <trail> --project <project> --json` | Load a Trail and its changes, including for canvas navigation. |
| CLI, automatic | `entire trail show <repository>/<change> --project <project> --json` | Resolve a change to its Trail for findings navigation. |
| CLI, automatic | `entire trail sessions <repository>/<change> --project <project> --json` | Load sessions associated with a selected change. |
| CLI, automatic | `entire trail finding list <repository>/<change> --project <project> --json --status <status> --freshness <freshness> --limit 20 [--include-dismissed] [--cursor=<cursor>]` | Load filtered finding pages, counts, and open-finding totals for navigation. |
| CLI, automatic | `entire trail timeline <repository>/<change> --project <project> --json --limit 20 [--page-token=<token>]` | Load the selected change's paginated activity. |
| CLI, user-initiated | `entire brain overview --json` | Show the Brain overview from the command form. |
| CLI, user-initiated | `entire brain brief --json -- <text>` | Generate a Brain brief for the entered task. |
| CLI, user-initiated | `entire brain query --json -- <text>` | Query the Brain with the entered text. |
| CLI, user-initiated | `entire brain get --json -- <id>` | Retrieve a Brain item. |
| CLI, user-initiated | `entire brain multi-get --json -- <id>...` | Retrieve multiple Brain items and report missing IDs. |
| CLI, user-initiated | `entire brain viz --no-open --port 0` | Start the local Brain visualization; the canvas checks its loopback URL and opens it in the Browser canvas. |
| CLI, user-initiated | `entire brain dash` | Open the interactive Brain dashboard in a project terminal. |
| CLI, setup terminal | `brew install --cask entireio/tap/entire` | Install the Entire CLI and Git remote helper on macOS using Homebrew. |
| CLI, setup terminal | `bash -o pipefail -c 'curl -fsSL https://entire.com/install.sh \| bash'` | Download and run the official installer on macOS or Linux. |
| CLI, setup terminal | `entire version` | Verify the CLI installation. |
| CLI, setup terminal | `entire enable` | Start interactive session tracking setup. |
| CLI, setup terminal | `entire agent list && entire agent add copilot-cli` | Inspect configured agents and install Copilot CLI hooks. |
| CLI, setup terminal | `entire session current` | Inspect the current recorded session. |
| CLI, setup terminal | `entire login` | Sign in or create an Entire account. |
| CLI, setup terminal | `entire project create` | Create an Entire project. |
| CLI, setup terminal | `entire repo create` | Create an Entire-native repository. |
| CLI, setup terminal | `entire repo mirror add` | Create a GitHub repository mirror on Entire. |
| CLI, setup terminal | `git remote rename origin <backup> && entire repo remote add origin <repository> && git remote -v` | Optionally preserve the existing origin, connect the checkout to Entire, and display remotes. The rename is omitted when no backup is supplied. |
| CLI, setup terminal | `git push -u origin HEAD` | Publish the current branch to Entire, potentially including recorded session logs. |
| CLI, setup terminal | `entire trail create --title=<title>` | Create a Trail and publish its branch. |
| CLI, setup terminal | `entire plugin install brain` | Install the Brain plugin for the user. |
| CLI, setup terminal | `entire plugin list` | Explicitly check installed plugins. |
| CLI, setup terminal | `entire brain setup --no-backfill --no-daemon` | Build the local Brain without backfill or a background watcher. |
| CLI, setup terminal | `entire brain connect` | Connect and initially sync the local Brain with Entire. |
| CLI, setup terminal | `entire brain setup --backfill --daemon` | Opt into Brain backfill and a machine-wide watcher; background distillation can spend agent tokens. |
| Entire API | `GET /api/v1/repos/{repo_id}` via `entire api --to core` | Resolve the configured repository ID and jurisdiction for hosted session listing and session navigation. `{repo_id}` is the CLI's literal substitution placeholder. |
| Entire API | `GET /api/v1/<project>/trails/<trail>` | Load Trail assignee profiles independently of Trail detail. |
| Entire API | `GET /api/v1/<project>/trails/<trail>/timeline?per_page=20[&cursor=<cursor>]` | Load paginated Trail-wide timeline events. |
| Entire API | `GET /api/v1/repos/<repo-id>/changes/<change>` | Read change status and review readiness; also derive change membership for memory lookup. |
| Entire API | `GET /api/v1/repos/<repo-id>/changes/<change>/mergeability` | Refresh merge gates and readiness for an open change. |
| Entire API | `GET /api/v1/repos/<repo-id>/changes/<change>?agent_history=runs` | Load agent and monitor cards, including run history. |
| Entire API | `GET /api/v1/repos/<repo-id>/changes/<change>/discussions/<discussion-id>` | Load finding discussion messages and the status note. |
| Entire API | `GET /api/v1/repos/<repo-id>/sessions?scope=all&limit=30&includeFacets=true[&branch=...&authorFacet=...&agent=...&model=...&isReview=...&cursor=...]` | List hosted sessions with facets, filters, and pagination. |
| Entire API | `GET /api/v1/repos/<repo-id>/sessions/<session-id>` | Resolve and validate hosted session details for canvas navigation. |
| Entire API | `GET /api/v1/repos/<repo-id>/sessions/<session-id>/transcript` | Load a hosted session transcript, checkpoints, and token usage. |
| Entire API | `GET /api/v1/repos/<repo-id>/sessions/<session-id>/subagents?limit=200[&cursor=<cursor>]` | List all pages of captured subagents. |
| Entire API | `GET /api/v1/repos/<repo-id>/sessions/<session-id>/subagents/<subagent-id>/transcript` | Load a selected subagent's transcript and handback. |
| Entire API | `GET /api/v1/git/repos/<repo-id>/commits?ref=<head>&notRef=<base>&pageSize=200&parseTrailers=true[&pageToken=<token>]` | Collect change commits and checkpoint trailers for memory provenance. |
| Entire API | `POST /api/v1/repos/<repo-id>/commits:resolve-rows` | Resolve batches of commit SHAs to checkpoints and sessions for memory provenance. |
| Entire API | `POST /api/v1/repos/<repo-id>/brain/memories/queries` | Query paginated memories associated with the change's commits, checkpoints, sessions, and merged change ID. Both POST endpoints send JSON using `entire api --input <temporary-file>`. |
| Local HTTP | `GET /<token>/overview` | Return project status, origin and checkpoints. |
| Local HTTP | `GET /<token>/setup-cloud` | Check authentication and repository hosting. |
| Local HTTP | `GET /<token>/setup-progress` | Return setup checks and whether the shared terminal is open. |
| Local HTTP | `POST /<token>/setup-terminal` | Open or reuse a terminal for an explicitly selected setup action. |
| Local HTTP | `GET /<token>/search` | Run a search and record its revision. |
| Local HTTP | `POST /<token>/send-search` | Queue the current top search results for Copilot investigation. |
| Local HTTP | `GET /<token>/navigation` | Poll for pending native canvas navigation. |
| Local HTTP | `GET /<token>/trails`, `/trail`, `/change-trail` | List Trails, load Trail detail, or resolve a change to a Trail. |
| Local HTTP | `GET /<token>/trail-assignees`, `/trail-activity` | Load Trail assignee profiles or Trail-wide timeline pages. |
| Local HTTP | `GET /<token>/change-activity`, `/change-sessions`, `/change-findings`, `/finding-status-page` | Load change activity, sessions, findings, or finding status/count pages. |
| Local HTTP | `GET /<token>/change-memories`, `/change-mergeability`, `/change-agents`, `/finding-discussion` | Load change memories, merge readiness, agent cards, or a finding discussion. |
| Local HTTP | `GET /<token>/hosted-sessions`, `/hosted-session`, `/session-transcript`, `/session-subagents` | List or inspect hosted sessions, transcripts, and subagents. |
| Local HTTP | `GET /<token>/sessions`, `/local-session`, `/checkpoint` | Load local sessions, a local session's metadata, or checkpoint detail. |
| Local HTTP | `GET /<token>/brain`, `/brain-viewer`, `/brain-command` | Read Brain status, visualization process state, or an allowed Brain command result. The command form normally uses `POST /brain-run`. |
| Local HTTP | `POST /<token>/brain-view`, `/brain-stop`, `/brain-dash`, `/brain-run` | Start or stop visualization, open the dashboard, or run an allowed Brain query. |
| Local HTTP | `POST /<token>/fix-finding`, `/fix-open-findings` | Queue a Copilot prompt for one finding or all open findings; the canvas does not resolve them itself. |
| Copilot SDK | `joinSession`, `createCanvas`, session start and prompt hooks | Register the Entire canvas and provide native-navigation guidance. |
| Copilot SDK | `session.rpc.metadata.snapshot()` | Resolve the project working directory when the canvas open context does not provide it. |
| Copilot SDK | `session.rpc.canvas.listOpen()` | Check whether the shared setup terminal is open. |
| Copilot SDK | `session.rpc.canvas.open()` | Open or reuse setup terminals, open the Brain dashboard terminal, or open the Brain visualization browser. |
| Copilot SDK | `session.send()` | Queue search investigation and finding-fix prompts in the current Copilot conversation. |
| Canvas action | `refresh {}` | Return repository status and checkpoints for the open panel. |
| Canvas action | `open_trail {number, change?}` | Open a Trail, optionally selecting a change, and return a summary and open-finding count. |
| Canvas action | `open_session {sessionId}` | Open a hosted session and return its summary. |
| Canvas action | `open_checkpoint {id}` | Open a checkpoint and return its summary. |
| Canvas action | `show_findings {repository, change, status}` | Open a change's findings with the requested status filter and return a summary. |

Automatic CLI reads use the current checkout and suppress interactive Git prompts. Setup-terminal commands run only when selected in the guide; the terminal first changes to the project directory and may add the resolved CLI directory to `PATH`. The local HTTP server binds to loopback and uses a per-instance token; state-changing POST routes require an action header. `entire api` is also a CLI command, and its concrete calls are listed individually above. Documentation links and links opening Entire.com are navigation destinations, not data APIs.
