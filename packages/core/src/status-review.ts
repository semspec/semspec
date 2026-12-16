// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The lifecycle state in the status review: the effective state of a node, the states that a person can set,
// and the check of a state. This module does no I/O and has no framework dependency.
import { kindOf } from './profile.js';
import { nodeKind, signoffFingerprintFields } from './signoff.js';
import type { Profile } from './types.js';

// The lifecycle state of a node as the graph file holds it: the value of the lifecycle field, else the state of its kind, else the fallback.
// The kind of the node is the value of its kind field, or the default kind of the profile.
export function lifecycleOf(p: Profile, node: Record<string, any>): string {
  const v = node[p.lifecycle.field];
  if (v !== undefined) return String(v);
  const by = p.lifecycle.byKind ?? {};
  const kind = nodeKind(p, node);
  return Object.prototype.hasOwnProperty.call(by, kind) ? by[kind] : p.lifecycle.fallback;
}

// A message when the node has no lifecycle to set: a node of a kind with the role part or check. Else undefined.
export function noLifecycleProblem(p: Profile, node: Record<string, any>): string | undefined {
  const kind = nodeKind(p, node);
  const role = kindOf(p, kind)?.role;
  return role === 'part' || role === 'check' ? `The kind "${kind}" has the role "${role}", so its nodes have no lifecycle state to set.` : undefined;
}

// True when the lifecycle field is a fingerprint field of the sign-off. A state change then changes the fingerprint of the node.
export const lifecycleInFingerprint = (p: Profile): boolean => !!p.signoff && signoffFingerprintFields(p, p.signoff).includes(p.lifecycle.field);

// The message of the refusal when a state change and a sign-off or a return of the same node cannot go into 1 commit.
export const COMBINED_TEXT = 'The lifecycle field is a fingerprint field of the sign-off, so a state change would make a sign-off or a return of the same node out of date in the same commit. Withdraw one of them, commit the state change first, and then decide again.';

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
