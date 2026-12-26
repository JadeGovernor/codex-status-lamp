#!/usr/bin/env node
// Fallback for networks where git-over-HTTPS is interrupted but gh API works.
// It publishes the current clean HEAD commit through GitHub's Git Data API and
// preserves the local commit metadata so both sides keep the same commit ID.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repository = process.argv[2] || "JadeGovernor/codex-status-lamp";

function git(args, options = {}) {
  return execFileSync("git", args, {
    cwd: root,
    encoding: options.encoding === undefined ? "utf8" : options.encoding,
    maxBuffer: 64 * 1024 * 1024
  });
}

function api(endpoint, payload, method = "POST") {
  const result = spawnSync(
    "gh",
    ["api", "--method", method, endpoint, "--input", "-"],
    {
      cwd: root,
      input: JSON.stringify(payload),
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024
    }
  );
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `gh api failed: ${endpoint}`);
  }
  return JSON.parse(result.stdout);
}

function apiGet(endpoint) {
  const result = spawnSync("gh", ["api", endpoint], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `gh api failed: ${endpoint}`);
  }
  return JSON.parse(result.stdout);
}

if (git(["status", "--porcelain"]).trim()) {
  throw new Error("Working tree must be clean before publishing.");
}

const localCommit = git(["rev-parse", "HEAD"]).trim();
const parents = git(["show", "-s", "--format=%P", "HEAD"]).trim().split(/\s+/).filter(Boolean);
const message = git(["show", "-s", "--format=%B", "HEAD"]).trimEnd();
const metadata = git(["show", "-s", "--format=%an%n%ae%n%aI%n%cn%n%ce%n%cI", "HEAD"])
  .trim()
  .split("\n");
const [authorName, authorEmail, authorDate, committerName, committerEmail, committerDate] =
  metadata;
const files = git(["ls-files", "-z"]).split("\0").filter(Boolean);

if (parents.length) {
  const remoteMain = apiGet(`repos/${repository}/git/ref/heads/main`);
  if (remoteMain.object.sha !== parents[0]) {
    throw new Error("Remote main is not the parent of local HEAD; fetch or reconcile first.");
  }
}

console.log(`Uploading ${files.length} files through GitHub API…`);
const tree = [];
for (const file of files) {
  const content = fs.readFileSync(path.join(root, file)).toString("base64");
  const blob = api(`repos/${repository}/git/blobs`, { content, encoding: "base64" });
  tree.push({ path: file, mode: "100644", type: "blob", sha: blob.sha });
}

const createdTree = api(`repos/${repository}/git/trees`, { tree });
const createdCommit = api(`repos/${repository}/git/commits`, {
  message,
  tree: createdTree.sha,
  parents,
  author: { name: authorName, email: authorEmail, date: authorDate },
  committer: { name: committerName, email: committerEmail, date: committerDate }
});

try {
  api(`repos/${repository}/git/refs/heads/main`, {
    sha: createdCommit.sha,
    force: true
  }, "PATCH");
} catch {
  api(`repos/${repository}/git/refs`, {
    ref: "refs/heads/main",
    sha: createdCommit.sha
  });
}

console.log(`Published ${createdCommit.sha}`);

// GitHub's commit API omits the trailing newline that git adds to commit
// objects. Recreate the exact Git object locally so branches stay aligned.
const parentLines = parents.map((parent) => `parent ${parent}\n`).join("");
const rawCommit = [
  `tree ${createdCommit.tree.sha}`,
  parentLines.trimEnd(),
  `author ${createdCommit.author.name} <${createdCommit.author.email}> ${Math.floor(Date.parse(createdCommit.author.date) / 1000)} +0000`,
  `committer ${createdCommit.committer.name} <${createdCommit.committer.email}> ${Math.floor(Date.parse(createdCommit.committer.date) / 1000)} +0000`,
  "",
  createdCommit.message
].filter((line, index) => index !== 1 || line).join("\n");
const hashed = spawnSync("git", ["hash-object", "-t", "commit", "-w", "--stdin"], {
  cwd: root,
  input: rawCommit,
  encoding: "utf8"
});
if (hashed.status === 0 && hashed.stdout.trim() === createdCommit.sha) {
  git(["update-ref", "refs/heads/main", createdCommit.sha, localCommit]);
  git(["update-ref", "refs/remotes/origin/main", createdCommit.sha]);
  console.log("Remote commit matches local HEAD.");
} else {
  console.log("Remote tree published; local HEAD differs only in commit metadata.");
}
