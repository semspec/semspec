---
"@semspec/core": patch
---

Fix `serve` missing a save right after a new node file appears. The watch of each file and folder that stays in the list now stays open, so the page reloads for every save.
