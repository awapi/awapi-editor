"""Sequential Copilot workers in visible Herdr Desktop terminals (Python 3.10+)."""

import argparse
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
        if self.needs == set(range(1, 41)):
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
        needs = set(range(1, 41)) if deps == "001-040" else set() if deps == "-" else set(map(int, deps.split(",")))
        task = Task(int(num), key, title, row, needs, [a, b, v])
        if (task.number in tasks or key in keys or (a, b, v) not in valid
                or row != task.render()):
            raise ValueError(f"Invalid or duplicate checklist entry: {num} {key}")
        tasks[task.number] = task
        keys.add(key)
    if set(tasks) != set(range(1, 44)) or len(re.findall(r"^\| \d+", text, re.M)) != len(tasks):
        raise ValueError("Expected exactly 43 numbered v0.6.0 tasks")
    for n, required in {41: set(range(1, 41)), 42: {41}, 43: {42}}.items():
        if not required <= tasks[n].needs:
            raise ValueError(f"Missing release prerequisites for {n}")
    check_graph(tasks)
    return tasks


def check_graph(tasks):
    for task in tasks.values():
        if not task.needs <= tasks.keys():
            raise ValueError(f"Unknown dependency for {task.key}: {task.needs - tasks.keys()}")
    TopologicalSorter({n: t.needs for n, t in tasks.items()}).prepare()


def schedule(tasks, first, last):
    if first not in tasks or last not in tasks or first > last:
        raise ValueError("Choose an inclusive range within 001..043")
    done = {t.number for t in tasks.values() if t.states[-1] == "done"}
    pending = [tasks[i] for i in range(first, last + 1) if i not in done]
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
    parent, space, program = context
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
    print(f"{name} {task.key} {model}", flush=True)
    result = subprocess.run([
        "hc", "run", "--parent", parent, "--label", f"herdr.space={space}",
        "--cwd", str(Path.cwd()), "--name", name, "--no-notify", "--timeout", "7200",
        "--", program, *model_args(model), "--allow-all", "--autopilot", "--no-ask-user", "-p", prompt,
    ], stdout=subprocess.DEVNULL)
    if result.returncode:
        raise ValueError(f"{name} exited with hc code {result.returncode}; inspect its tab. "
                         "Timeout 124 leaves the worker running.")
    data = json.loads(report.read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict) or not isinstance(data.get("summary"), str) or not data["summary"].strip():
        raise ValueError(f"Missing handoff from {name}")
    print(f"{name}: {data['summary']}", flush=True)
    if data.get("ok") is not True:
        if phase == "V":
            write(directory / f"{task.number:03}-feedback.json", json.dumps(data))
        raise ValueError(f"{name} did not pass; inspect its report: {report}")
    return data


def execute(task, context, models, directory, resume, retry_build):
    text = PLAN.read_text(encoding="utf-8")
    journal = directory / f"{task.number:03}.json"
    deferred = directory / "deferred.json"
    feedback = directory / f"{task.number:03}-feedback.json"
    head = git("rev-parse", "HEAD").strip()
    if task.states == ["todo"] * 3:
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

    for i, phase in enumerate(PHASES):
        if task.states[i] == "done":
            continue
        task.states[i] = "doing"
        update()
        data = worker(context, task, phase, models[i], state, directory)
        current = snapshot()
        if phase == "B":
            if sorted(current) != sorted(data.get("files", [])):
                raise ValueError("Build manifest differs from Git changes; review before resuming")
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
            if any(tasks[n].states[-1] != "done" for n in task.needs):
                # Re-analyze against the completed prerequisites before building.
                task.states[0] = "todo"
                update()
                write(deferred, json.dumps([head, text]))
                print(f"Deferred {task.key}; dependencies: {task.dependencies()}", flush=True)
                return
        state["reports"][phase] = data
        if phase != "V":
            task.states[i] = "done"
            update()

    if git("rev-parse", "HEAD").strip() != head or PLAN.read_text(encoding="utf-8") != text:
        raise ValueError("HEAD or checklist changed during validation")
    evidence = " ".join(state["reports"]["V"]["summary"].split()).replace("|", "&#124;")
    task.states[2] = "done"
    final = text.replace(task.row, task.render()[:-2] + f" Verified: {date.today()} — {evidence} |", 1)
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
    args = parser.parse_args()
    os.chdir(ROOT)
    tasks = parse(PLAN.read_text(encoding="utf-8"))
    queue = schedule(tasks, args.first, args.last)
    for task in queue:
        print(f"{task.number:03} {task.key} {'/'.join(task.states)} needs {task.dependencies()} | {task.title}")
    if not queue:
        print("Range already complete")
        return
    if not args.run:
        print("Preview only; no workers or commits")
        return
    models = (args.analyze, args.build, args.validate)
    if not all(models):
        parser.error("Provide --analyze, --build and --validate model IDs")
    for model in models:
        model_args(model)
    active = [t for t in tasks.values() if t.states[0] != "todo" and t.states[-1] != "done"]
    if active != ([queue[0]] if args.resume else []) or (args.retry_build and not args.resume):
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
        while queue:
            execute(queue[0], context, models, directory, args.resume, args.retry_build)
            queue = schedule(parse(PLAN.read_text(encoding="utf-8")), args.first, args.last)
    finally:
        lock.unlink()


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError, KeyboardInterrupt) as error:
        sys.exit(f"Stopped: {error or 'interrupted'}. Check the worker and Git status before retrying.")
