/**
 * What a magnet link carries, so it can go to a client that can add it (#109).
 * Self-contained, so tests load it as is.
 */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// The padded hash aMuTorrent's Torznab (and Amarr) give an ED2K file: the
// 16-byte ED2K hash followed by four zero bytes, in hex or Base32.
const isPaddedEd2k = (btih) => {
  if (btih.length === 40) return /0{8}$/.test(btih);
  const bits = [...btih.toUpperCase()].map(c => BASE32.indexOf(c).toString(2).padStart(5, '0')).join('');
  return /0{32}$/.test(bits);
};

/**
 * @param {string} link
 * @returns {'ed2k'|'torrent'|'torrentV2'|null}
 *   ed2k      - an ED2K file: urn:ed2k with a size, or a padded btih with a size
 *   torrent   - BitTorrent v1 (a btih), with or without a v2 hash
 *   torrentV2 - BitTorrent v2 only (btmh, no btih)
 *   null      - none of these
 */
export function magnetKind(link) {
  const params = new URLSearchParams(String(link).split('?')[1] || '');
  const topics = params.getAll('xt');
  const hasSize = parseInt(params.get('xl'), 10) > 0;

  if (hasSize && topics.some(t => /^urn:ed2k(hash)?:[a-f0-9]{32}$/i.test(t))) return 'ed2k';
  const btih = topics.map(t => t.match(/^urn:btih:([a-f0-9]{40}|[a-z2-7]{32})$/i)).find(Boolean)?.[1];
  if (btih) return hasSize && isPaddedEd2k(btih) ? 'ed2k' : 'torrent';
  if (topics.some(t => /^urn:btmh:1220[a-f0-9]{64}$/i.test(t))) return 'torrentV2';
  return null;
}

export default magnetKind;
