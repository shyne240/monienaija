#!/usr/bin/env node
'use strict';

/**
 * Admin Web DOM driver — a reusable, honest substitute for a pixel browser in sandboxes that
 * cannot launch Chromium.
 *
 * WHAT THIS IS
 *   The REAL Admin Web production bundle (`vite build` output) executed in jsdom's DOM
 *   implementation, against the REAL Nest application (`AppModule`) on a REAL, fully migrated
 *   disposable PostgreSQL, reached over real HTTP. No route is stubbed, no response is faked:
 *   `fetch` is left as the real undici implementation and only resolves same-origin URLs against
 *   the harness origin, exactly as a browser resolves them against `window.location`.
 *
 * WHY IT EXISTS
 *   Playwright's Chromium needs `libnspr4`/`libnss3`, which this sandbox does not have and cannot
 *   install (no Debian repository access). The repo already accepts jsdom render evidence for
 *   other surfaces (`scripts/customer-web-render-smoke.js`), and this driver follows that
 *   precedent: it drives the shipped bundle's own components, state store, API client and
 *   navigation, so every screen text below is rendered by product code from real server data.
 *
 * HONESTY BOUNDARY (recorded in every evidence file it writes)
 *   - It does NOT produce pixel screenshots, and cannot judge layout, colour or CSS cascade.
 *   - jsdom implements no layout engine: `getBoundingClientRect()` returns zeros. Anything that
 *     depends on measured layout is therefore out of scope, and is not claimed.
 *   - It is a real DOM + real network + real server run. It is not a headless browser engine.
 *
 * Usage (from repo root, after `npm run build`, `vite build`, and the harness server is up):
 *   node scripts/admin-web-jsdom-driver.cjs --help
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const { JSDOM, VirtualConsole } = require(path.join(ROOT, 'node_modules', 'jsdom'));

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    if (index + 1 < argv.length && !argv[index + 1].startsWith('--')) {
      args[key] = argv[index + 1];
      index += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/**
 * Boots the shipped bundle in a jsdom window bound to the harness origin.
 *
 * The bundle is evaluated with `window.eval`, not injected as a `<script src>`: jsdom's resource
 * loader is asynchronous and races the assertions, whereas evaluating the already-built artifact
 * keeps the run deterministic while still executing the exact bytes `vite build` produced.
 */
function bootBundle({ distDir, origin }) {
  const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  const virtualConsole = new VirtualConsole();
  const consoleErrors = [];
  virtualConsole.on('jsdomError', (error) => consoleErrors.push(String(error.message)));
  virtualConsole.on('error', (message) => consoleErrors.push(`console.error: ${String(message)}`));

  const dom = new JSDOM(html, {
    url: `${origin}/`,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  const runtimeErrors = [];
  window.addEventListener('error', (event) =>
    runtimeErrors.push(String((event.error && event.error.stack) || event.message)),
  );
  window.addEventListener('unhandledrejection', (event) =>
    runtimeErrors.push(`unhandled rejection: ${String((event.reason && event.reason.stack) || event.reason)}`),
  );

  const asset = fs
    .readdirSync(path.join(distDir, 'assets'))
    .filter((file) => file.startsWith('index') && file.endsWith('.js'))
    .sort()[0];
  if (!asset) throw new Error(`No entry bundle in ${distDir}/assets`);
  const bundlePath = path.join(distDir, 'assets', asset);
  const bundle = fs.readFileSync(bundlePath, 'utf8');

  // Same-origin resolution only. A browser given a relative URL resolves it against the page;
  // jsdom's global fetch (undici) has no page, so it is wrapped — nothing else is touched.
  // jsdom exposes no `window.fetch`, so the Node implementation is borrowed (undici in Node 22)
  // and the URL is resolved against the page origin before the call is handed over.
  const nativeFetch = globalThis.fetch;
  if (typeof nativeFetch !== 'function') throw new Error('This Node runtime has no global fetch');
  window.fetch = (input, init) => {
    const target = typeof input === 'string' ? input : input.url;
    const absolute = new URL(target, `${origin}/`).toString();
    return nativeFetch(absolute, init);
  };

  window.eval(bundle);
  return {
    dom,
    window,
    bundle: { asset, bytes: Buffer.byteLength(bundle) },
    errors: [...consoleErrors, ...runtimeErrors],
    errorsOf: () => [...consoleErrors, ...runtimeErrors],
  };
}

/** Visible text of the rendered document, whitespace-normalised the way a human would read it. */
function textOf(window) {
  return (window.document.body.textContent || '').replace(/\s+/g, ' ').trim();
}

async function waitFor(predicate, { timeoutMs = 20000, intervalMs = 100, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await sleep(intervalMs);
  }
}

function findAll(window, selector) {
  return [...window.document.querySelectorAll(selector)];
}

/** Finds the element whose accessible name (aria-label, label text, or own text) matches. */
function findByLabel(window, pattern, selectors = ['button', 'a', 'input', 'select']) {
  const matcher = pattern instanceof RegExp ? pattern : new RegExp(pattern, 'i');
  const candidates = findAll(window, selectors.join(','));
  return (
    candidates.find((element) => {
      const aria = element.getAttribute('aria-label') || '';
      const text = (element.textContent || '').trim();
      const labelled =
        element.id && window.document.querySelector(`label[for="${element.id}"]`)
          ? window.document.querySelector(`label[for="${element.id}"]`).textContent
          : '';
      const wrappingLabel = element.closest ? element.closest('label') : null;
      return [aria, text, labelled, wrappingLabel ? wrappingLabel.textContent : ''].some((value) =>
        matcher.test(String(value || '')),
      );
    }) || null
  );
}

/**
 * React controls input value through its own value tracker. Setting `.value` alone is invisible to
 * React, so the native setter is invoked and the events React listens for are dispatched — the same
 * technique the React testing utilities use, applied to the real shipped bundle.
 */
function setValue(window, element, value) {
  if (!element) throw new Error('setValue: element not found');
  const prototype =
    element.tagName === 'SELECT'
      ? window.HTMLSelectElement.prototype
      : element.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value').set;
  setter.call(element, value);
  element.dispatchEvent(new window.Event('input', { bubbles: true }));
  element.dispatchEvent(new window.Event('change', { bubbles: true }));
}

function click(window, element) {
  if (!element) throw new Error('click: element not found');
  element.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const form = element.closest ? element.closest('form') : null;
  if (form && element.type === 'submit') {
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  }
}

/** The workspace drawer, when one is open, so callers assert against the right region. */
function dialog(window) {
  return window.document.querySelector('[role="dialog"]');
}

module.exports = {
  ROOT,
  bootBundle,
  click,
  dialog,
  findAll,
  findByLabel,
  parseArgs,
  setValue,
  sleep,
  textOf,
  waitFor,
};
