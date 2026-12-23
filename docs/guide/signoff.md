---
id: signoff
kind: guide
title: Sign off a node
description: Let a person sign off or return a node in the review of serve, find a sign-off that is out of date, and check that a signed git commit added each sign-off.
order: 19
related: [profile, gates, test-records, export, provenance, cli, mcp]
documents: [cap-signoff, req-signoff-attribute, req-signoff-fingerprint, req-signoff-check, req-signoff-commit, req-signoff-review, req-status-review]
---
A person reviews a node and signs it off. The sign-off is an entry in a list field of the node, in the file of the node. The entry holds the name and the email of the person, the date and the fingerprint of the node. The signed git commit that adds the entry proves who signed. A sign-off goes out of date when the node changes.

A profile with no `signoff` key has no sign-off behaviour.

## What a sign-off holds

A sign-off entry has these fields:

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
| `entry` | The names of the fields of an entry. A name that you leave out has its default. The names differ from each other. |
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

The sign-off gate kinds fail `semspec check` when you list them in `gates.fail`. See [Gates](gates.md).

| Gate kind | Finding |
|---|---|
| `outdated-signoff` | A sign-off whose fingerprint differs from the node. The finding names the node, the person and the date of the entry. A node with 1 out-of-date entry and 1 current entry has a finding for the out-of-date entry. |
| `no-signoff` | A node of a kind that takes a sign-off and has no entry. |

## The commit of each sign-off

