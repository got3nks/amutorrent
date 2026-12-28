const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const BaseClientManager = require('../lib/BaseClientManager');
const { QbittorrentManager } = require('../modules/qbittorrentManager');
const { RtorrentManager } = require('../modules/rtorrentManager');
const { DelugeManager } = require('../modules/delugeManager');
const { TransmissionManager } = require('../modules/transmissionManager');
const { AmuleManager } = require('../modules/amuleManager');

// Torrent peers came only from the tracker/peer scan, so the Uploads page lagged
// a scan behind the item speeds the dashboard shows. Transferring torrents now
// get their peers on every poll.

const quiet = (m) => { m.log = m.warn = m.error = m.debug = () => {}; return m; };
const viewers = (n) => ({ clients: { size: n } });

function liveManager({ wss = viewers(1) } = {}) {
  const m = quiet(new BaseClientManager());
  m.client = {};
  m.wss = wss;
  m.fetched = [];
  m._isTransferring = (i) => i.speed > 0;
  m._fetchPeers = async (items) => {
    m.fetched.push(items.map(i => i.hash));
    return new Map(items.map(i => [i.hash, [{ uploadRate: i.speed }]]));
  };
  return m;
}

const poll = async (m, items) => { await m._refreshLivePeers(items); m._mergeTrackerData(items); return items; };

describe('live peer refresh', () => {
  it('fetches peers of transferring torrents on every poll', async () => {
    const m = liveManager();
    const [a] = await poll(m, [{ hash: 'a', speed: 5 }, { hash: 'b', speed: 0 }]);
    assert.deepEqual(m.fetched, [['a']]);
    assert.equal(a.peersDetailed[0].uploadRate, 5);
  });

  it('fetches a torrent once more after it stops, so its old rate clears', async () => {
    const m = liveManager();
    await poll(m, [{ hash: 'a', speed: 5 }]);
    const [a] = await poll(m, [{ hash: 'a', speed: 0 }]);
    await poll(m, [{ hash: 'a', speed: 0 }]);
    assert.deepEqual(m.fetched, [['a'], ['a']]);
    assert.equal(a.peersDetailed[0].uploadRate, 0);
  });

  it('fetches nothing while nobody is reading', async () => {
    const m = liveManager({ wss: viewers(0) });
    await poll(m, [{ hash: 'a', speed: 5 }]);
    assert.deepEqual(m.fetched, []);
  });

  it('keeps peers a poll fetched while a slower scan pass was running', async () => {
    // 'a' is skipped by an 'active' pass, 'b' is scanned with data older than the poll.
    const m = liveManager();
    m._trackerRefreshScope = 'active';
    m._isTrackerRefreshActive = (i) => i.hash === 'b';
    const items = [{ hash: 'a', speed: 5 }, { hash: 'b', speed: 6 }];
    m._trackerCache.set('a', { trackersDetailed: [] });
    m._getItemsForTrackerRefresh = async () => items;
    m._fetchTrackersAndPeers = async () => {
      await poll(m, items);
      return { trackersByHash: new Map(), peersByHash: new Map([['b', [{ uploadRate: 1 }]]]) };
    };
    await m.refreshAllTrackers();
    assert.equal(m._peerCache.get('a').peers[0].uploadRate, 5);
    assert.equal(m._peerCache.get('b').peers[0].uploadRate, 6);
  });
});

describe('peers-only fetch, per client', () => {
  it('qBittorrent', async () => {
    const m = quiet(new QbittorrentManager());
    m.client = { getTorrentPeers: async () => ({ '10.0.0.1:6881': { up_speed: 7 }, '[::1]:51413': { up_speed: 0 } }) };
    assert.equal(m._isTransferring({ upspeed: 1 }), true);
    assert.equal(m._isTransferring({ upspeed: 0, dlspeed: 0 }), false);
    const peers = (await m._fetchPeers([{ hash: 'AA' }])).get('aa');
    assert.deepEqual(peers.map(p => [p.address, p.port, p.uploadRate]), [['10.0.0.1', 6881, 7], ['::1', 51413, 0]]);
  });

  it('rTorrent', async () => {
    const m = quiet(new RtorrentManager());
    m.client = { getAllPeersDetailed: async (hashes) => new Map(hashes.map(h => [h, [{ uploadRate: 3 }]])) };
    assert.equal(m._isTransferring({ uploadSpeed: 1 }), true);
    assert.deepEqual([...(await m._fetchPeers([{ hash: 'AA' }])).keys()], ['aa']);
  });

  it('Deluge, in one call', async () => {
    const m = quiet(new DelugeManager());
    const calls = [];
    m.client = { getTorrentsStatus: async (hashes) => { calls.push(hashes); return { aa: { peers: [{ ip: '10.0.0.1', up_speed: 4 }] }, bb: { peers: [] } }; } };
    assert.equal(m._isTransferring({ upload_payload_rate: 1 }), true);
    const map = await m._fetchPeers([{ hash: 'aa' }, { hash: 'bb' }]);
    assert.deepEqual(calls, [['aa', 'bb']]);
    assert.equal(map.get('aa')[0].uploadRate, 4);
  });

  it('Transmission, in one call', async () => {
    const m = quiet(new TransmissionManager());
    const calls = [];
    m.client = { getTorrentsFields: async (ids, fields) => { calls.push([ids, fields]); return [{ hashString: 'AA', peers: [{ address: '10.0.0.1', rateToPeer: 2 }] }]; } };
    assert.equal(m._isTransferring({ rateUpload: 1 }), true);
    const map = await m._fetchPeers([{ hashString: 'AA' }]);
    assert.deepEqual(calls, [[['AA'], ['hashString', 'peers']]]);
    assert.equal(map.get('aa')[0].uploadRate, 2);
  });
});

describe('aMule upload speed', () => {
  async function sharedFilesFor(clients) {
    const m = quiet(new AmuleManager());
    m.client = {
      getUpdate: async () => ({
        downloads: [],
        sharedFiles: [{ ecid: 1, fileHash: 'a'.repeat(32), fileName: 'Sample (fixed).avi', fileSize: 10, path: '/share' }],
        clients
      })
    };
    return (await m.fetchData()).sharedFiles;
  }

  it('sums the clients linked by ECID, even when the upload name differs', async () => {
    const [sf] = await sharedFilesFor([
      { ip: '10.0.0.1', uploadState: 0, upSpeed: 300, uploadFileEcid: 1, transferFileName: 'Sample (raw).avi' },
      { ip: '10.0.0.2', uploadState: 0, upSpeed: 200, uploadFileEcid: 1, transferFileName: 'Sample (raw).avi' }
    ]);
    assert.equal(sf.uploadSpeed, 500);
    assert.equal(sf.peers.reduce((s, p) => s + p.uploadRate, 0), 500);
  });

  it('falls back to the file name for a client without a matching ECID', async () => {
    const [sf] = await sharedFilesFor([{ ip: '10.0.0.1', uploadState: 0, upSpeed: 300, transferFileName: 'Sample (fixed).avi' }]);
    assert.equal(sf.uploadSpeed, 300);
  });
});
