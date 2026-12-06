---
"@semspec/core": minor
---

Add `semspec init`, which writes a starter profile, example nodes and the schemas into a new project, and `semspec check --write-baseline` and `--baseline`, which let a project fail only on new gate findings while old gaps exist. A kind with `placedUnder` is now placed when a node of that kind is above it at any depth, and an entry of the profile key `deliverables` can list lifecycle states to skip with `skip`. A graph in a git submodule loads like any other folder.