When a node has entries, `semspec check` verifies the commit of each entry. No setting turns this off. It works in these steps:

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
| `GET /api/signoff` | none | The person (`name`, `email`) or `personError` of the first repository, and for each graph: its own `person` or `personError` when its repository has another identity than the first one, and the pending decisions with the node file and `clean`, and the ids of the nodes whose file has changes (`changed`). |
| `POST /api/signoff/decide` | `{ "graph", "node", "action": "signoff" or "return", "comment", "fingerprint" }` | The pending decision. A return needs a comment. A second decision of the same person for the same node replaces the first. The page sends the `fingerprint` that the card showed. `serve` refuses the decision with the status 409 when the node has another fingerprint now, and the page reads itself again. The field is required. A request with no fingerprint, or with a fingerprint that is not a text, is refused with the status 400 and nothing is saved. |
| `POST /api/signoff/state` | `{ "graph", "node", "state", "from", "fingerprint" }` | The pending state change. See [The status review](#the-status-review). |
| `POST /api/signoff/withdraw` | `{ "graph", "node", "action" }` | The number of withdrawn decisions. Without `action`, the call withdraws the sign-off or the return of the node. With `"action": "state"`, it withdraws the pending state change of the node. |
| `POST /api/signoff/commit` | `{}` | The commits that were made: the commit, the signed-off nodes, the returned nodes, the state changes (`stateChanged`, only when the commit has one) and warnings. |
| `GET /api/signoff/patch` | none | The patch as text. |
| `GET /api/signoff/since` | The query `graph` and `node`, each given once. | The changes of the node since the commit that added each out-of-date sign-off. See [The changes since a sign-off](#the-changes-since-a-sign-off). |

Each POST has the checks of the other write endpoints: the Host and the Origin header, the method, the secret token of the server run in the header `x-semspec-token`, the content type, the size of the body and the shape of the body with no unknown key. The page reads `GET /api/signoff` again after each of its own requests.

### The pending file

A pending decision is in the file `semspec/signoff-pending.json` of the git folder of the worktree, found with `git rev-parse --git-path`. Git never tracks that folder, so the file is always ignored and is private to the worktree. `serve` changes no node file until the commit. A person can withdraw a decision before the commit. Each read and write of the file runs under a lock file.

A decision holds the node, the action, the comment, the person, the time and the fingerprint of the node as the person saw it.

### A clean node file only

A node whose file has staged or unstaged changes against HEAD, or is not in HEAD, takes no decision. The committed version of the file is the version that the person reviews. The error names the file. The commit checks it again, and it also stops when the node changed after the decision.

### The isolated commit

The commit holds the entries and no other change of the working tree. It works in this order, and it stops with no change at the first failure:

1. It reads the committed version of each node file with `git cat-file`.
2. It adds the entries to that text. It inserts the new lines and changes no other line, so the comments, the order of the keys, the quotes and the spacing stay. A sign-off of the same person replaces the earlier sign-off of that person: the lines of the earlier entry leave. After each edit, `serve` reads the text again and checks that it holds the same nodes with the expected entries. If not, it falls back to the whole-file write, and if that fails too, it writes nothing and gives an error. A node with a flow list, such as `signoffs: []`, is the exception. The YAML library writes the whole file again. It keeps the comments and the order of the keys, and it can change the layout.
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

## The sign-off on the page

Every page shows the sign-off state of the nodes that take a sign-off. This holds for a page that `semspec build` writes too.

- The badge shows on the card of a node and in the header of the details panel. It reads "Signed off by a person on a date", "Out of date" or "No sign-off". With several current sign-offs, the badge names the last one in the file.
- The filter bar has the filter Sign-off with the states and a count for each. A node of a kind that takes no sign-off matches none of them.
- The details panel has the section Sign-off. It lists each sign-off with its person, its date and its state (current or out of date), and each return for revision with its comment and its state (open or answered).

A page that `semspec build` writes has no token. It cannot write, so it has no review, no bar and no decision button.

## The review in the page

The page of `serve` has the Review mode next to the Changes mode. The toggle Review in the header turns it on for the active view. On a phone, the menu has the same item. The review shows in place of the canvas, and the stored state of the view keeps it. A workspace has 1 review for each view, and each view uses the graph that it shows.

The toggle shows only when `serve` gives sign-off data for the graph of the view: the profile has the key `signoff`, the graph is in a git repository, and the server listens on a loopback address.

### The person

The person is the git identity that `GET /api/signoff` gives. The review says "You decide as" and the name and the email. The page never sends a name. When `serve` has no identity, the review says what to set in git, and no card has a decision button.

### The queue

The review has 1 tab for each group, with the number of nodes. A node is in the queue only when its kind takes a sign-off. A node can be in several groups.

| Group | The nodes in it |
|---|---|
| Changed | The nodes that are new, have a changed field or have a changed condition against the base. A change of the sign-off lists or the return list alone is no change. A removed node is not in the group. The group is empty without a base, and the page says so. |
| Out of date | The nodes with sign-offs and no current one. A node with 1 current sign-off and 1 out-of-date sign-off is signed, so it is not in this group. |
| The marker | The nodes with a provenance marker that needs a look. The tab has the label of the marker in its vocabulary. The group shows only when the profile has `provenance.marker`. |

The marker codes come from `signoff.reviewMarkers` in the profile. Without that key, the default is the code `inferred`, when the marker vocabulary has it.

The review opens on the first group that has a node. A group shows its first 50 cards, and a button shows more.

### The card

A review card shows the badge, the statement, the open returns with their comments and the conditions of the node. Each condition shows the titles of its checks, the source of each check (the file, and the external link when the profile has one) and the last result of the evidence record, when the model has one. The card has the changes against the base for a changed node.

For a node with an out-of-date sign-off, the button "Show the changes since the sign-off" reads them. See below. The card then lists them for each out-of-date sign-off.

The card has the decision. A comment is needed for a return. The button Return for revision stays off until the comment has text. The comment stays in the session storage of the browser, so a reload does not lose it. After a decision, the card shows it as pending, with the Withdraw button. The page reads `GET /api/signoff` again after each request of its own and after each reload event of `serve`.

A node whose file has changes that git does not hold in HEAD takes no decision. The card names the file and offers no button.

### The changes since a sign-off

`GET /api/signoff/since?graph=<id>&node=<id>` gives 1 item for each out-of-date sign-off of the node. An item has the person, the date, the commit that added the entry, and the changed fields and conditions between that commit and the working tree. The shape is the one of the Changes mode. The lists of the sign-offs and of the returns are not part of the changes. An entry that no commit holds yet has no changes and a problem text. The endpoint has the same checks as the other read endpoints of the review.

### The bar

The bar is at the bottom of the page. It shows while the review is on or a decision is pending.

- The counts are the pending sign-offs, the nodes returned for revision, and the other changed nodes. The other changed nodes are nodes whose file has changes that git does not hold in HEAD, and that have no pending decision. The commit leaves them out.
- A click on a count lists the nodes with their files. A pending return shows its comment. A click on a node opens it in the explorer.
- The button Commit makes the signed commit. The bar shows the commit and the counts, or the error. A failed commit keeps the pending decisions.
- The button Patch opens a dialog with the patch text. The dialog has the buttons Copy and Download.

## The status review

The status review shows a set of nodes as a list of cards. A person reads the title and the statement of each node, expands the node when needed, and sets its lifecycle state. The lifecycle state is the value of the field `lifecycle.field` of the profile.

The Status review toggle is in the header of every page. The review takes the whole page below the header. The tree, the filter bar, the canvas and the details panel are hidden. Only the bar of pending decisions stays at the bottom. One line names the set: the scope, the kind and lifecycle filters, and the number of nodes. The Close button turns the review off and brings back the view with the same scope and filters.

### The set of nodes

The review lists the nodes that the view shows and that take a lifecycle state, with the scope and the filters of the view. A view with no scope and no walk gives the nodes of the whole graph. A part or a check is not in the review. The order is the order of the Table view, with the sort of the table. The review shows the number of nodes in the set line.

### The card

A card shows the kind, the id, the title, the statement and the lifecycle state. The Expand button shows the content of the details panel for the node. The keys J and K move the focus to the next and the previous card. A ring shows the focused card, and the page scrolls to it. The page stores the focused card, so a reload focuses the same card. The keys do nothing while the focus is in a field, a text area, a select or an element that a person can edit.

### Set the state

The state buttons list the states that the profile allows: the keys of `lifecycle.states` and `lifecycle.fallback`. A click sends the state to `serve`. The card shows the pending change in place, and the focus stays.

A state change is a pending decision, like a sign-off. It goes into the same pending file and shows in the same bar, with its own count. The Withdraw button on the item withdraws it. A sign-off and a state change of the same node stay side by side.

`POST /api/signoff/state` takes `graph`, `node`, `state`, `from` and `fingerprint`, each as a text. The field `from` is the state that the item showed. The server refuses the request in these cases, and saves nothing:

- The `fingerprint` is missing: status 400.
- The `state` is not a state that the profile allows: status 400.
- The node has another fingerprint now: status 409. The page reads itself again.
- The node has another state now than `from`: status 409. The fingerprint does not cover the lifecycle field, so the server compares the state apart. The commit makes the same check, and refuses a node that someone changed after the decision.
- The kind of the node has the role part or check: status 400. The commit makes the same check.
- The lifecycle field is a fingerprint field of the sign-off, and the node has a sign-off or a return pending: status 409. The commit would make the sign-off out of date. The same refusal holds when a sign-off or a return comes after a state change of the node. Withdraw one of the decisions, or commit the state change first.
- The node file has changes that are not committed: status 409.
- The node has this state already: status 409.

The status review needs the `signoff` key of the profile to write, and works on every node kind with a lifecycle. A part and a check have no lifecycle and show no control. The sign-off actions stay limited to `signoff.kinds`.

### The commit

The Commit button of the bar and the command `semspec signoff --commit` write the new state into the lifecycle field of each node. The other lines of the node file stay as they are: the comments, the order of the keys and the quotes. A node with no lifecycle field gets the field after its last line. The commit message lists each change with the node id, the old state and the new state, for example `- node-1: draft to ready`. The patch of the bar holds the same change, and `git apply --cached` applies it to a clean file. After the commit, the working tree has the new files.

### A page with no server

A built page and a page that `serve` did not give show the same items, the details and the keys. They show no state control, because they cannot write a file.

### The link

The address of the page holds the review, the scope and the filters that define the set of nodes. A person or an agent builds the link with these hash keys:

| Key | Value |
| --- | --- |
| `graph` | The id of the graph or of the view. |
| `scope` | The id of the scope node. Without it, the review takes the whole graph. |
| `depth` | The depth of the scope. The page writes it only when a depth is set. |
| `review` | `status` turns the status review on. |
| `kind` | A kind id. The key repeats for each kind of the filter. |
| `lifecycle` | A lifecycle state. The key repeats for each state of the filter. |

An example: `#graph=main&scope=release-2&review=status&kind=requirement&lifecycle=draft&lifecycle=ready`. This link opens the review of the requirements of `release-2` that are in the state `draft` or `ready`.

A link with `review=status` gives exactly the set that it names. A missing `kind` or `lifecycle` key means no filter, a missing `scope` clears the scope, and a missing `depth` clears the depth. A missing `colour=changes` turns the Changes mode off. The other filters and the walk of the receiving page are cleared. A kind or a state of the profile stays in the filter when no node has it, so the queue is empty. The review stores the shown node and its position, so a reload goes on at the same node. The page writes `kind` and `lifecycle` into the address only while the review is on. A link with `kind` or `lifecycle` and no `review` sets the filter and leaves the rest of the state. The sender can have other filters or a walk. They are not part of the link, and the review shows a note about it. A link without the new keys works as before.
