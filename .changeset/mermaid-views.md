---
"@semspec/core": minor
---

Add Mermaid diagrams of the graph. A profile with the new key `diagrams` declares a state diagram or an event model of the part of the graph below a node, and Semspec writes the Mermaid text from the graph. The details panel of such a node draws each diagram, the Graph view can show a diagram in place of the canvas, and a box or a label opens its node. A spec section with `diagram` and `node` holds the same text, and the MCP tool `get` lists it. The new gate kind `bad-step` fails `semspec check` for a step that cannot be drawn. Each box of an event model shows the title of its node, and the key `rowLabels` of an event model names its 3 rows.
