const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { parseTorrentBuffer } = require('../lib/torrentUtils');
const { QbittorrentManager } = require('../modules/qbittorrentManager');
const { DelugeManager } = require('../modules/delugeManager');
const { TransmissionManager } = require('../modules/transmissionManager');
const webSocketHandlers = require('../modules/webSocketHandlers');
const registry = require('../lib/ClientRegistry');

// On libtorrent 2, a hybrid torrent added from a .torrent file is listed under
// its truncated v2 hash (Deluge 2.2 and qBittorrent both, checked on Deluge).
// History and ownership used the v1 hash, so the history entry went "missing",
// its download-finished event never fired, and its owner lost control of it.

const quiet = (m) => { m.log = m.warn = m.error = m.debug = () => {}; return m; };

// d8:announce0:4:info<INFO>e
const torrent = (info) => Buffer.concat([Buffer.from('d8:announce0:4:info'), Buffer.from(info), Buffer.from('e')]);
const V1_INFO = 'd6:lengthi10e4:name10:Sample.bin12:piece lengthi16384e6:pieces20:aaaaaaaaaaaaaaaaaaaae';
const HYBRID_INFO = 'd9:file treed10:Sample.bind0:d6:lengthi10eeee6:lengthi10e12:meta versioni2e4:name10:Sample.bin12:piece lengthi16384e6:pieces20:aaaaaaaaaaaaaaaaaaaae';
const sha = (alg, s) => crypto.createHash(alg).update(s).digest('hex');
const V1 = sha('sha1', HYBRID_INFO);
const V2_ID = sha('sha256', HYBRID_INFO).slice(0, 40);

describe('parseTorrentBuffer', () => {
  it('gives the truncated v2 hash of a hybrid torrent', () => {
    const { hash, hashV2 } = parseTorrentBuffer(torrent(HYBRID_INFO));
    assert.equal(hash, V1);
    assert.equal(hashV2, V2_ID);
  });

  it('gives none for a v1 torrent', () => {
    assert.equal(parseTorrentBuffer(torrent(V1_INFO)).hashV2, null);
  });
});

describe('ids a just-added torrent is listed under', () => {
  it('qBittorrent on libtorrent 2: the truncated v2 hash first', () => {
    const m = quiet(new QbittorrentManager());
    m._libtorrentVersion = '2.0.11.0';
    assert.deepEqual(m._torrentIds({ hash: V1, hashV2: V2_ID }), [V2_ID, V1]);
    m._libtorrentVersion = '1.2.20.0';
    assert.deepEqual(m._torrentIds({ hash: V1, hashV2: V2_ID }), [V1]);
  });

  it('Deluge and Transmission: the id the client returned first', () => {
    for (const M of [DelugeManager, TransmissionManager]) {
      assert.deepEqual(quiet(new M())._torrentIds({ hash: V1, hashV2: V2_ID }, V2_ID.toUpperCase()), [V2_ID, V1]);
    }
  });

  it('Deluge reports the id it gave a .torrent, and history uses it', async () => {
    const m = quiet(new DelugeManager());
    const tracked = [];
    m.trackDownload = (hash) => tracked.push(hash);
    m.client = { addTorrentFile: async () => V2_ID };
    assert.deepEqual(await m.addTorrentRaw(torrent(HYBRID_INFO)), [V2_ID, V1]);
    assert.deepEqual(tracked, [V2_ID]);
  });
});

describe('Deluge peer addresses', () => {
  it('splits "ip:port", IPv6 included', () => {
    const peers = quiet(new DelugeManager())._parsePeers([{ ip: '10.0.0.1:51413' }, { ip: '2001:db8::1:6881' }]);
    assert.deepEqual(peers.map(p => [p.address, p.port]), [['10.0.0.1', 51413], ['2001:db8::1', 6881]]);
  });
});

describe('adding a .torrent file over WebSocket', () => {
  let owned, originalUserManager;
  beforeEach(() => {
    owned = [];
    originalUserManager = webSocketHandlers.userManager;
    webSocketHandlers.userManager = { recordOwnership: (key) => owned.push(key) };
    registry.register('dl-1', 'deluge', {
      instanceId: 'dl-1', clientType: 'deluge', displayName: 'dl-1',
      isConnected: () => true, isEnabled: () => true,
      addTorrentRaw: async () => [V2_ID, V1]
    });
  });
  afterEach(() => {
    registry.unregister('dl-1');
    webSocketHandlers.userManager = originalUserManager;
  });

  it('owns every id the client may list it under', async () => {
    await webSocketHandlers.handleAddTorrentFile(
      { fileData: torrent(HYBRID_INFO).toString('base64'), fileName: 'x.torrent', instanceId: 'dl-1' },
      { clientInfo: { username: 'tester', userId: 7 }, categoryManager: { getByName: () => null },
        send() {}, broadcast() {}, log() {}, error() {}, warn() {}, debug() {} }
    );
    assert.deepEqual(owned, [`dl-1:${V2_ID}`, `dl-1:${V1}`]);
  });
});
