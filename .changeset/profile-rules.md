---
"@semspec/core": minor
---

Add rules to the profile. The new key `rules` lists checks of your own model. Each rule picks nodes with a selector and checks them with 1 of 7 generic rule types: `count`, `reachable`, `no-out`, `same-owner`, `equal`, `one-of` and `target-kind`. A rule names the kinds, edges and fields, so Semspec needs no code for a term of your project. `semspec check` reports each finding, and a rule id can be a gate kind in `gates.fail`. The MCP tool `validate` and `semspec deliverables` show the findings too.
