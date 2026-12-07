---
"@semspec/core": minor
---

A state diagram can read the whole state machine from list fields of the owner node: the states, the groups of the states and the transitions. A transition with no source creates the owner. The new option `notation: flowchart` draws it as a Mermaid flowchart with a start mark, a box for each group and a thick border on each end state, and a label can break the line after a field of the owner. The new gate kind `bad-transition` reports an unknown state or group, a repeated transition, a transition out of an end state, and a state that no creation transition reaches.
