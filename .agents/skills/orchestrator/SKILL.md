---
name: orchestrator
description: Run or preview a numbered Awapi release task range in visible Herdr Desktop tabs with separate Copilot CLI models for Analyze, Build and Validate. Use for /orchestrator, including requests to resume a range.
---

# Orchestrator

Run from the repository root in **Herdr Desktop** (`hc`, not the older
`herdr` TUI). Use only the [controller](../../../scripts/orchestrator.py).
Never substitute internal subagents, background-only workers or a VS Code
terminal. Do not parse the full [checklist](../../../docs/v0.6.0-todo.md)
or edit it yourself.

## Before running

- Require Python 3.10+, Git, `hc`, authenticated native Copilot CLI
  (`copilot.exe` on Windows), and project dependencies. Real execution needs
  `HC_TERMINAL_ID` and the caller's `herdr.space` label. No optional Herdr
  skill installation is required. See [Desktop labels](https://github.com/herdrdev/herdr-app/blob/master/src/SKILL.md)
  and [hc run](https://github.com/herdrdev/herdr-core/blob/master/docs/commands.md#hc-run).
- Use a trusted, dedicated, clean checkout. Real runs use `--allow-all`
  and `--autopilot` in every worker and make **one local commit per
  validated task**. Do not run on an untrusted checkout. Never auto-commit
  setup work, stash user edits, push, tag, publish or run a second controller.
- Read the inclusive first and last numbers and three Copilot model IDs from
  the request. A single task uses the same number twice. Map unambiguous
  display names to IDs, e.g. Opus 5.5 medium -> `claude-opus-5.5:medium`.
  Confirm missing or uncertain choices; never silently substitute another
  model. `/autopilot` in the prompt indicates intent, not a second shell command.

## Run

Example request: `/orchestrator /autopilot work on 001 to 004. Analyze:
claude-opus-5.5 medium; Build: gemini-4-neon; Validate: gpt-6.3-astra`.

First preview with `python scripts/orchestrator.py 001 004`. This is offline
and read-only. Stop for preview-only requests or unresolved dependencies.
Do not extend the range. For an explicit execution request run:

```text
python scripts/orchestrator.py 001 004 --analyze claude-opus-5.5:medium --build gemini-4-neon --validate gpt-6.3-astra --run
```

Use the supplied values in place of these examples. Wait for this one
process; for long ranges use the terminal's asynchronous execution and
completion notification, not repeated launches. The Python process handles
progress, dependencies, prompts, handoffs and commits. Each phase runs in a
new named tab in the caller's space. Report only completed IDs, commit IDs,
failures and next action.

The Dependencies column is authoritative. Analysis can add prerequisites,
never remove them. The controller checks IDs and cycles, defers work until
prerequisites are done, and reruns analysis against the updated code. If a
new prerequisite is outside the range, report the blocker and wait for an
explicit new range. A deferred task is `todo`, not an interrupted `doing`
task: run the new range normally, without `--resume`.

## Recovery

On failure stop. Identify the named tab, read the reason and check `git status`.
Timeout, interruption or loss of the controller does **not** stop the worker.
Confirm both have stopped before resuming. Never automatically remove a lock.
The Git metadata directory `awapi-v0.6.0` holds local handoffs and a PID lock.
If a crash left the lock, ask the user to verify the PID and remove only
the stale lock. Do not share these local files.

With user approval rerun the same command with `--resume` to repeat the
unfinished phase, skipping done work. If validation found defects, include
its findings in the next build by passing `--resume --retry-build` after
reviewing the partial changes. Do not retry a still-running phase or accept
unrelated changes. Never fake manual evidence, bypass gates or mark a
failed task complete.
