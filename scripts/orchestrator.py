"""Sequential Copilot workers in visible Herdr Desktop terminals (Python 3.10+)."""

import argparse
import base64
from dataclasses import dataclass
from datetime import date
import hashlib
from graphlib import TopologicalSorter
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import uuid

ROOT = Path(__file__).resolve().parents[1]
PLAN = Path("docs/v0.6.0-todo.md")
PHASES = "ABV"
FEATURE_IDS = frozenset(range(1, 41)) - {7}
SETUP = {"scripts/orchestrator.py", "scripts/test_orchestrator.py", ".agents/skills/orchestrator/SKILL.md"}
ROW = re.compile(
    r"^\| (\d{3}) \| (\w+) \| (\w+) \| (\w+) \| (\w+) \| ([^|\n]+) \| "
    r"\*\*([A-Z]+-\d+) — ([^\n]+?)\.\*\*[^\n]* \|$", re.M
)


@dataclass
class Task:
    number: int
    key: str
    title: str
    row: str
    needs: set[int]
    states: list[str]

    def dependencies(self):
        if self.needs == FEATURE_IDS:
            return "001-040"
        return ", ".join(f"{n:03}" for n in sorted(self.needs)) or "-"

    def description(self):
        return self.row.split(" | ", 6)[-1][:-2]

    def render(self):
        done = self.states == ["done"] * 3
        status = "done" if done else "todo" if self.states == ["todo"] * 3 else "doing"
        phases = " | ".join(self.states)
        return f"| {self.number:03} | {status} | {phases} | {self.dependencies()} | {self.description()} |"


def parse(text):
    tasks = {}
    keys = set()
    valid = {("done",) * n + ("todo",) * (3 - n) for n in range(4)}
    valid.update(("done",) * n + ("doing",) + ("todo",) * (2 - n) for n in range(3))
    for match in ROW.finditer(text):
        num, _, a, b, v, deps, key, title = match.groups()
        row = match.group()
        needs = set(FEATURE_IDS) if deps == "001-040" else set() if deps == "-" else set(map(int, deps.split(",")))
        task = Task(int(num), key, title, row, needs, [a, b, v])
        if (task.number in tasks or key in keys or (a, b, v) not in valid
                or row != task.render()):
            raise ValueError(f"Invalid or duplicate checklist entry: {num} {key}")
        tasks[task.number] = task
        keys.add(key)
    if set(tasks) != FEATURE_IDS | {41, 42, 43} or len(re.findall(r"^\| \d+", text, re.M)) != len(tasks):
        raise ValueError("Expected v0.6.0 tasks 001..043 excluding retired task 007")
    for n, required in {41: FEATURE_IDS, 42: {41}, 43: {42}}.items():
        if not required <= tasks[n].needs:
            raise ValueError(f"Missing release prerequisites for {n}")
    check_graph(tasks)
    return tasks


def check_graph(tasks):
    for task in tasks.values():
        if not task.needs <= tasks.keys():
            raise ValueError(f"Unknown dependency for {task.key}: {task.needs - tasks.keys()}")
    TopologicalSorter({n: t.needs for n, t in tasks.items()}).prepare()


def schedule(tasks, first, last, defer_validation=False):
    if not 1 <= first <= last <= 43:
        raise ValueError("Choose an inclusive range within 001..043")
    selected = [tasks[n] for n in range(first, last + 1) if n in tasks]
    if not selected:
        raise ValueError("Task 007 was retired")
    done = {t.number for t in tasks.values() if t.states[-1] == "done"}
    if defer_validation:
        if last >= 41:
            raise ValueError("Release gates require validation")
        done.update(t.number for t in selected if t.states[1] == "done")
    pending = [t for t in selected if t.number not in done]
    result = []
    while pending:
        ready = next((t for t in pending if t.needs <= done), None)
        if not ready:
            raise ValueError("Unmet dependencies: " + "; ".join(
                f"{t.key} needs {', '.join(f'{n:03} {tasks[n].key}' for n in sorted(t.needs - done))}"
                for t in pending))
        result.append(ready)
        pending.remove(ready)
        done.add(ready.number)
    return result


def git(*args):
    return subprocess.check_output(["git", "--no-pager", *args], encoding="utf-8")


