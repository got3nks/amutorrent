const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { importStatic } = require('./helpers/importEsm');
const { EC_DOWNLOAD_STATE } = require('amule-ec-node/ECDefs');

// aMule sends a source's state as the raw EDownloadState value (src/Constants.h).
// Both tables once put the Kad callback state at 12, so states 5-12 showed the
// next state's label.
const AMULE = [
  ['DS_DOWNLOADING', 'Downloading'],
  ['DS_ONQUEUE', 'On Queue'],
  ['DS_CONNECTED', 'Asking'],
  ['DS_CONNECTING', 'Connecting'],
  ['DS_WAITCALLBACK', 'Connecting via Server'],
  ['DS_WAITCALLBACKKAD', 'Connecting via Kad'],
  ['DS_REQHASHSET', 'Receiving Hashset'],
  ['DS_NONEEDEDPARTS', 'No Needed Parts'],
  ['DS_TOOMANYCONNS', 'Too Many Conns'],
  ['DS_TOOMANYCONNSKAD', 'Too Many Kad Conns'],
  ['DS_LOWTOLOWIP', 'LowID to LowID'],
  ['DS_BANNED', 'Banned'],
  ['DS_ERROR', 'Connection Error'],
  ['DS_NONE', 'Unknown'],
  ['DS_REMOTEQUEUEFULL', 'Remote Queue Full']
];

describe('aMule source download states', () => {
  it('amule-ec-node follows aMule\'s order', () => {
    assert.deepEqual(EC_DOWNLOAD_STATE, Object.fromEntries(AMULE.map(([name], i) => [name, i])));
  });

  it('labels each value with the state aMule means', async () => {
    const { DL_STATE_LABELS } = await importStatic('utils', 'amuleStates.js');
    assert.deepEqual(DL_STATE_LABELS, Object.fromEntries(AMULE.map(([, label], i) => [i, label])));
  });
});
