// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
// The packages that the CLI bundle keeps out. The root package installs them as dependencies.
// scripts/write-third-party-notices.mjs reads this list, so the notices cover exactly what the bundle inlines.
export const CLI_EXTERNALS = ['vite', 'ajv', 'ajv/dist/2020.js', 'yaml', '@modelcontextprotocol/sdk', '@modelcontextprotocol/sdk/*'];
