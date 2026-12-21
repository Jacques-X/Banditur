// Banditur desktop app — entry point. The UI is Svelte 5 (src/App.svelte);
// the Tauri commands it calls live in src-tauri/src (see lib.rs).

import './styles/tokens.css';
import './styles/shadcn.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { installColorPicker } from './lib/colorpicker.js';
import { loadPlatform } from './lib/platform.svelte.js';

// Portal target for shadcn popups (Select), themed like the converted screens.
const portal = document.createElement('div'); portal.id = 'sc-portal'; portal.setAttribute('data-sc', ''); document.body.appendChild(portal);

async function start() {
  // Dev only: open http://127.0.0.1:5173/?mock in a browser to click through
  // every screen with sample data (no Tauri, no backend needed).
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('mock')) {
    const { installMock } = await import('./lib/mock.js');
    installMock();
  }
  await loadPlatform();   // before the first paint, so every shortcut label and word is right from the start
  installColorPicker();
  mount(App, { target: document.getElementById('app') });
}

start();
