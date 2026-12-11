const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { importStatic } = require('./helpers/importEsm');
const { parseMagnetUri, stripV2Topics } = require('../lib/torrentUtils');
const { convertMagnetToEd2k } = require('../lib/linkConverter');
const webSocketHandlers = require('../modules/webSocketHandlers');
const registry = require('../lib/ClientRegistry');
const { QbittorrentManager } = require('../modules/qbittorrentManager');

// Magnets went to the torrent clients whatever they carried (#109). An ED2K
// magnet belongs to aMule or Rucio, and a BitTorrent v2-only one only to a
// client built on libtorrent 2: the others refuse it, and rTorrent even
// reports success and adds nothing.

const MD4 = '0123456789abcdef0123456789abcdef';
const V1 = 'b'.repeat(40);
const V2 = `1220${'c'.repeat(64)}`;
const V2_ID = 'c'.repeat(40); // the truncated v2 hash qBittorrent keys the torrent by

describe('magnetKind (Add Download routing)', () => {
  let magnetKind;
  beforeEach(async () => { ({ magnetKind } = await importStatic('utils', 'magnetKind.js')); });

  it('sends ED2K magnets to the ED2K clients', () => {
    assert.equal(magnetKind(`magnet:?xt=urn:ed2k:${MD4}&xl=10&dn=Sample.avi`), 'ed2k');
    assert.equal(magnetKind(`magnet:?xt=urn:ed2khash:${MD4}&xl=10`), 'ed2k');
    // aMuTorrent's own padded hash, in hex and as Amarr writes it in Base32
    assert.equal(magnetKind(`magnet:?xt=urn:btih:${MD4}00000000&xl=10`), 'ed2k');
    assert.equal(magnetKind('magnet:?xt=urn:btih:AERUKZ4JVPG66AJDIVTYTK6N54AAAAAA&xl=10'), 'ed2k');
  });

  it('needs a size for an ED2K magnet, as aMule does', () => {
    assert.equal(magnetKind(`magnet:?xt=urn:ed2k:${MD4}&dn=Sample.avi`), null);
  });

  it('sends v1 and hybrid magnets to the torrent clients', () => {
    assert.equal(magnetKind(`magnet:?xt=urn:btih:${V1}`), 'torrent');
    assert.equal(magnetKind(`magnet:?xt=urn:btih:${V1}&xt=urn:btmh:${V2}`), 'torrent');
    assert.equal(magnetKind('magnet:?xt=urn:btih:MFRGGZDFMZTWQ2LKNNWG23TPOBYXE43U&xl=10'), 'torrent');
  });

  it('marks v2-only magnets', () => {
    assert.equal(magnetKind(`magnet:?xt=urn:btmh:${V2}&dn=Sample`), 'torrentV2');
  });
});

describe('magnet helpers', () => {
  it('reads the truncated v2 hash next to the v1 one', () => {
    const { hash, hashV2 } = parseMagnetUri(`magnet:?xt=urn:btih:${V1}&xt=urn:btmh:${V2}`);
    assert.equal(hash, V1);
    assert.equal(hashV2, V2_ID);
  });

  it('drops only the v2 topic for a client without v2', () => {
    assert.equal(stripV2Topics(`magnet:?xt=urn:btih:${V1}&xt=urn:btmh:${V2}&dn=Sample&tr=x`), `magnet:?xt=urn:btih:${V1}&dn=Sample&tr=x`);
  });

  it('converts an ED2K magnet like aMule does', () => {
    const aich = 'A'.repeat(32);
    // The ED2K topic need not come first
    const { ed2kLink } = convertMagnetToEd2k(`magnet:?xt=urn:btih:${V1}&xt=urn:ed2k:${MD4}&xt=urn:aich:${aich}&xl=10&dn=Sample.avi`);
    assert.equal(ed2kLink, `ed2k://|file|Sample.avi|10|${MD4}|h=${aich}|/`);
    assert.equal(convertMagnetToEd2k(`magnet:?xt=urn:ed2khash:${MD4}&xl=10`).ed2kLink, `ed2k://|file|FileName.ext|10|${MD4}|/`);
    assert.throws(() => convertMagnetToEd2k(`magnet:?xt=urn:ed2k:${MD4}&dn=x`), /file size/);
    assert.throws(() => convertMagnetToEd2k(`magnet:?xt=urn:ed2k:${MD4}&xl=10&dn=a%7Cb`), /contains "\|"/);
  });
});

