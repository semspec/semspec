---
"@semspec/core": minor
---

Add decisions on the go. A profile with the new key `decisions` turns on the MCP tools `decide` and `decisions`. An agent asks for a decision with a question, options and its recommendation, and goes on with other work. The rules of the profile route each decision to the agent, who takes it with the recommendation at once, or to a person. Each answer becomes a decision node in the graph folder with links to the nodes it concerns, and the log of the events keeps the history. The page that `semspec serve` sends has a dashboard with the open decisions of all graphs of the workspace, with filters, the nodes that each decision concerns, and an answer form. A person answers there, the answer reaches the agent, and the server refuses a request from another host, another origin or with no secret token.
