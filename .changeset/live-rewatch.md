---
"@semspec/core": patch
---

Fix `serve` missing a save right after a new node file appears. A file inside a watched folder gets no watch of its own, and the watch of each file and folder that stays in the list stays open. A save right after a new origin file outside the graph folder can still give no event.
