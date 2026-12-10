# @semspec/core

## 0.4.0

### Minor Changes

- d13c29f: Add decisions on the go. A profile with the new key `decisions` turns on the MCP tools `decide` and `decisions`. An agent asks for a decision with a question, options and its recommendation, and goes on with other work. The rules of the profile route each decision to the agent, who takes it with the recommendation at once, or to a person. Each answer becomes a decision node in the graph folder with links to the nodes it concerns, and the log of the events keeps the history. The page that `semspec serve` sends has a dashboard with the open decisions of all graphs of the workspace, with filters, the nodes that each decision concerns, and an answer form. A person answers there, the answer reaches the agent, and the server refuses a request from another host, another origin or with no secret token.
- 5170b44: Add the command semspec diff and the MCP tool diff, which compare the graph with a git revision or a second graph and write a Mermaid diagram of the affected subgraph and a table of the affected conditions with their status, add the optional kind settings shape and diagramPrefix to the profile, and add the Changes mode of the page, with the option --base of serve and build, which colours the graph, the cards, the table and the tree by the change against a base and lists the removed nodes, with a Change filter and the changed fields and conditions in the details panel. The counts on the tree rows and the start cards count the nodes below a row, show only the coloured numbers when the row is narrow with the words in a tooltip, and show the number of nodes for each status value in the status colour mode.
- 35af94b: An option section can show rows. A row reads a dotted path in each object of the list and shows a label and a value. A row value that is the id of a node of the workspace links to that node. An option section can name the kinds that it shows for. A link to a node of the graph of the active view in a tagged list now selects the node when the id of the view differs from the id of the graph.
- a2a3cfc: Add plugins. A plugin is an npm package that reads one report format. The profile names it in the key `adapter` of an evidence entry, by a short name, a package name or a path to a module. Semspec looks for `@semspec/adapter-<name>`, then `semspec-adapter-<name>`, in the packages that the project installed, and never installs a plugin. The new package `@semspec/plugin-api` holds the port types, the plugin API version, `definePlugin` and a conformance kit for plugin authors. The subpath `@semspec/plugin-api/xml` exports the strict XML reader that the JUnit and TRX adapters use. The JUnit and Vitest JSON adapters move into the packages `@semspec/adapter-junit` and `@semspec/adapter-vitest-json`, and profiles keep working. The TRX adapter moves into the package `@semspec/adapter-trx`. The new packages `@semspec/adapter-jest-json`, `@semspec/adapter-playwright-json`, `@semspec/adapter-node-test` and `@semspec/adapter-go-test-json` read the native report of Jest, Playwright, `node --test` and `go test -json`. The new command `semspec plugins` lists the plugins of a profile. The package `@semspec/core` takes the port types from `@semspec/plugin-api` and re-exports them. The manifest of a plugin has the required field `keyParts`, which names the parts of the key that each result gives. The check of a profile refuses a key rule that reads a part that the plugin does not give, and the conformance kit checks that each result has every named part. The release job publishes to npm each public package that npm knows and whose version npm does not have, with npm trusted publishing and provenance. Each package tarball holds the LICENSE, the NOTICE and a README. The Playwright adapter takes the outcome from the last try of a test, so a test marked with `test.fail()` whose last try failed is failed. The option `--junit` of `test-record` also works when the profile names the JUnit adapter by its package name. The `NOTICE` of each package other than `semspec` holds only the notice of the project, and the package `semspec` ships `THIRD-PARTY-NOTICES.txt` with the licence text of each third-party package that its command line tool and page hold.
- 2c52a78: A condition with no test that an adapter reads now derives its authored status. It never derives the good tone. A profile that lists `bad-status` in `gates.fail` now fails on a condition with the bad tone and no test, as it does without evidence.
- 5891ea0: Add the sign-off of a node. A profile with the new key `signoff` names the kinds that take a sign-off and the list field of the node that holds the entries. An entry holds the person, the date and a fingerprint of the node, which covers its statement, its acceptance conditions and the identity of each linked test. A sign-off is out of date when the node changes. `semspec check` has the new gate kinds `outdated-signoff` and `no-signoff`, and it verifies the signed git commit that added each entry against the allowed signers of the repository. The tool `get`, the slice and the RDF export show each sign-off with its state. `serve` takes the decisions of a review (a sign-off, or a return for revision with a comment) from a page on the same machine, and keeps them in a private file of the git folder. The new command `semspec signoff` makes 1 signed git commit of them that holds only the entries, writes them as a patch for `git apply --cached`, or lists them. The page shows a badge, a filter and the details of each sign-off, and the page of `serve` has a review with a queue, review cards, the Sign off, Return for revision and Withdraw actions, and a bar with the Commit and Patch buttons. The new endpoint `GET /api/signoff/since` gives the changes of a node since the commit of an out-of-date sign-off, and the new profile key `signoff.reviewMarkers` names the provenance markers that the review lists.
- 4bda199: Add the evidence adapter `trx`. It reads the Visual Studio TRX reports that `dotnet test --logger trx` writes. A check joins a result with the key rule `class-method`. The rows of a theory count together.