def snapshot():
    if git("diff", "--cached", "--name-only"):
        raise ValueError("Index is not empty; review staged files before continuing")
    paths = git("diff", "--no-renames", "--name-only", "-z").split("\0")
    paths += git("ls-files", "--others", "--exclude-standard", "-z").split("\0")
    files = {}
    for name in filter(None, paths):
        if name == PLAN.as_posix():
            continue
        path = Path(name)
        if path.is_symlink() or (path.exists() and not path.is_file()):
            raise ValueError(f"Review special file manually: {name}")
        files[name] = hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None
    return files


def write(path, text):
    tmp = path.with_name(path.name + "." + uuid.uuid4().hex)
    tmp.write_text(text, encoding="utf-8", newline="\n")
    tmp.replace(path)


def model_args(spec):
    model, _, effort = spec.partition(":")
    if not re.fullmatch(r"[a-zA-Z0-9][\w./-]*", model) or (
        effort and effort not in "none minimal low medium high xhigh max".split()
    ):
        raise ValueError(f"Expected a Copilot model ID with optional :effort, got {spec}")
    return ["--model", model] + (["--reasoning-effort", effort] if effort else [])


def desktop():
    parent = os.getenv("HC_TERMINAL_ID")
    if not parent:
        raise ValueError("Run from a Herdr Desktop terminal (HC_TERMINAL_ID missing)")
    info = json.loads(subprocess.check_output(["hc", "get", parent, "--json"]))
    space = info.get("labels", {}).get("herdr.space")
    if not space:
        raise ValueError("No herdr.space label on caller; refusing to launch hidden workers")
    program = shutil.which("copilot.exe" if os.name == "nt" else "copilot")
    if not program:
        raise ValueError("Install the native Copilot CLI and put it on PATH")
    return parent, space, program


def worker(context, task, phase, model, state, directory):
    name = f"aw-{task.number:03}-{phase.lower()}-{uuid.uuid4().hex[:8]}"
    report = directory / (name + ".json")
    role = {
        "A": "Analyze only. Inspect existing code, outline changes, risks and tests. No repository edits. "
             "Identify additional mandatory prerequisites from the task index, not nice-to-haves. "
             "Include a dependencies array of integer task IDs in the JSON report; [] if none.",
        "B": "Build only. Implement this task, adjacent tests and related docs. Run focused tests.",
        "V": "Validate only. Inspect all changes, test acceptance criteria independently, run focused tests "
             "and pnpm run typecheck for code. No repository edits. Fail if any required evidence is missing. "
             "Summarize actual commands/results and any manual evidence in one short line.",
    }[phase]
    prompt = (
        f"{role}\nTask {task.number:03}, dependencies {task.dependencies()}: {task.description()}\n"
        f"Prior handoffs: {json.dumps(state['reports'], ensure_ascii=False)}\n"
        "Follow AGENTS.md. No delegation, orchestrator, staging, commits, pushing or publishing. "
        "Do not edit the release checklist; its controller handles status, evidence and closure. "
        "Write your final report as UTF-8 JSON to this exact local file: "
        f"{report}\nSchema: {{\"ok\":true,\"summary\":\"specific findings or evidence\",\"files\":[]}}. "
        "Use ok=false and explain blockers if incomplete. For B list ALL changed repo-relative file paths "
        "using / separators. For A and V use an empty array. No secrets. Then exit."
    )
    if phase == "A":
        index = parse(PLAN.read_text(encoding="utf-8"))
        prompt += "\nTask index:\n" + "\n".join(f"{n:03} {t.title}" for n, t in index.items())
    if phase == "V" and "baseline" in state:
        prompt += ("\nValidate this task against the combined uncommitted batch. Other tasks and "
                   "controller setup changes are present. Do not edit any repository files.")
    elif "baseline" in state:
        prompt += ("\nDeferred validation: earlier tasks have uncommitted changes. Preserve them, "
                   "do not edit controller files, and report only files changed by THIS task, "
                   "including shared files you modify. Do not run the Validation stage.")
    data = launch(context, name, task.key, model, prompt, report)
    if not isinstance(data, dict) or not isinstance(data.get("summary"), str) or not data["summary"].strip():
        raise ValueError(f"Missing handoff from {name}")
    print(f"{name}: {data['summary']}", flush=True)
    if data.get("ok") is not True:
        if phase == "V":
            write(directory / f"{task.number:03}-feedback.json", json.dumps(data))
        raise ValueError(f"{name} did not pass; inspect its report: {report}")
    return data


