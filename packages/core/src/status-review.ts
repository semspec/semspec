// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The lifecycle state in the status review: the effective state of a node, the states that a person can set,
// and the check of a state. This module does no I/O and has no framework dependency.
import type { Profile } from './types.js';

// The lifecycle state of a node as the graph file holds it: the value of the lifecycle field, else the state of its kind, else the fallback.
export function lifecycleOf(p: Profile, node: Record<string, any>): string {
  const v = node[p.lifecycle.field];
  if (v !== undefined) return String(v);
  const by = p.lifecycle.byKind ?? {};
  return Object.prototype.hasOwnProperty.call(by, node[p.source.kind]) ? by[node[p.source.kind]] : p.lifecycle.fallback;
}

// The states that a person can set: the keys of `lifecycle.states` in their order, then the fallback.
export function allowedStates(p: Profile): string[] {
  return [...new Set([...Object.keys(p.lifecycle.states ?? {}), p.lifecycle.fallback])];
}

// The state as a text, or a message when the profile does not allow it. It throws the message.
export function checkState(p: Profile, state: unknown): string {
  if (typeof state !== 'string' || !state) throw new Error('The state must be a text.');
  const allowed = allowedStates(p);
  if (!allowed.includes(state)) throw new Error(`The state "${state}" is not a lifecycle state of the profile. The states are: ${allowed.join(', ')}.`);
  return state;
}
