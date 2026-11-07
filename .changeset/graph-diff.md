---
"@semspec/core": minor
---

Add the command semspec diff and the MCP tool diff, which compare the graph with a git revision or a second graph and write a Mermaid diagram of the affected subgraph and a table of the affected conditions with their status, add the optional kind settings shape and diagramPrefix to the profile, and add the Changes mode of the page, with the option --base of serve and build, which colours the graph, the cards, the table and the tree by the change against a base and lists the removed nodes, with a Change filter and the changed fields and conditions in the details panel. The counts on the tree rows and the start cards count the nodes below a row, show only the coloured numbers when the row is narrow with the words in a tooltip, and show the number of nodes for each status value in the status colour mode.
