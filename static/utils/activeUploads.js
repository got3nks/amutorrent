/**
 * Files uploading right now, for the dashboard. Self-contained, so tests load
 * it as is.
 *
 * Decided on item.uploadSpeed, which every client refreshes on each poll.
 * Torrent peers come from a slower tracker/peer scan, and a seeding torrent's
 * peers often all read 0 between choke rounds, so the peer snapshot alone hid
 * torrents that were uploading.
 *
 * @param {Array} items - Unified items
 * @param {number} maxItems
 * @returns {Array<{ key, fileName, totalSpeed, clientCount, clientType, category }>}
 */
export function activeUploads(items, maxItems) {
  return (items || [])
    .filter(item => item.uploadSpeed > 0)
    .map(item => ({
      key: `${item.instanceId || ''}:${item.hash}`,
      fileName: item.name,
      totalSpeed: item.uploadSpeed,
      clientCount: (item.peers || []).filter(p => p.uploadRate > 0).length,
      clientType: item.client,
      category: item.category
    }))
    .sort((a, b) => b.totalSpeed - a.totalSpeed)
    .slice(0, maxItems);
}