def launch(context, name, label, model, prompt, report):
    parent, space, program = context
    print(f"{name} {label} {model}", flush=True)
    result = subprocess.run([
        "hc", "run", "--parent", parent, "--label", f"herdr.space={space}",
        "--cwd", str(Path.cwd()), "--name", name, "--no-notify", "--timeout", "7200",
        "--", program, *model_args(model), "--allow-all", "--autopilot", "--no-ask-user", "-p", prompt,
    ], stdout=subprocess.DEVNULL)
    if result.returncode:
        raise ValueError(f"{name} exited with hc code {result.returncode}; inspect its tab. "
                         "Timeout 124 leaves the worker running.")
    return json.loads(report.read_text(encoding="utf-8-sig"))


def combined_worker(context, group, model, states, directory):
    ids = [f"{t.number:03}" for t in group]
    name = f"aw-{'-'.join(ids)}-v-{uuid.uuid4().hex[:8]}"
    report = directory / (name + ".json")
    tasks = {key: {"task": t.description(), "needs": t.dependencies(), "reports": states[key]["reports"]}
             for key, t in zip(ids, group)}
    handoff = directory / (name + "-input.json")
    write(handoff, json.dumps(tasks))
    prompt = (
        f"Validate only tasks {', '.join(ids)} in dependency order. Read their criteria and prior "
        f"handoffs from {handoff}. Inspect the combined uncommitted changes. Follow AGENTS.md. "
        "Use one focused test run covering these tasks and one pnpm run typecheck. Check each "
        "task independently, failing missing evidence and blocked dependencies. No repository edits, "
        "delegation, orchestrator, staging, commits, pushing or publishing. Write only a UTF-8 JSON "
        f"object to {report} keyed by exactly the three-digit task IDs. Each value must be "
        '{"ok":true,"summary":"actual commands, results and manual evidence in one line","files":[]}. '
        "Use ok=false with specific findings for failures. No secrets. Then exit."
    )
    results = launch(context, name, "combined", model, prompt, report)
    if not isinstance(results, dict) or set(results) != set(ids) or any(
            not isinstance(r, dict) or type(r.get("ok")) is not bool or r.get("files") != []
            or not isinstance(r.get("summary"), str) or not r["summary"].strip() for r in results.values()):
        raise ValueError(f"Incomplete combined validation report from {name}")
    return results


def changed_paths(before, after):
    return {p for p in before.keys() | after.keys()
            if p not in before or p not in after or before[p] != after[p]}


def build_batch(tasks, first, last, directory, resume):
    journal = directory / "pending-builds.json"
    head = git("rev-parse", "HEAD").strip()
    text = PLAN.read_text(encoding="utf-8")
    current = snapshot()
    active = [t for t in tasks.values() if t.states[0] != "todo" and t.states[-1] != "done"]
    if journal.exists():
        batch = json.loads(journal.read_text(encoding="utf-8"))
        if not resume or (batch["range"], batch["head"], batch["plan"], batch["files"]) != (
                [first, last], head, text, current):
            raise ValueError("Resume the same pending build range with unchanged HEAD, checklist and files")
        return batch
    setup = SETUP
    batch = {"range": [first, last], "head": head, "plan": text, "files": current,
             "setup": sorted(set(current) & setup), "built": []}
    if active:
        if not resume or len(active) != 1 or not first <= active[0].number <= last or active[0].states[1] != "done":
            raise ValueError("Expected one previously built task in the requested range")
        task = active[0]
        prior = json.loads((directory / f"{task.number:03}.json").read_text(encoding="utf-8"))
        if (prior["head"] != head or prior["plan"] != text or
                changed_paths(prior["files"], current) - setup):
            raise ValueError("Previously built task changed; inspect before deferring validation")
        task.states[2] = "todo"
        batch["plan"] = text.replace(task.row, task.render(), 1)
        task.row = task.render()
        checkpoint(batch, directory, task, prior["files"])
        write(PLAN, batch["plan"])
    elif current.keys() - setup or resume or git("diff", "HEAD", "--", PLAN.as_posix()):
        raise ValueError("Start build-only work from a clean checkout")
    write(journal, json.dumps(batch))
    return batch


