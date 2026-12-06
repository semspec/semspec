---
id: signoff
kind: guide
title: Sign off a node
description: Let a person sign off or return a node in the review of serve, find a sign-off that is out of date, and check that a signed git commit added each sign-off.
order: 19
related: [profile, gates, test-records, export, provenance, cli, mcp]
documents: [cap-signoff, req-signoff-attribute, req-signoff-fingerprint, req-signoff-check, req-signoff-commit, req-signoff-review]
---
A person reviews a node and signs it off. The sign-off is an entry in a list field of the node, in the file of the node. The entry holds the name and the email of the person, the date and the fingerprint of the node. The signed git commit that adds the entry proves who signed. A sign-off goes out of date when the node changes.

A profile with no `signoff` key has no sign-off behaviour.

## What a sign-off holds

A sign-off entry has 4 fields:

| Field | Meaning | Default name |
|---|---|---|
| name | The name of the person, as git has it for the author. | `name` |
| email | The email of the person, as git has it for the author. | `email` |
| date | The date or the time of the sign-off. | `date` |
| fingerprint | The fingerprint of the node at the sign-off. | `fingerprint` |

A node can hold the sign-offs of several people. A new entry of the same person (the same email, without case) replaces the earlier entry of that person.

```yaml
id: req-record-changes
kind: requirement
statement: The system keeps a record of each change.
acceptance:
  - id: append
    text: A change adds a line to the record.
signoffs:
  - name: Ada Example
    email: ada@example.org
    date: "2026-01-31T09:30:00Z"
    fingerprint: 1335dac5adb405
```

## The profile key

```yaml
signoff:
  kinds: [requirement]
  field: signoffs
  entry:
    name: name
    email: email
    date: date
    fingerprint: fingerprint
  fingerprint:
    fields: [statement, rationale]
    parts: true
    testFiles: true
```

| Key | Meaning |
|---|---|
| `kinds` | The kinds that take a sign-off. Each is a kind of the profile. A check kind takes none. |
| `field` | The list field of the node that holds the entries. It must be a field that no other part of the profile uses. |
| `entry` | The names of the 4 fields of an entry. A name that you leave out has its default. The 4 names differ. |
| `fingerprint.fields` | The node fields that go into the fingerprint. Each holds a text or a list of texts. The default is the statement fields of the profile. |
| `fingerprint.parts` | The id, the text and the checks of each part go into the fingerprint. The default is `true`. |
| `fingerprint.testFiles` | A hash of each test file goes into the evidence part of the fingerprint. The default is `false`. |

`semspec check` reports a wrong profile key: an unknown kind, a field that another part of the profile uses, an entry field that is used twice, and a fingerprint field that is a part, a check or a link field. It also reports a node whose fingerprint field is not a text or a list of texts, and an entry with no name, email, date or fingerprint.

## The fingerprint

The fingerprint is a short hash of what a person checks:

- The fingerprint fields of the node.
- The id and the text of each part of the node, for example each acceptance condition.
- The evidence of each part: the identity of each linked check. For a check type, the identity is the type and the key fields that the profile gives the type, for example the file and the title of a unit test. A check type with no key gives the whole check.
- With `testFiles`, a hash of each test file. The file field comes from the `evidence` adapters with a `file-name` or `file-titlepath` key rule, or from `checks.detail.file`. The path is relative to the evidence `root`, or to the folder of the profile.

The fingerprint ignores a change of white space and of line breaks only. A change of a word changes it. It does not depend on the order of the keys in a file, on the order of the files in a folder, or on the order of the checks of a part. It does not read the derived status or the test result.

The fingerprint is a change detector. It is not a security feature. The signed commit is the proof.

## Current and out of date

A sign-off is current when its fingerprint equals the fingerprint of the node. It is out of date when not.

Semspec has no rule for how many sign-offs a node needs, or from which people. One current sign-off makes a node signed off. A project states any other rule in its own process.

The tool `get` and the slice of a node show the sign-offs with their state when the profile has the key. The export writes them too. No MCP tool writes a sign-off.

## The gates

Two gate kinds fail `semspec check` when you list them in `gates.fail`. See [Gates](gates.md).

| Gate kind | Finding |
|---|---|
| `outdated-signoff` | A sign-off whose fingerprint differs from the node. The finding names the node, the person and the date of the entry. A node with 1 out-of-date entry and 1 current entry has a finding for the out-of-date entry. |
| `no-signoff` | A node of a kind that takes a sign-off and has no entry. |

## The commit of each sign-off

When a node has entries, `semspec check` verifies the commit of each entry. No setting turns this off. It works in 4 steps:

1. It reads the history of the node file once, and finds the commit that added the entry. If the entry came with a branch, the commit is the one on the branch, and not the merge commit.
2. It verifies the commit with `git verify-commit`, with the signers that the repository sets.
3. It compares the signer that git reports with the email of the entry. For an SSH signature, the signer is the principal of the allowed signers file. For a GPG signature, the signer is the email of the key.
4. It reports an error when the commit has no signature, when git does not accept it, or when another person signed it.

An entry that is only in the working tree, and not in a commit yet, is a warning: the check cannot verify it. It is no error.

A repository needs a way to check a signature:

- For SSH signatures, set `gpg.format` to `ssh` and `gpg.ssh.allowedSignersFile` to a file. The file has 1 line for each person: the email, then the public key. The email is the principal, and it must equal the email of the entries of that person.
- For GPG signatures, the keyring of the machine must hold the public key of each signer.

Without an allowed signers file for SSH, the check gives 1 warning that it cannot verify the signatures. It gives no error for each entry. A graph that is not in a git repository gives the same warning. A node file with no entries starts no git process.

