/**
 * Link Converter - Convert between ED2K and magnet link formats
 *
 * ED2K Link Format:
 *   ed2k://|file|<filename>|<size>|<hash>|/
 *
 * Magnet Link Format (for Sonarr/Radarr compatibility):
 *   magnet:?xt=urn:btih:<hash_padded>&dn=<filename>&xl=<size>
 *
 * Design: ED2K hashes are MD4-based (32 hex chars) while BitTorrent info hashes
 * are SHA-1 (40 hex chars). To make Sonarr/Radarr accept our ED2K links, we:
 * 1. Pad ED2K hashes with 8 zeros (00000000) to create 40-char "fake" BitTorrent hashes
 * 2. Use urn:btih prefix so Sonarr's MonoTorrent library accepts them
 * 3. Strip the padding when converting back to ED2K links in the download client
 *
 * This allows clean round-trip conversion while maintaining compatibility with
 * Sonarr/Radarr which validate magnet links before sending to download clients.
 */

const { parseEd2kLink, base32ToHex } = require('./torrentUtils');

/**
 * Convert ED2K link or hash to magnet link
 * @param {string} hashOrLink - ED2K hash or full ed2k:// link
 * @param {string} fileName - File name (optional if full link provided)
 * @param {number} fileSize - File size in bytes (optional if full link provided)
 * @returns {object} { magnetLink, magnetHash, ed2kHash }
 */
function convertEd2kToMagnet(hashOrLink, fileName = null, fileSize = null) {
  let hash, name, size;

  const parsed = parseEd2kLink(hashOrLink);
  if (parsed.hash) {
    hash = parsed.hash;
    name = parsed.filename;
    size = parsed.size;
  } else {
    // Just a hash
    hash = hashOrLink.toLowerCase();
    name = fileName || 'unknown';
    size = fileSize || 0;
  }

  // Generate magnet link with BitTorrent URN format for Sonarr compatibility
  // ED2K hashes are 32 hex chars (MD4), BitTorrent info hashes are 40 hex chars (SHA-1)
  // We pad with 8 zeros at the end to make it look like a valid BitTorrent hash
  const magnetHash = hash + '00000000';
  const dn = encodeURIComponent(name);

  return {
    magnetLink: `magnet:?xt=urn:btih:${magnetHash}&dn=${dn}&xl=${size}`,
    magnetHash: magnetHash,
    ed2kHash: hash
  };
}

/**
 * Convert magnet link to ED2K link
 * @param {string} magnetLink - Magnet link with urn:btih or urn:ed2k format
 * @returns {object} { ed2kLink, ed2kHash, magnetHash, fileName, fileSize }
 * @throws {Error} If magnet link is not an ED2K magnet
 */
function convertMagnetToEd2k(magnetLink) {
  const params = new URLSearchParams(magnetLink.split('?')[1] || '');
  // A magnet can list several exact topics (an ED2K one next to a btih, say)
  const topics = params.getAll('xt');
  const topic = (re) => topics.map(t => t.match(re)).find(Boolean);
  let hash, magnetHash;

  // urn:btih with the padded ED2K hash (ending in 00000000), in hex or in
  // Base32 as Amarr writes it (#114)
  const btih = topic(/^urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})$/i);
  // urn:ed2k (and its urn:ed2khash alias), as eMule and aMule write magnets
  const ed2k = topic(/^urn:ed2k(?:hash)?:([a-fA-F0-9]{32})$/i);
  if (ed2k) {
    hash = ed2k[1].toLowerCase();
    magnetHash = hash;
  } else if (btih) {
    magnetHash = (btih[1].length === 32 ? base32ToHex(btih[1]) : btih[1]).toLowerCase();
    if (!magnetHash.endsWith('00000000')) {
      throw new Error('Not an ED2K magnet: a regular BitTorrent hash (no ED2K padding), which aMule cannot download');
    }
    hash = magnetHash.substring(0, 32);
  } else {
    throw new Error('Invalid magnet link: not an ED2K magnet (expected urn:btih with padding or urn:ed2k)');
  }

  // Same rules as aMule's own magnet conversion: a size is required, the name
  // falls back to a placeholder and may not contain the link separator.
  // Already decoded by URLSearchParams: decoding again broke names with a '%'
  const fileName = params.get('dn') || 'FileName.ext';
  const fileSize = parseInt(params.get('xl'), 10);
  if (!(fileSize > 0)) throw new Error('Invalid magnet link: no file size (xl)');
  if (fileName.includes('|')) throw new Error('Invalid magnet link: file name contains "|"');

  const aich = topic(/^urn:aich:([a-zA-Z2-7]{32})$/i);
  const ed2kLink = `ed2k://|file|${fileName}|${fileSize}|${hash}|${aich ? `h=${aich[1].toUpperCase()}|` : ''}/`;

  return {
    ed2kLink,
    ed2kHash: hash,
    magnetHash,
    fileName,
    fileSize
  };
}

module.exports = {
  convertEd2kToMagnet,
  convertMagnetToEd2k
};
