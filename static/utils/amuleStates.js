/**
 * Labels for the aMule source states sent over EC. Keys are the raw enum
 * values from aMule's src/Constants.h. Self-contained, so tests load it as is.
 */

// EDownloadState
export const DL_STATE_LABELS = {
  0: 'Downloading', 1: 'On Queue', 2: 'Asking', 3: 'Connecting',
  4: 'Connecting via Server', 5: 'Connecting via Kad', 6: 'Receiving Hashset',
  7: 'No Needed Parts', 8: 'Too Many Conns', 9: 'Too Many Kad Conns',
  10: 'LowID to LowID', 11: 'Banned', 12: 'Connection Error', 13: 'Unknown',
  14: 'Remote Queue Full'
};

// EUploadState
export const UL_STATE_LABELS = {
  0: 'Uploading', 1: 'On Queue', 2: 'Wait Callback', 3: 'Connecting',
  4: 'Pending', 5: 'Low to Low ID', 6: 'Banned', 7: 'Error', 8: 'None'
};

// ESourceFrom
export const SOURCE_FROM_LABELS = {
  0: '-', 1: 'Server', 2: 'Remote', 3: 'Kad',
  4: 'Exchange', 5: 'Passive', 6: 'Link', 7: 'Seeds', 8: 'Search'
};
