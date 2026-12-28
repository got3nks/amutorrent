const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { importStatic } = require('./helpers/importEsm');

// The dashboard's Active Uploads list used the torrent peer snapshot, which
// the tracker/peer scan refreshes more slowly than the item list. A seeding
// torrent whose peers all read 0 at the last scan was left out.

const torrent = (over = {}) => ({
  instanceId: 'qb-1', hash: 'aa', name: 'Sample.mkv', client: 'qbittorrent',
  uploadSpeed: 50000, peers: [{ uploadRate: 0 }, { uploadRate: 0 }], ...over
});

describe('dashboard active uploads', () => {
  let activeUploads;
  before(async () => { ({ activeUploads } = await importStatic('utils', 'activeUploads.js')); });

  it('lists a torrent that uploads while its peer snapshot reads 0', () => {
    const [row] = activeUploads([torrent()], 10);
    assert.equal(row.fileName, 'Sample.mkv');
    assert.equal(row.totalSpeed, 50000);
    assert.equal(row.clientCount, 0);
  });

  it('leaves out a file that is not uploading, whatever its old peers say', () => {
    assert.deepEqual(activeUploads([torrent({ uploadSpeed: 0, peers: [{ uploadRate: 9000 }] })], 10), []);
  });

  it('keeps the same file on two clients as two rows', () => {
    const rows = activeUploads([
      torrent(),
      { instanceId: 'amule-1', hash: 'bb', name: 'Sample.mkv', client: 'amule', uploadSpeed: 20000, peers: [{ uploadRate: 20000 }] }
    ], 10);
    assert.deepEqual(rows.map(r => [r.clientType, r.clientCount]), [['qbittorrent', 0], ['amule', 1]]);
  });

  it('sorts by speed and caps the list', () => {
    const rows = activeUploads([1, 3, 2].map(n => torrent({ hash: `h${n}`, uploadSpeed: n })), 2);
    assert.deepEqual(rows.map(r => r.totalSpeed), [3, 2]);
  });
});