describe('adding magnets', () => {
  let added, owned, sent, originalUserManager, originalBroadcast;

  const fakeTorrentClient = (instanceId, bittorrentV2) => ({
    instanceId, clientType: 'qbittorrent', displayName: instanceId,
    isConnected: () => true, isEnabled: () => true,
    getRuntimeCapabilities: () => ({ bittorrentV2 }),
    hashFromLink: (link) => parseMagnetUri(link).hash,
    addMagnet: async (link) => { added.push({ instanceId, link }); }
  });

  const context = () => ({
    clientInfo: { username: 'tester', userId: 7, isAdmin: true },
    categoryManager: { getByName: () => null },
    send: (m) => sent.push(m), broadcast() {}, log() {}, error() {}, warn() {}, debug() {}
  });

  beforeEach(() => {
    added = []; owned = []; sent = [];
    originalUserManager = webSocketHandlers.userManager;
    webSocketHandlers.userManager = { recordOwnership: (key) => owned.push(key) };
    originalBroadcast = webSocketHandlers.broadcastItemsUpdate;
    webSocketHandlers.broadcastItemsUpdate = async () => {};
    registry.register('qb-lt1', 'qbittorrent', fakeTorrentClient('qb-lt1', false));
    registry.register('qb-lt2', 'qbittorrent', fakeTorrentClient('qb-lt2', true));
    registry.register('amule-x', 'amule', {
      instanceId: 'amule-x', clientType: 'amule', displayName: 'amule-x',
      isConnected: () => true, isEnabled: () => true,
      ensureCategoryId: async () => 0,
      hashFromLink: () => MD4,
      addLink: async (link) => { added.push({ instanceId: 'amule-x', link }); return true; }
    });
  });

  afterEach(() => {
    for (const id of ['qb-lt1', 'qb-lt2', 'amule-x']) registry.unregister(id);
    webSocketHandlers.userManager = originalUserManager;
    webSocketHandlers.broadcastItemsUpdate = originalBroadcast;
  });

  const addMagnets = (instanceId, links) => webSocketHandlers.handleAddMagnetLinks({ links, instanceId }, context());

  it('refuses a v2-only magnet for a client without v2, instead of a false success', async () => {
    await addMagnets('qb-lt1', [`magnet:?xt=urn:btmh:${V2}`]);
    assert.equal(added.length, 0);
    assert.equal(sent.at(-1).results[0].success, false);
  });

  it('adds a hybrid magnet by its btih to a client without v2', async () => {
    await addMagnets('qb-lt1', [`magnet:?xt=urn:btih:${V1}&xt=urn:btmh:${V2}&dn=Sample`]);
    assert.equal(added[0].link, `magnet:?xt=urn:btih:${V1}&dn=Sample`);
    assert.deepEqual(owned, [`qb-lt1:${V1}`]);
  });

  it('passes a hybrid magnet whole to a v2 client, and owns both ids', async () => {
    // libtorrent 2 re-keys a hybrid torrent to its truncated v2 hash
    const link = `magnet:?xt=urn:btih:${V1}&xt=urn:btmh:${V2}&dn=Sample`;
    await addMagnets('qb-lt2', [link]);
    assert.equal(added[0].link, link);
    assert.deepEqual(owned, [`qb-lt2:${V1}`, `qb-lt2:${V2_ID}`]);
  });

  it('adds a v2-only magnet to a v2 client under its v2 id', async () => {
    await addMagnets('qb-lt2', [`magnet:?xt=urn:btmh:${V2}`]);
    assert.equal(added.length, 1);
    assert.deepEqual(owned, [`qb-lt2:${V2_ID}`]);
  });

  it('turns an ED2K magnet into an ed2k:// link for aMule', async () => {
    await webSocketHandlers.handleAddLinks({ links: [`magnet:?xt=urn:ed2k:${MD4}&xl=10&dn=Sample.avi`], instanceId: 'amule-x' }, context());
    assert.deepEqual(added, [{ instanceId: 'amule-x', link: `ed2k://|file|Sample.avi|10|${MD4}|/` }]);
  });
});

describe('qBittorrent BitTorrent v2 support', () => {
  it('follows the libtorrent version it is built on', () => {
    const m = new QbittorrentManager();
    for (const [version, v2] of [['2.0.11.0', true], ['1.2.20.0', false], [null, false]]) {
      m._libtorrentVersion = version;
      assert.equal(m.getRuntimeCapabilities().bittorrentV2, v2, String(version));
    }
  });
});
