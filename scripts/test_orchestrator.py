import json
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

    def test_deferred_build_adopts_failed_validation_and_tracks_shared_files(self):
        shared = self.directory / "shared.ts"
        name = shared.as_posix()
        shared.write_bytes(b"four")
        task = self.tasks[4]
        task.states = ["done", "done", "doing"]
        text = self.plan.read_text(encoding="utf-8").replace(task.row, task.render())
        self.plan.write_text(text, encoding="utf-8")
        tasks = runner.parse(text)
        prior = {"head": "abc", "plan": text, "files": {name: "four"}, "reports": {"B": {}}}
        runner.write(self.directory / "004.json", json.dumps(prior))
        phases = []

        def work(context, task, phase, model, state, directory):
            phases.append(phase)
            if phase == "B":
                shared.write_bytes(b"five")
            return {"ok": True, "dependencies": [], "files": [name], "summary": "passed | tests"}

        with patch.object(runner, "PLAN", self.plan), patch.object(runner, "git", return_value="abc") as git, \
                patch.object(runner, "snapshot", side_effect=lambda: {name: shared.read_text()}), \
                patch.object(runner, "worker", side_effect=work):
            batch = runner.build_batch(tasks, 4, 5, self.directory, True)
            self.assertEqual(runner.schedule(tasks, 4, 5, True), [tasks[5]])
            runner.execute(tasks[5], None, "ab", self.directory, True, False, batch)
            self.assertEqual(phases, ["A", "B"])
            self.assertTrue(all(c.args[0] == "rev-parse" for c in git.call_args_list))
            final = runner.parse(self.plan.read_text(encoding="utf-8"))
            self.assertEqual([final[n].states for n in (4, 5)], [["done", "done", "todo"]] * 2)
            self.assertEqual(runner.schedule(final, 4, 5, True), [])
            self.assertEqual([t.number for t in runner.schedule(final, 4, 5)], [4, 5])
            self.assertEqual(runner.build_batch(final, 4, 5, self.directory, True)["built"], [4, 5])
            for n, expected in [(4, b"four"), (5, b"five")]:
                saved = json.loads((self.directory / f"{n:03}-build.json").read_text())
                self.assertEqual(runner.base64.b64decode(saved[name]), expected)
            shared.write_bytes(b"unrelated")
            with self.assertRaisesRegex(ValueError, "unchanged"):
                runner.build_batch(final, 4, 5, self.directory, True)
            queue = runner.schedule(final, 4, 5)
            with self.assertRaisesRegex(ValueError, "unchanged"):
                runner.validate_batch(queue, None, "v", self.directory, 4, 5, False)
            shared.write_bytes(b"five")
            with patch.object(runner, "worker", side_effect=[{"ok": True, "summary": "passed"}, ValueError("failed")]), \
                    self.assertRaisesRegex(ValueError, "failed"):
                runner.validate_batch(queue, None, "v", self.directory, 4, 5, False)
            remaining = runner.schedule(runner.parse(self.plan.read_text(encoding="utf-8")), 4, 5)
            self.assertEqual([t.number for t in remaining], [5])
            runner.validate_batch(remaining, None, "v", self.directory, 4, 5, True)
            self.assertEqual(phases, ["A", "B", "V"])
            self.assertTrue(all(c.args[0] == "rev-parse" for c in git.call_args_list))
            self.assertIn("passed &#124; tests", self.plan.read_text(encoding="utf-8"))
            self.assertFalse((self.directory / "pending-builds.json").exists())

    def test_combined_subset_keeps_paused_task_and_blocks_failed_dependencies(self):
        text = self.plan.read_text(encoding="utf-8")
        for n in range(2, 7):
            task = self.tasks[n]
            task.states = ["done", "done", "doing" if n == 2 else "todo"]
            text = text.replace(task.row, task.render())
            if n != 2:
                runner.write(self.directory / f"{n:03}.json", json.dumps({"head": "abc", "reports": {"B": {}}}))
        runner.write(self.plan, text)
        pending = self.directory / "pending-builds.json"
        runner.write(pending, json.dumps({"range": [1, 6], "head": "abc", "plan": text,
                                          "files": {}, "setup": [], "built": [2, 3, 4, 5, 6]}))
        results = {f"{n:03}": {"ok": n != 4, "summary": f"evidence {n}", "files": []} for n in range(3, 7)}
        with patch.object(runner, "PLAN", self.plan), patch.object(runner, "git", return_value="abc"), \
                patch.object(runner, "snapshot", return_value={}), patch.object(runner, "launch", return_value=results) as launch:
            with self.assertRaisesRegex(ValueError, "004, 005"):
                runner.validate_batch(runner.schedule(runner.parse(text), 3, 6), None, "v", self.directory,
                                      3, 6, False, combine=True)
            launch.assert_called_once()
            current = runner.parse(self.plan.read_text(encoding="utf-8"))
            self.assertEqual(current[2], runner.parse(text)[2])
            self.assertEqual([t.number for t in runner.schedule(current, 3, 6)], [4, 5])
            self.assertIn("evidence 6", current[6].row)
            self.assertTrue(pending.exists())
            launch.return_value = {"004": results["003"]}
            with self.assertRaisesRegex(ValueError, "Incomplete"):
                runner.validate_batch(runner.schedule(current, 3, 6), None, "v", self.directory,
                                      3, 6, True, combine=True)
            launch.return_value = {k: dict(results[k], ok=True) for k in ("004", "005")}
            runner.validate_batch(runner.schedule(current, 3, 6), None, "v", self.directory,
                                  3, 6, True, combine=True)
            self.assertTrue(pending.exists())
            self.assertFalse(runner.schedule(runner.parse(self.plan.read_text(encoding="utf-8")), 3, 6))

    def test_deferred_build_does_not_bypass_external_dependencies_or_gates(self):
        self.tasks[4].states = ["done", "done", "todo"]
        with self.assertRaisesRegex(ValueError, "004 UX-04"):
            runner.schedule(self.tasks, 5, 5, True)
        with self.assertRaisesRegex(ValueError, "gates"):
            runner.schedule(self.tasks, 1, 41, True)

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

    def test_retired_task_is_skipped_without_renumbering_or_weakening_the_gate(self):
        self.assertEqual([t.number for t in runner.schedule(self.tasks, 6, 8)], [6, 8])
        self.assertEqual([t.number for t in runner.schedule(self.tasks, 7, 8, True)], [8])
        self.assertEqual(self.tasks[41].needs, set(range(1, 41)) - {7})
        with self.assertRaisesRegex(ValueError, "retired"):
            runner.schedule(self.tasks, 7, 7)
        with self.assertRaisesRegex(ValueError, "Expected"):
            runner.parse(self.plan.read_text(encoding="utf-8").replace(self.tasks[8].row, ""))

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

    def test_desktop_without_tui_environment(self):
        with patch.dict(runner.os.environ, {"HC_TERMINAL_ID": "t1"}, clear=True), \
                patch.object(subprocess, "check_output", return_value=b'{"labels":{"herdr.space":"s1"}}') as lookup, \
                patch.object(runner.shutil, "which", return_value="copilot"):
            self.assertEqual(runner.desktop(), ("t1", "s1", "copilot"))
            lookup.assert_called_once_with(["hc", "get", "t1", "--json"])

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
