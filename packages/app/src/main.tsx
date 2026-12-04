// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Semspec Authors
import { createRoot } from 'react-dom/client';
import '@xyflow/react/dist/style.css';
import './index.css';
import { App } from './App';
import type { PageDiff, WorkspaceData } from '@semspec/core';
import type { Model } from './lib/core';
import { readServeToken, setDecisionsToken } from './lib/decisions-source';
import { isLivePage, startLive } from './lib/live';
import { readEmbeddedSources, setSourceHost } from './lib/source';

const data = document.getElementById('graph-data');
if (!data || !data.textContent) throw new Error('The page has no graph data');
const parsed = JSON.parse(data.textContent) as Model | WorkspaceData;
// A page of 1 graph holds the model. It becomes a workspace of 1 graph.
const workspace: WorkspaceData = 'graphs' in parsed ? parsed : { title: parsed.profile.project, graphs: [{ id: 'main', label: parsed.profile.project, model: parsed }] };
// The diff part is a second element. A page with no base and no choice of a base has none.
const diffElement = document.getElementById('diff-data');
const diff = diffElement?.textContent ? (JSON.parse(diffElement.textContent) as PageDiff) : undefined;
setSourceHost({ live: isLivePage(), texts: readEmbeddedSources() });
setDecisionsToken(readServeToken());
startLive();
createRoot(document.getElementById('root')!).render(<App data={workspace} diff={diff} />);
