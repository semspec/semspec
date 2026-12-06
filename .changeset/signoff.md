---
"@semspec/core": minor
---

Add the sign-off of a node. A profile with the new key `signoff` names the kinds that take a sign-off and the list field of the node that holds the entries. An entry holds the person, the date and a fingerprint of the node, which covers its statement, its acceptance conditions and the identity of each linked test. A sign-off is out of date when the node changes. `semspec check` has the new gate kinds `outdated-signoff` and `no-signoff`, and it verifies the signed git commit that added each entry against the allowed signers of the repository. The tool `get`, the slice and the RDF export show each sign-off with its state.
