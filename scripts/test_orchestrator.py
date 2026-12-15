from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import orchestrator as runner


class OrchestratorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.plan = self.directory / "plan.md"
        source = (runner.ROOT / runner.PLAN).read_text(encoding="utf-8")
        # Make the fixture independent of the current release progress.
        def reset(match):
            description = match[0].split(" | ", 6)[-1][:-2].split(" Verified:", 1)[0]
            return f"| {match[1]} | todo | todo | todo | todo | {match[6]} | {description} |"

        self.plan.write_text(runner.ROW.sub(reset, source), encoding="utf-8")
        self.tasks = runner.parse(self.plan.read_text(encoding="utf-8"))

    def test_analysis_defers_before_build_and_preserves_existing_dependencies(self):
        task = self.tasks[1]
        report = {"ok": True, "summary": "needs task 2", "dependencies": [2]}
        with patch.object(runner, "PLAN", self.plan), patch.object(runner, "git", return_value=""), \
                patch.object(runner, "worker", return_value=report) as work:
            runner.execute(task, None, "abc", self.directory, False, False)
            work.assert_called_once()
        updated = runner.parse(self.plan.read_text(encoding="utf-8"))
        self.assertEqual(updated[1].needs, {2})
        self.assertEqual(updated[5].needs, {4})
        self.assertEqual([t.number for t in runner.schedule(updated, 1, 2)], [2, 1])
        with self.assertRaisesRegex(ValueError, "002 UX-02"):
            runner.schedule(updated, 1, 1)

    def test_rejects_cycles_and_unknown_dependencies(self):
        self.tasks[4].needs.add(5)
        with self.assertRaisesRegex(ValueError, "cycle"):
            runner.check_graph(self.tasks)
        self.tasks[4].needs = {999}
        with self.assertRaisesRegex(ValueError, "Unknown dependency"):
            runner.check_graph(self.tasks)

    def test_dependencies_and_range(self):
        with self.assertRaisesRegex(ValueError, "REL-01"):
            runner.schedule(self.tasks, 1, 13)
        queue = runner.schedule(self.tasks, 1, 43)
        self.assertLess(queue.index(self.tasks[28]), queue.index(self.tasks[13]))
        self.assertEqual([t.number for t in queue[-3:]], [41, 42, 43])
        with self.assertRaisesRegex(ValueError, "inclusive"):
            runner.schedule(self.tasks, 4, 2)

    def test_visible_worker_requires_positive_report(self):
        def launch(cmd, **kwargs):
            self.assertIn("herdr.space=space-1", cmd)
            self.assertEqual(cmd[cmd.index("--parent") + 1], "t9")
            self.assertEqual(cmd[cmd.index("--model") + 1], "test-model")
            self.assertEqual(cmd[cmd.index("--reasoning-effort") + 1], "medium")
            name = cmd[cmd.index("--name") + 1]
            (self.directory / (name + ".json")).write_text('{"ok":false,"summary":"failed tests"}')
            return subprocess.CompletedProcess(cmd, 0)

        with patch.object(subprocess, "run", side_effect=launch), self.assertRaisesRegex(ValueError, "did not pass"):
            runner.worker(("t9", "space-1", "copilot"), self.tasks[1], "V",
                          "test-model:medium", {"reports": {}}, self.directory)

    def test_no_hidden_fallback(self):
        with patch.dict(runner.os.environ, {"HC_TERMINAL_ID": "t1"}), \
                patch.object(subprocess, "check_output", return_value=b'{"labels":{}}'), \
                self.assertRaisesRegex(ValueError, "hidden"):
            runner.desktop()

    def test_validation_failure_resume_and_single_commit(self):
        phases, commits = [], []

        def fake_git(*args):
            if args[0] == "rev-parse":
                return "abc"
            if args[0] == "diff" and "-z" in args:
                return self.plan.as_posix() + "\0"
            if args[0] == "commit":
                commits.append(args)
            return ""

        def work(context, task, phase, model, state, directory):
            phases.append(phase)
            current = runner.parse(self.plan.read_text(encoding="utf-8"))
            self.assertEqual(current[1].states[runner.PHASES.index(phase)], "doing")
            if phases == list("ABV"):
                raise ValueError("missing evidence")
            return {"ok": True, "summary": "verified", "files": [], "dependencies": []}

        with patch.object(runner, "PLAN", self.plan), patch.object(runner, "git", side_effect=fake_git), \
                patch.object(runner, "worker", side_effect=work):
            with self.assertRaisesRegex(ValueError, "missing evidence"):
                runner.execute(self.tasks[1], None, "abc", self.directory, False, False)
            self.assertFalse(commits)
            tasks = runner.parse(self.plan.read_text(encoding="utf-8"))
            self.assertEqual(tasks[1].states, ["done", "done", "doing"])
            runner.execute(tasks[1], None, "abc", self.directory, True, False)
            final = runner.parse(self.plan.read_text(encoding="utf-8"))
            self.assertEqual(runner.schedule(final, 1, 1), [])
            self.assertEqual(phases, list("ABVV"))
            self.assertEqual(len(commits), 1)