def checkpoint(batch, directory, task, paths):
    # Overlapping edits need their own pre-validation versions, not just final hashes.
    contents = {p: base64.b64encode(Path(p).read_bytes()).decode("ascii")
                if batch["files"][p] is not None else None for p in paths}
    write(directory / f"{task.number:03}-build.json", json.dumps(contents))
    batch["built"].append(task.number)


def validate_batch(queue, context, model, directory, first, last, resume, combine=False):
    pending = directory / "pending-builds.json"
    batch = json.loads(pending.read_text(encoding="utf-8"))
    files = snapshot()
    # The controller itself may have been upgraded after the build-only run.
    allowed = SETUP.intersection(batch["setup"])
    start, end = batch["range"]
    if (not start <= first <= last <= end or last >= 41
            or (not combine and batch["range"] != [first, last])
            or changed_paths(batch["files"], files) - allowed
            or any(t.number not in batch["built"] or t.states[1] != "done" for t in queue)):
        raise ValueError("Expected the original deferred range and unchanged built files")
    if not resume and any(t.states[2] == "doing" for t in queue):
        raise ValueError("Inspect interrupted validation before --resume")

    for group in ([queue] if combine else [[t] for t in queue]):
        states = {}
        failed = set()
        for task in group:
            key = f"{task.number:03}"
            state = json.loads((directory / f"{key}.json").read_text(encoding="utf-8"))
            if state["head"] != batch["head"] or "B" not in state["reports"]:
                raise ValueError(f"Missing matching build for {task.key}")
            state["baseline"] = files
            states[key] = state
        for status in ("doing", "done"):
            if (git("rev-parse", "HEAD").strip() != batch["head"] or snapshot() != files
                    or PLAN.read_text(encoding="utf-8") != batch["plan"]):
                raise ValueError("HEAD, checklist or files changed during validation")
            for task in group:
                key = f"{task.number:03}"
                task.states[2] = status
                row = task.render()
                if status == "done":
                    result = results[key]
                    if task.needs & failed:
                        result = {"ok": False, "summary": "Blocked by failed prerequisite", "files": []}
                    if not result["ok"]:
                        failed.add(task.number)
                        task.states[2] = "doing"
                        write(directory / f"{key}-feedback.json", json.dumps(result))
                        continue
                    states[key]["reports"]["V"] = result
                    row = verified_row(task, result)
                batch["plan"] = batch["plan"].replace(task.row, row, 1)
                task.row = row
            parse(batch["plan"])
            for key, state in states.items():
                state.update(plan=batch["plan"], files=files)
                write(directory / f"{key}.json", json.dumps(state))
            write(pending, json.dumps(batch))
            write(PLAN, batch["plan"])
            if status == "doing":
                if combine:
                    results = combined_worker(context, group, model, states, directory)
                else:
                    key = f"{group[0].number:03}"
                    results = {key: worker(context, group[0], "V", model, states[key], directory)}
        for task in group:
            if task.number not in failed:
                print(f"{task.key} validated; not committed", flush=True)
        if failed:
            raise ValueError("Validation failed or blocked: " + ", ".join(f"{n:03}" for n in sorted(failed)))
    tasks = parse(batch["plan"])
    if all(t.states[2] == "done" for n, t in tasks.items() if start <= n <= end):
        pending.replace(directory / f"validated-{uuid.uuid4().hex}.json")


def verified_row(task, report):
    evidence = " ".join(report["summary"].split()).replace("|", "&#124;")
    return task.render()[:-2] + f" Verified: {date.today()} — {evidence} |"


