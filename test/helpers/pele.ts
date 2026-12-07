// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The parts of pele that the tests use. The app loads the same parts: the core and the 3 diagram types.
export { parse, register, render } from 'pele/core';
export { default as eventmodeling } from 'pele/diagrams/eventmodeling';
export { default as state } from 'pele/diagrams/state';
export { default as flowchart } from 'pele/diagrams/flowchart';