Known limits:

- A commit that a hosting site makes with its own key, for example a squash merge on the site, is signed by the site. The check reports it, because the signer is not the person of the entry.
- A commit that moves or renames the node file moves the commit of the entry. Sign the entry again after you rename a node file.
- A shallow clone has no history before its first commit. The check can then take the first commit for the commit that added an entry.

## The export

`semspec export` with `turtle` or `jsonld` writes each sign-off as a PROV attribution. See [Export](../reference/export.md).

## Return for revision

A person can return a node for revision, with a comment. A return is an entry in a second list field of the node. The field is `returnField` in the profile key, and the default is `returns`. An entry has the name and the email of the person, the date, the fingerprint of the node and the comment. The comment has its own field name in `entry.comment`, and the default is `comment`.

```yaml
returns:
  - name: Bo Example
    email: bo@example.org
    date: "2026-02-01T14:00:00Z"
    fingerprint: 1335dac5adb405
    comment: The second condition is too vague to test.
```

A return is open while the fingerprint of the node equals the fingerprint of the entry. It is answered when the node changes. A return is no sign-off. `semspec check` does not verify it, and no gate reads it. The tool `get` and the slice show each return with its state.

## The review in serve

A page that `serve` shows can take decisions. A decision is a sign-off or a return for a node. The page sends it to `serve`, and `serve` keeps it as pending. The commit that a person makes later writes the entries into the node files.

Only `serve` takes a decision, and only for a page on the same machine. The built page has no token, so it cannot write. The MCP server and every other command read the sign-offs and write none. The command `semspec signoff` only commits the decisions that `serve` took.

### What a person sets in git

- The person is the git identity of the repository: `git config user.name` and `git config user.email`. The page never sends a name. Without an identity, a decision is refused with a message that says what to set.
- The commit is always signed. Set the signing in git: for example `gpg.format`, `user.signingkey` and, for SSH, `gpg.ssh.allowedSignersFile`. The email of the person is the principal in the allowed signers file, so `semspec check` can verify the entry.
- The graph is in a git repository, and HEAD has a commit.

### The endpoints

The endpoints exist only when a graph of the server has the key `signoff`, the graph is in a git repository, and the server listens on a loopback address.

| Endpoint | Input | Answer |
|---|---|---|
| `GET /api/signoff` | none | The person (`name`, `email`) or `personError`, and for each graph: the pending decisions with the node file and `clean`, and the ids of the nodes whose file has changes (`changed`). |
| `POST /api/signoff/decide` | `{ "graph", "node", "action": "signoff" or "return", "comment" }` | The pending decision. A return needs a comment. A second decision of the same person for the same node replaces the first. |
| `POST /api/signoff/withdraw` | `{ "graph", "node" }` | The number of withdrawn decisions. |
| `POST /api/signoff/commit` | `{}` | The commits that were made: the commit, the signed-off nodes, the returned nodes and warnings. |
| `GET /api/signoff/patch` | none | The patch as text. |

Each POST has the checks of the other write endpoints: the Host and the Origin header, the method, the secret token of the server run in the header `x-semspec-token`, the content type, the size of the body and the shape of the body with no unknown key. The page reads `GET /api/signoff` again after each of its own requests.

### The pending file

A pending decision is in the file `semspec/signoff-pending.json` of the git folder of the worktree, found with `git rev-parse --git-path`. Git never tracks that folder, so the file is always ignored and is private to the worktree. `serve` changes no node file until the commit. A person can withdraw a decision before the commit. Each read and write of the file runs under a lock file.

A decision holds the node, the action, the comment, the person, the time and the fingerprint of the node as the person saw it.

### A clean node file only

A node whose file has staged or unstaged changes against HEAD, or is not in HEAD, takes no decision. The committed version of the file is the version that the person reviews. The error names the file. The commit checks it again, and it also stops when the node changed after the decision.

### The isolated commit

The commit holds the entries and no other change of the working tree. It works in this order, and it stops with no change at the first failure:

1. It reads the committed version of each node file with `git cat-file`.
2. It adds the entries to that text. It inserts the new lines and changes no other line, so the comments, the order of the keys, the quotes and the spacing stay. A sign-off of the same person replaces the earlier sign-off of that person: the lines of the earlier entry leave. A node with a flow list, such as `signoffs: []`, is the exception. The YAML library writes the whole file again. It keeps the comments and the order of the keys, and it can change the layout.
3. It writes each new text as a blob, fills a temporary index from HEAD, sets the blobs and writes the tree.
4. It makes the commit with `git commit-tree -S`, with the signing setup of the person. The message names the signed-off and the returned nodes and ends with a `Signed-off-by:` line of the person.
5. It moves the branch with `git update-ref`, which checks the old value. A commit that someone else made in between makes the update fail, and nothing is lost.
6. It writes the new text into each node file of the working tree, and sets the same blob in the index, so `git status` shows no change for them. No other staged or unstaged change changes. A file that changed while the commit ran stays as it is, and the result has a warning.

A failed signature or any other failure keeps the pending decisions, changes no file and returns the error text of git. After a good commit, the pending file is empty. `semspec check` verifies the entries that the commit adds.

### The patch

`GET /api/signoff/patch` and `semspec signoff --patch` give the same change as a patch against HEAD. The patch holds the decision entries only. `git apply --cached` applies it with no conflict to a clean node file, so a person can commit it with git in their own way.

### The command

```
semspec signoff --graph <graph> --profile <profile> --list
semspec signoff --graph <graph> --profile <profile> --patch [--out <file>]
semspec signoff --graph <graph> --profile <profile> --commit
semspec signoff --workspace <file> --commit
```

See [Command line](../reference/cli.md#signoff).