def execute(task, context, models, directory, resume, retry_build, batch=None):
    text = PLAN.read_text(encoding="utf-8")
    journal = directory / f"{task.number:03}.json"
    deferred = directory / "deferred.json"
    feedback = directory / f"{task.number:03}-feedback.json"
    head = git("rev-parse", "HEAD").strip()
    if batch is not None:
        if (head, text, snapshot()) != (batch["head"], batch["plan"], batch["files"]):
            raise ValueError("Unexpected changes between deferred builds")
        if task.states == ["todo"] * 3:
            state = {"head": head, "reports": {}, "files": batch["files"], "baseline": batch["files"]}
        else:
            state = json.loads(journal.read_text(encoding="utf-8"))
            if not resume or state["plan"] != text or state["files"] != batch["files"]:
                raise ValueError("Inspect interrupted build before resuming")
    elif task.states == ["todo"] * 3:
        dirty = git("status", "--porcelain")
        if dirty and not (dirty.strip() == f"M {PLAN.as_posix()}" and deferred.exists()
                          and json.loads(deferred.read_text(encoding="utf-8")) == [head, text]):
            raise ValueError("Start with a clean, dedicated checkout; commit your setup separately")
        if dirty:
            snapshot()
        feedback.unlink(missing_ok=True)
        state = {"head": head, "reports": {}, "files": {}}
    else:
        if not resume:
            raise ValueError("Task already started. Inspect workers and changes before --resume")
        state = json.loads(journal.read_text(encoding="utf-8"))
        if state["head"] != head or state["plan"] != text:
            raise ValueError("HEAD or checklist changed since interruption; reconcile manually")
        if retry_build:
            if task.states[0] != "done":
                raise ValueError("Cannot retry build before analysis")
            task.states[1:] = ["doing", "todo"]
            state["reports"].pop("B", None)
            if feedback.exists():
                state["reports"]["validation_feedback"] = json.loads(feedback.read_text(encoding="utf-8"))
        if task.states[1] != "doing" and snapshot() != state["files"]:
            raise ValueError("Unverified changes; inspect before retrying build")

    def update():
        nonlocal text
        if PLAN.read_text(encoding="utf-8") != text or git("rev-parse", "HEAD").strip() != head:
            raise ValueError("Checklist or HEAD changed during run")
        text = text.replace(task.row, task.render(), 1)
        task.row = task.render()
        state["plan"] = text
        write(journal, json.dumps(state))
        write(PLAN, text)
        if batch is not None:
            batch.update(plan=text, files=state["files"])
            write(directory / "pending-builds.json", json.dumps(batch))

    for i, phase in enumerate(PHASES if batch is None else "AB"):
        if task.states[i] == "done":
            continue
        task.states[i] = "doing"
        update()
        data = worker(context, task, phase, models[i], state, directory)
        current = snapshot()
        if phase == "B":
            paths = changed_paths(state.get("baseline", {}), current)
            if sorted(paths) != sorted(data.get("files", [])):
                raise ValueError("Build manifest differs from Git changes; review before resuming")
            if batch is not None and (paths.intersection(batch["setup"]) or state["baseline"].keys() - current.keys()):
                raise ValueError("Build changed controller setup or removed prior changes")
            state["files"] = current
        elif current != state["files"]:
            raise ValueError(f"Unexpected repository edits during {phase}")
        if phase == "A":
            dependencies = data.get("dependencies")
            if not isinstance(dependencies, list) or any(type(n) is not int for n in dependencies):
                raise ValueError("Analysis must report dependencies as a JSON array of integers")
            tasks = parse(text)
            task.needs.update(dependencies)
            tasks[task.number] = task
            check_graph(tasks)
            if any(tasks[n].states[-1] != "done" and (batch is None or n not in batch["built"])
                   for n in task.needs):
                # Re-analyze against the completed prerequisites before building.
                task.states[0] = "todo"
                update()
                if batch is None:
                    write(deferred, json.dumps([head, text]))
                print(f"Deferred {task.key}; dependencies: {task.dependencies()}", flush=True)
                return
        state["reports"][phase] = data
        if batch is not None and phase == "B":
            batch["files"] = current
            checkpoint(batch, directory, task, paths)
        if phase != "V":
            task.states[i] = "done"
            update()

    if batch is not None:
        print(f"{task.key} built; validation pending", flush=True)
        return

    if git("rev-parse", "HEAD").strip() != head or PLAN.read_text(encoding="utf-8") != text:
        raise ValueError("HEAD or checklist changed during validation")
    task.states[2] = "done"
    final = text.replace(task.row, verified_row(task, state["reports"]["V"]), 1)
    if task.key == "GATE-03":
        final = final.replace("Status: OPEN", f"Status: CLOSED ({date.today()})", 1)
    parse(final)
    files = [PLAN.as_posix(), *state["files"]]
    if snapshot() != state["files"]:
        raise ValueError("Working tree changed after validation")
    try:
        write(PLAN, final)
        git("--literal-pathspecs", "add", "--", *files)
        git("diff", "--cached", "--check")
        if set(git("diff", "--cached", "--no-renames", "--name-only", "-z").split("\0")[:-1]) != set(files):
            raise ValueError("Index differs from reviewed manifest")
        git("commit", "-m", f"feat({task.key.lower()}): {task.title}",
            "-m", "Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>")
    except (OSError, ValueError, subprocess.CalledProcessError):
        if git("rev-parse", "HEAD").strip() == head:
            write(PLAN, text)
            git("--literal-pathspecs", "restore", "--staged", "--", *files)
        raise
    print(f"{task.key} done: {git('rev-parse', '--short', 'HEAD').strip()}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("first", type=int)
    parser.add_argument("last", type=int)
    for flag in ("analyze", "build", "validate"):
        parser.add_argument("--" + flag)
    parser.add_argument("--run", action="store_true", help="Launch allow-all workers and commit locally")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--retry-build", action="store_true")
    parser.add_argument("--defer-validation", action="store_true", help="Analyze and build only; no commits")
    parser.add_argument("--validate-only", action="store_true", help="Validate a deferred batch without committing")
    parser.add_argument("--combine", action="store_true", help="Share one validation worker across the selected range")
    args = parser.parse_args()
    if args.combine and not args.validate_only:
        parser.error("--combine requires --validate-only")
    os.chdir(ROOT)
    tasks = parse(PLAN.read_text(encoding="utf-8"))
    if args.validate_only and (args.defer_validation or args.analyze or args.build or args.retry_build):
        parser.error("Validation only accepts --validate, --combine, --resume and --run")
    if args.defer_validation and (args.retry_build or args.validate):
        parser.error("Deferred builds do not accept --validate or --retry-build")
    queue = schedule(tasks, args.first, args.last, args.defer_validation)
    for task in queue:
        print(f"{task.number:03} {task.key} {'/'.join(task.states)} needs {task.dependencies()} | {task.title}")
    if not queue:
        print("Range already complete")
        return
    if not args.run:
        if args.combine:
            print("Combined validation: one worker, shared tests and typecheck")
        print("Preview only; no workers or commits")
        return
    models = (args.analyze, args.build) if args.defer_validation else (args.analyze, args.build, args.validate)
    if args.validate_only:
        models = (args.validate,)
    if not all(models):
        if args.validate_only:
            parser.error("Provide --validate model ID")
        parser.error("Provide --analyze, --build and --validate model IDs")
    for model in models:
        model_args(model)
    active = [t for t in tasks.values() if t.states[0] != "todo" and t.states[-1] != "done"]
    if not (args.defer_validation or args.validate_only) and (active != ([queue[0]] if args.resume else []) or (args.retry_build and not args.resume)):
        parser.error("Resume exactly the interrupted task first; --retry-build requires --resume")
    context = desktop()
    directory = Path(git("rev-parse", "--absolute-git-dir").strip()) / "awapi-v0.6.0"
    directory.mkdir(exist_ok=True)
    lock = directory / "running.lock"
    with lock.open("x") as handle:
        handle.write(str(os.getpid()))
    try:
        if parse(PLAN.read_text(encoding="utf-8")) != tasks:
            raise ValueError("Checklist changed during startup; preview again")
        batch = None
        if args.validate_only:
            return validate_batch(queue, context, args.validate, directory, args.first, args.last, args.resume, args.combine)
        if args.defer_validation:
            batch = build_batch(tasks, args.first, args.last, directory, args.resume)
        elif (directory / "pending-builds.json").exists():
            raise ValueError("Pending deferred builds must be reviewed together before validation")
        while queue:
            execute(queue[0], context, models, directory, args.resume, args.retry_build, batch)
            queue = schedule(parse(PLAN.read_text(encoding="utf-8")), args.first, args.last, args.defer_validation)
    finally:
        lock.unlink()


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, KeyboardInterrupt) as error:
        sys.exit(f"Stopped: {error or 'interrupted'}. Check the worker and Git status before retrying.")
