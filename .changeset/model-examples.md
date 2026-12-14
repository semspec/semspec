---
"@semspec/core": minor
---

Add 2 example domain models. The folder `examples/domain-model` is a workspace with the requirements and the domain model of a small shop, and the folder `examples/document-review` models the life of a document in a review. A domain model is a graph with its own view next to the requirements, and its profile composes kinds, refs with edge properties, rules and diagrams to get state machines, event models and checks. The new option `semspec init --starter domain-model` writes the shop example into a project, and the guide "Model views" explains how the parts fit together.
