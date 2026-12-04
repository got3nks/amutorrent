const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeQBittorrentDownload } = require('../lib/downloadNormalizer');
const { assembleUnifiedItems } = require('../lib/unifiedItemBuilder');

// Synthetic input: no live torrent names, hashes, paths, or tracker addresses.
const torrent = {
  hash: 'a'.repeat(40),
  name: 'example.bin',
  state: 'stalledUP',
  progress: 1,
  size: 1024,
  completed: 1024,
  tracker: '',
  save_path: '/downloads',
  content_path: '/downloads/example.bin'
};

function normalizeItem(overrides = {}) {
  const download = normalizeQBittorrentDownload({ ...torrent, ...overrides });
  return assembleUnifiedItems([download], [])[0];
}

describe('qBittorrent tracker-less torrent status', () => {
  it('keeps a completed tracker-less torrent seeding without an error message', () => {
    const item = normalizeItem();
    assert.equal(item.status, 'seeding');
    assert.equal(item.complete, true);
    assert.equal(item.seeding, true);
    // The frontend treats any non-empty message as an error, even if the
    // unified status is otherwise healthy.
    assert.equal(item.message, null);
  });

  it('keeps an active tracker-less download free of error messages', () => {
    const item = normalizeItem({ state: 'downloading', progress: 0.5, completed: 512, dlspeed: 256 });
    assert.equal(item.status, 'active');
    assert.equal(item.complete, false);
    assert.equal(item.message, null);
  });

  it('does not turn a stalled download into an error when no tracker is reported', () => {
    const item = normalizeItem({ state: 'stalledDL', progress: 0.5, completed: 512 });
    assert.equal(item.status, 'active');
    assert.equal(item.message, null);
  });

  it('preserves the stopped state for a tracker-less torrent', () => {
    const item = normalizeItem({ state: 'stoppedUP' });
    assert.equal(item.status, 'stopped');
    assert.equal(item.message, null);
  });

  it('still reports real qBittorrent errors with and without a tracker', () => {
    for (const tracker of ['', 'https://tracker.example/announce']) {
      const item = normalizeItem({ state: 'error', tracker });
      assert.equal(item.status, 'error');
      assert.equal(item.message, 'Error');
    }
  });

  it('still reports missing files with and without a tracker', () => {
    for (const tracker of ['', 'https://tracker.example/announce']) {
      const item = normalizeItem({ state: 'missingFiles', tracker });
      assert.equal(item.status, 'error');
      assert.equal(item.message, 'Missing files');
    }
  });

  it('leaves healthy torrents with a tracker unchanged', () => {
    const item = normalizeItem({ tracker: 'https://tracker.example/announce' });
    assert.equal(item.status, 'seeding');
    assert.equal(item.message, null);
  });
});
