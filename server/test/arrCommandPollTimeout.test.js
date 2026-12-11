const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const arrManager = require('../modules/arrManager');
const config = require('../modules/config');

// waitForCommandCompletion only checked its deadline between polls, so a
// Sonarr/Radarr that accepted the connection and never answered blocked the
// search scheduler forever.

describe('Sonarr/Radarr command polling', () => {
  let originalFetch, originalRuntime;

  beforeEach(() => {
    originalFetch = global.fetch;
    originalRuntime = config.runtimeConfig;
    config.runtimeConfig = {
      ...originalRuntime,
      integrations: {
        sonarr: { enabled: true, url: 'http://sonarr.local:8989', apiKey: 'k', searchIntervalHours: 6 }
      }
    };
    arrManager.log = arrManager.warn = arrManager.error = () => {};
  });

  afterEach(() => {
    global.fetch = originalFetch;
    config.runtimeConfig = originalRuntime;
  });

  it('gives up at the deadline when the status request never answers', async () => {
    // Hangs until its AbortSignal fires, like a half-open TCP connection.
    global.fetch = (url, opts = {}) => new Promise((resolve, reject) => {
      opts.signal?.addEventListener('abort', () => reject(opts.signal.reason));
    });
    const started = Date.now();
    const outcome = await Promise.race([
      arrManager.waitForCommandCompletion('sonarr', 1, 200).then(() => 'returned'),
      new Promise(r => setTimeout(() => r('hung'), 3000))
    ]);
    assert.equal(outcome, 'returned');
    assert.ok(Date.now() - started < 2000);
  });
});
