const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const arrManager = require('../modules/arrManager');
const prowlarrAPI = require('../modules/prowlarrAPI');

// Requests to Sonarr/Radarr and Prowlarr had no timeout: a server that accepts
// the connection and never answers hung them for good. #116 fixed the command
// status poll; these cover the remaining requests.

describe('requests to a server that never answers', () => {
  let server, base;

  before(async () => {
    // Redirects /redirect to /hang, which never answers
    server = http.createServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { location: `${base}/hang` });
        res.end();
      }
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => server.close());

  it('Sonarr/Radarr: fetchJson gives up after its timeout', async () => {
    const original = arrManager.requestTimeoutMs;
    arrManager.requestTimeoutMs = 200;
    try {
      const started = Date.now();
      await assert.rejects(arrManager.fetchJson(`${base}/hang`), { name: 'TimeoutError' });
      assert.ok(Date.now() - started < 2000);
    } finally {
      arrManager.requestTimeoutMs = original;
    }
  });

  for (const path of ['/hang', '/redirect']) {
    it(`Prowlarr: downloading a result gives up after its timeout (${path})`, async () => {
      const original = prowlarrAPI.downloadTimeoutMs;
      prowlarrAPI.downloadTimeoutMs = 200;
      try {
        const started = Date.now();
        await assert.rejects(prowlarrAPI.downloadTorrentFile(`${base}${path}`), { name: 'TimeoutError' });
        assert.ok(Date.now() - started < 2000);
      } finally {
        prowlarrAPI.downloadTimeoutMs = original;
      }
    });
  }
});