### Patch Changes

- d3810c1: Keep the text of a check title as written and give only its first letter a capital, and write a count with its noun in the singular for 1, for example "1 node" and "1 story".
- a84cbb8: Fix `serve` missing a save right after a new node file appears. A file inside a watched folder gets no watch of its own, and the watch of each file and folder that stays in the list stays open. A save right after a new origin file outside the graph folder can still give no event.
- Updated dependencies [a2a3cfc]
  - @semspec/plugin-api@0.1.0

## 0.3.0

### Minor Changes

- e23f46f: Add the tool coverage and the command semspec coverage, which report the status of the conditions in a selection of nodes.
- b4c70cd: Derive condition status from fresh test reports and declared source fingerprints, through an evidence port with one adapter for each report format. The core library holds the types of the port and the rule that joins results to checks. The profile key `evidence` sets the adapters (JUnit and Vitest JSON), the check types that each one answers, and a key rule for each: class and method, file and name, or file and title path with a separator. The profile key `verification` stays valid as the JUnit adapter with the key rule class and method, a record of version 1 still loads, and a record of an unknown version makes the evidence stale with a warning. The JUnit adapter reads the reports of JUnit, node test, cargo nextest and the JUnit reporters of Playwright and Vitest. The Vitest adapter reads the JSON report and builds the key from the list of titles. A condition keeps its authored status and gets a derived status in its own field. The roll-up, the gates and the default display use the derived status when the profile has evidence, and the details panel shows both when they differ. `semspec coverage` and the MCP tool coverage count both statuses, the conditions where they differ and the stale conditions, and the option `--status-source` (input `statusSource`) selects the status that the filters, the groups and the gate use. Add native snapshot and collection commands, and expose passed, failed, not-run and stale evidence through graph loads.
- 34fa8e2: A workspace file can list views of its graphs, each with its own profile, parents rule, layout and filters, and the profile key layout.groupBy: parents nests the grouped layout by the parents rule of each kind. The serve command reloads the open page when a file changes and keeps the view, scope, selection, layout and filters. The details panel has a Source section with the path and the text of the file of a node. The profile key source.origin and the workspace key sourceRoot set the file and the source root, and build --sources puts the texts into the page.
- fd8fef3: Show the link, the nested tag and the text of a node id in a tagged list of the details, with the new profile option `linkKey`.

### Patch Changes

- 54a56a8: Show the full text in each cell and list item of a Markdown spec, with no cut at 120 or 160 characters.

## 0.2.1

### Patch Changes

- a6689ac: Releases are automatic after the version pull request merges. The site deploy builds the site itself. Dependabot pull requests need no changeset.
  
  Semspec needs Node 22.23.4 or later, the release with the eMudhra certificate fix.
- 999df88: - Site: the logo and the favicon are the mark of the app, 3 connected boxes. The header blurs the page under it, also in Safari.

## 0.2.0

### Minor Changes

- ada117d: Semspec 0.2.0 adds these changes.
  
  - Markdown specs: a Markdown file gets generated sections from a template. The new command `semspec spec` writes them. `semspec spec --check` finds a stale file.
  - Site: the generated site has cards and a roadmap. Cloudflare Pages builds it from master for semspec.dev.
  - Links to outside tools: the profile key `externalLinks` turns fields of a node or a check into links.
  - Filters and columns: the app hides the filters and columns of a field that the profile does not define.
  - Colour: the status colour is an alternative to the kind colour on the canvas.
  - Coverage chips: a chip names the check kind. A node with no checks shows no chip.
  - Node: Node 22.22.2 or later is now needed (`engines` is `>=22.22.2`). CI runs on Node 22.
  - Tests run faster.
