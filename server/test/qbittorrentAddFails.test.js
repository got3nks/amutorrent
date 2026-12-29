const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const QBittorrentHandler = require('../lib/qbittorrent/QBittorrentHandler');

function makeHandler() {
  const added = [];
  const handler = new QBittorrentHandler();
  handler.getAmuleClient = () => ({ addEd2kLink: async (link) => { added.push(link); return true; } });
  handler.hashStore = { setMapping() {} };
  handler.categoryCacheInitialized = true;
  return { handler, added };
}

async function add(handler, urls) {
  const res = { statusCode: 200, body: undefined,
    status(code) { this.statusCode = code; return this; },
    send(body) { this.body = body; return this; },
    json(body) { this.body = body; return this; } };
  await handler.addTorrent({ body: { urls } }, res);
  return res;
}

describe('qBittorrent torrents/add (#119)', () => {
  it('answers "Fails." for a regular BitTorrent magnet, so Sonarr/Radarr see the failure', async () => {
    const { handler, added } = makeHandler();
    const res = await add(handler, 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Sample.Movie.mkv');
    assert.equal(res.body, 'Fails.');
    assert.equal(added.length, 0);
  });

  it('answers "Ok." for an ED2K magnet', async () => {
    const { handler, added } = makeHandler();
    const res = await add(handler, 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef00000000&dn=Sample.Movie.mkv&xl=1000');
    assert.equal(res.body, 'Ok.');
    assert.equal(added.length, 1);
  });
});
