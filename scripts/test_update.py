"""Run the BAT against disposable local repositories. No external Git protocol is allowed."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
BAT = "CloudPaste-Update.bat"
URL = "https://github.com/example/CloudPaste.git"


class SyncTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = Path(tmp.name)
        self.repo = self.home / "源码 test (1)"
        self.server = self.home / "remote.git"
        self.peer = self.home / "other"
        self.env = dict(os.environ, GIT_ALLOW_PROTOCOL="file", GIT_TERMINAL_PROMPT="0",
                        GIT_CONFIG_GLOBAL=str(self.home / "git.conf"), GIT_CONFIG_NOSYSTEM="1")
        for name in ("GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_COMMON_DIR",
                     "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS"):
            self.env.pop(name, None)
        self.git(self.home, "init", "-q", "--bare", "-b", "main", self.server)
        # Never read or write the user's Git configuration.
        for field, value in [("user.name", "Test"), ("user.email", "test@invalid"),
                             ("init.defaultBranch", "main"), ("core.autocrlf", "false"),
                             ("url." + self.server.as_posix() + ".insteadOf", URL)]:
            self.git(self.home, "config", "--file", self.env["GIT_CONFIG_GLOBAL"], field, value)
        self.make_zip_tree()

    def make_zip_tree(self):
        (self.repo / "backend").mkdir(parents=True)
        (self.repo / "frontend").mkdir()
        (self.repo / ".github/workflows").mkdir(parents=True)
        for name in (BAT, ".github/workflows/cloudpaste.yml", "backend/package.json", ".gitignore", "frontend/package.json"):
            shutil.copyfile(ROOT / name, self.repo / name)

    def git(self, cwd, *args):
        r = subprocess.run(["git", *args], cwd=cwd, env=self.env, timeout=30, capture_output=True)
        self.assertEqual(r.returncode, 0, r.stderr.decode(errors="replace"))
        return r.stdout.decode().strip()

    def update(self, answers, success=True, cwd=None):
        if os.name == "nt":
            command = ["cmd.exe", "/d", "/c", BAT]
        else:
            # Reuse precisely the Bash command from the Windows launcher.
            launcher = next(x for x in (ROOT / BAT).read_text().splitlines() if " --norc -c " in x)
            payload = launcher.split(' --norc -c "', 1)[1].rsplit('" "./%~nx0"', 1)[0]
            command = ["bash", "--noprofile", "--norc", "-c", payload.replace('\\"', '"'), "./" + BAT]
        r = subprocess.run(command, cwd=cwd or self.repo, env=self.env, timeout=45,
                           input=answers.encode(), stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.assertEqual(r.returncode == 0, success, r.stdout.decode(errors="replace"))

    def initial(self):
        self.update("1\nexample/CloudPaste\ny\ny\ninitial\n")
        self.assertEqual(self.git(self.repo, "rev-parse", "HEAD"), self.git(self.server, "rev-parse", "main"))

    def test_new_zip_add_edit_delete_and_ignore(self):
        for path in (".env", "data/private.db", "backend/.dev.vars", "frontend/dist/tmp", "secret.pem", "sql_data/db", "backend/data/temp", "backend/wrangler.a.generated.toml"):
            f = self.repo / path
            f.parent.mkdir(exist_ok=True)
            f.write_text("local only")
        self.initial()
        self.update("3\n")
        (self.repo / "new file.txt").write_text("new")
        (self.repo / "frontend/package.json").write_text("edited")
        self.update("1\nn\n")
        self.assertEqual(self.git(self.repo, "diff", "--cached", "--name-only"), "")
        self.update("1\ny\nexample & more\n")
        self.assertEqual(self.git(self.server, "show", "main:frontend/package.json"), "edited")
        self.assertEqual(self.git(self.server, "show", "main:new file.txt"), "new")
        (self.repo / "new file.txt").unlink()
        self.update("1\ny\n\n")
        self.update("1\n")
        self.assertEqual(self.git(self.server, "rev-list", "--count", "main"), "3")
        self.assertEqual(set(self.git(self.server, "ls-tree", "-r", "--name-only", "main").splitlines()),
                         {BAT, ".github/workflows/cloudpaste.yml", ".gitignore", "backend/package.json", "frontend/package.json"})

    def test_fast_forward_dirty_and_diverged(self):
        self.initial()
        self.git(self.home, "clone", "-q", self.server, self.peer)
        (self.peer / "next.txt").write_text("remote")
        self.git(self.peer, "add", "next.txt")
        self.git(self.peer, "commit", "-qm", "peer update")
        self.git(self.peer, "push", "origin", "main")
        local = self.repo / "mine.txt"
        local.write_text("keep me")
        self.update("2\ny\n", False)
        self.update("1\ny\n", False)
        self.assertEqual(local.read_text(), "keep me")
        local.unlink()
        self.update("2\ny\n")
        self.assertEqual((self.repo / "next.txt").read_text(), "remote")
        self.update("2\n")
        for tree in (self.repo, self.peer):
            (tree / "next.txt").write_text(tree.name, encoding="utf-8")
            self.git(tree, "commit", "-qam", "separate edit")
        self.git(self.peer, "push", "origin", "main")
        self.update("2\ny\n", False)
        self.update("1\ny\n", False)
        self.assertEqual(self.git(self.server, "show", "main:next.txt"), self.peer.name)

    def test_new_zip_on_existing_remote(self):
        self.initial()
        (self.repo / "server-only.txt").write_text("saved")
        self.update("1\ny\nadd remote file\n")
        self.repo.rename(self.peer)
        self.make_zip_tree()
        (self.repo / "frontend/package.json").write_text("changed in ZIP")
        self.update("1\nexample/CloudPaste\ny\ny\ny\nimport ZIP\n")
        self.assertEqual((self.repo / "server-only.txt").read_text(), "saved")
        self.assertEqual(self.git(self.server, "show", "main:frontend/package.json"), "changed in ZIP")
        self.assertEqual(self.git(self.server, "rev-list", "--count", "main"), "3")

    def test_retry_rejected_push_and_block_tracked_secrets(self):
        self.initial()
        # Make the remote reject the update without touching its content.
        self.git(self.server, "config", "receive.hideRefs", "refs/heads/main")
        (self.repo / "safe.txt").write_text("work")
        self.update("1\ny\nnew commit\n", False)
        self.assertEqual(self.git(self.repo, "rev-list", "--count", "HEAD"), "2")
        self.assertEqual(self.git(self.server, "rev-list", "--count", "main"), "1")
        self.git(self.server, "config", "--unset", "receive.hideRefs")
        self.update("1\ny\n")
        self.assertEqual(self.git(self.server, "rev-parse", "main"), self.git(self.repo, "rev-parse", "HEAD"))
        (self.repo / ".env").write_text("ignored")
        self.git(self.repo, "add", "-f", ".env")
        self.update("1\ny\n", False)
        self.assertEqual(self.git(self.server, "rev-list", "--count", "main"), "2")

    def test_standalone_bat_in_an_older_checkout(self):
        self.initial()
        self.git(self.repo, "rm", "--cached", BAT)
        self.git(self.repo, "commit", "-qm", "older checkout without BAT")
        self.git(self.repo, "push", "origin", "main")
        self.git(self.home, "clone", "-q", self.server, self.peer)
        shutil.copyfile(ROOT / BAT, self.peer / BAT)
        (self.peer / "updated.txt").write_text("remote")
        self.git(self.peer, "add", ".")
        self.git(self.peer, "commit", "-qm", "remote BAT")
        self.git(self.peer, "push", "origin", "main")
        self.update("2\ny\n")
        self.assertEqual((self.repo / "updated.txt").read_text(), "remote")
        self.assertEqual(self.git(self.repo, "status", "--porcelain"), "")

    def test_download_from_zip_leaves_original_intact(self):
        self.initial()
        self.repo.rename(self.peer)
        self.make_zip_tree()
        (self.repo / "local.txt").write_text("keep")
        self.update("2\nexample/CloudPaste\ny\n")
        copies = list(self.home.glob("CloudPaste-*"))
        self.assertEqual(len(copies), 1)
        self.assertTrue((copies[0] / ".git").is_dir())
        self.assertEqual((self.repo / "local.txt").read_text(), "keep")
        self.assertFalse((self.repo / ".git").exists())

    def test_readme_only(self):
        self.git(self.home, "clone", "-q", self.server, self.peer)
        (self.peer / "README.md").write_text("new repo")
        self.git(self.peer, "add", "README.md")
        self.git(self.peer, "commit", "-qm", "Initialize")
        self.git(self.peer, "push", "origin", "main")
        (self.repo / "README.md").write_text("new content")
        self.update("1\nexample/CloudPaste\ny\ny\ny\nimport\n")
        self.assertEqual(self.git(self.server, "show", "main:README.md"), "new content")
        self.assertEqual(self.git(self.server, "rev-list", "--count", "main"), "2")

    def test_failed_connection_does_not_store_address(self):
        self.update("1\nexample/Unreachable\ny\n", False)
        self.assertFalse((self.repo / ".git").exists())

    def test_status_or_cancel_does_not_create_git(self):
        self.update("3\n")
        self.update("1\nexample/CloudPaste\nn\n")
        self.update("1\nhttps://bad.invalid/not-here\n", False)
        self.assertFalse((self.repo / ".git").exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
