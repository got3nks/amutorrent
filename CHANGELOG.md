# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.11.2] - Hybrid Torrents in History, Peers Right After Connecting

### 🐛 Fixed

- **Hybrid torrents on libtorrent 2 dropped out of history.** qBittorrent and Deluge built on libtorrent 2 list a hybrid torrent (BitTorrent v1 and v2) by its v2 hash when it is added from a `.torrent` file, and qBittorrent also when it is added from a magnet link. aMuTorrent recorded it under the v1 hash, so its history entry was marked missing and the "download finished" notification and event script never ran. With user management on, the user who added it could not pause or delete it. aMuTorrent now records the torrent under the hash the client uses. This applies to torrents added from the web interface and from Prowlarr.
- **Torrent peers went missing after returning to the web interface.** While no browser is connected, aMuTorrent does not fetch torrent peers. After switching back to a browser tab that had been in the background for a minute or more, the peers could stay missing until the page was reloaded, and after opening the web interface they took a few seconds to appear. In that time the info window showed no peers table, and Shared Files and Uploads disagreed. The peers now come back on their own as soon as the browser reconnects.
- **Deluge peers showed the port as part of the address.** The address now shows the IP only, and the port is shown separately.

---

## [3.11.1] - Upload Lists That Agree, Correct aMule Source States

### 🐛 Fixed

- **Most aMule source states showed the wrong label.** In a download's source list, every state from "Connecting via Kad" to "Connection Error" showed the label of the next state in aMule's list. For example, sources with no needed parts showed "Too Many Conns", LowID to LowID sources showed "Banned", and banned sources showed "Error". Each state now has the same meaning as in aMule, and "Remote Queue Full" is added (#117).
- **Torrents that were uploading could be missing from the home dashboard.** The Active Uploads widget decided from a peer list that is refreshed less often than the torrent list, so it often missed torrents that had just started uploading. It now uses each torrent's own upload speed. When the same file was uploading on two clients, only one of them was listed; both are listed now.
- **The Uploads page and the dashboard showed different files and speeds.** For torrents, the Uploads page used peer data that could be 15 to 30 seconds old on a large library. The peers of torrents that are uploading or downloading are now refreshed on every update, so both pages show the same transfers. This applies to qBittorrent, rTorrent, Deluge and Transmission.
- **Some aMule shared files showed no upload speed while uploading.** aMule's name for a file it is uploading can differ from the shared file's name, and the upload speed was matched by name. It is now matched by aMule's file ID, the same way as the upload list. This also corrects the UL Speed column in Shared Files.

### 📦 Dependencies

- **amule-ec-node updated** with the same fix for aMule's source state values (got3nks/amule-ec-node#11).

---

## [3.11.0] - Magnets That Find Their Client, Steadier Sonarr and Radarr

### ✨ Added

- **Magnet links go to a client that can add them.** Until now every magnet went to the selected torrent client, whatever it contained. aMuTorrent now looks at what the link carries (#109):
  - ED2K magnets (`urn:ed2k` with a size) go to aMule or Rucio, turned into an `ed2k://` link with the same rules aMule uses, and with the AICH hash kept when present.
  - Magnets for BitTorrent v2 only go to a client that supports v2. In practice that is qBittorrent built on libtorrent 2, which aMuTorrent now detects. The other clients refuse these links, and rTorrent even reported success without adding anything; such a link is now refused straight away with a clear message.
  - Hybrid magnets (v1 and v2) reach a client without v2 support by their v1 hash only, so they also work on rTorrent before 0.16.25.
  - In Add Download, when you paste only v2 links, the client picker offers only the clients that support them. In a mixed paste, those clients are marked "(v2)".
- **Amarr magnet links work with the qBittorrent-compatible API.** Amarr builds the same kind of ED2K magnet as aMuTorrent, but writes the hash in Base32. Both forms are now accepted, so Amarr's indexers can feed Sonarr and Radarr through aMuTorrent with its aMule categories (#114).

### 🐛 Fixed

- **Radarr and Sonarr could miss a finished download when two categories shared a folder.** The qBittorrent-compatible API reported a finished aMule download under whichever category matched its folder first, so a request filtered by the download's own category did not find it. It is now reported under the category it was added with. Moving a download to another category, or renaming a category, still shows up correctly (#111, #112, contributed by @djtorke).
- **Healthy qBittorrent torrents showed a red Error badge.** qBittorrent reports no tracker when none is working, which is normal for torrents running on DHT and PEX, and aMuTorrent showed that as an error. Only qBittorrent's real error states are shown as errors now (#115, contributed by @kjsolo).
- **The Sonarr and Radarr scheduler could hang for good.** If Sonarr or Radarr accepted a connection and never answered, the scheduled refresh and searches stopped and never resumed. Every request now has a time limit: a waiting command gives up at its deadline (#116, contributed by @ofri-peretz), and the other requests give up after 60 seconds. Downloading a Prowlarr search result gives up after 30 seconds.
- **File names containing `%` could not be added through the qBittorrent-compatible API.** The name was decoded twice, and the add failed with "URI malformed". This affected every magnet, not only Amarr's.
- **With user management on, users could lose control of their hybrid torrents on qBittorrent.** qBittorrent built on libtorrent 2 identifies a hybrid torrent by its v2 hash, but aMuTorrent recorded the owner under the v1 hash only, so a user without the "edit all downloads" permission could not pause or delete their own hybrid torrent. Both hashes are recorded now.

### 📝 Documentation

- **The Torznab address now ends with a slash: `http://HOST:4000/indexer/amule/`.** Sonarr and Radarr add `/api` themselves, so the address the guide gave (`…/indexer/amule/api`) never worked, and Medusa needs the trailing slash to keep `/amule` in the address. The in-app help and the integration guide now give the same address, and the guide has a short note for Medusa and other apps (#113).

---

## [3.10.0] - Rucio, Encrypted aMule Connections, Safer Moves and Deletes

### ✨ Added

- **Rucio is now supported as a download client.** Rucio is a P2P daemon that runs its own libp2p network and also reaches eMule/Kad. aMuTorrent shows its downloads and shared files, keeps categories in sync in both directions, searches Rucio and eMule/Kad together, and adds `ed2k://` and `rucio:` links. It can be set up in the setup wizard, in Settings, or with the new `RUCIO_*` environment variables. See [Rucio Integration](docs/RUCIO.md) (#59, #60, contributed by @ogarcia).
- **Encrypted connections to aMule.** aMule 3.1 and later can encrypt the connection to aMuTorrent, and aMule 3.3 adds a stronger login. A new **Connection Security** setting for each aMule instance chooses how strict to be: `compatible` (any aMule, the default), `encrypted` (aMule 3.1 and later) or `strict` (aMule 3.3 and later). `compatible` still encrypts whenever aMule offers it. Test Connection now shows what was agreed, for example "encrypted (ChaCha20-Poly1305), SRP login", so you can see how far you can tighten it. The setting is in the client settings, the setup wizard, or `AMULE_SECURITY`. Saved configurations need no change.

### 🐛 Fixed

- **Sonarr and Radarr kept an imported aMule download in their queue.** Sonarr and Radarr remove a download from the client right after importing it, seconds after aMule finished it, and before aMule had added the file to its shared files. aMuTorrent looked for the file there, did not find it, and the removal failed with "File path required for shared file deletion". A just-finished file is now found in its category folder, and removed (#110).
- **Deleting a finished aMule download from the web interface failed.** aMule keeps a finished download in its list until it is cleared, and deleting it from there failed with the same "File path required" error. It is now deleted like a shared file, and aMule's finished entry is cleared so the row does not stay behind.
- **A failed move could delete the only copy of a file.** Moving a file to another folder renames it first and then tells the client the new location. If the client did not answer at that moment (for example rTorrent disconnected), the clean-up deleted the file at the new location, which by then was the only copy. A failed move now puts the file back where it was. A move interrupted by a restart is handled the same way.
- **Deleting a mix of files could delete torrent data you asked to keep.** In the Shared Files view, deleting an aMule shared file together with a torrent, with "Also delete files" unchecked, also deleted the torrent's data. The checkbox now applies to each item separately. An aMule download that was still running in the same selection was also not cancelled; it now is.
- **Sonarr and Radarr refreshes failed with "HTTP 405 Method Not Allowed".** When the Sonarr or Radarr address in Settings ended with a slash, the scheduled refresh and missing-item searches failed, while the Test button still passed. The trailing slash is now ignored (#103).
- **The Sonarr/Radarr file delete could miss a file under a mapped path.** When aMuTorrent sees the download folders under different paths than aMule (Docker volume mappings), removing an imported file looked in aMule's path, logged "File already gone", and left the file on disk. It now uses the mapped path, like deleting from the web interface does.
- **Four REST API endpoints always failed.** `/api/v1/amule/stats-tree`, `/amule/server-info`, `/amule/servers` and `/logs/amule` answered "context.error is not a function" since 3.8.0. They now return their data.
- **Magnet links with a base32 hash recorded no owner.** With user management on, a user without the "edit all downloads" permission could not pause or delete a torrent they had added from such a link. The owner is now recorded.
- **The search box could stay on "Searching..." for good.** When no connected client could run the search, the error was shown but the box stayed locked. It is now released.

### 🔧 Changed

- **Settings: "aMule Instance for \*arr" is now "Instance for \*arr".** The saved setting moves from `integrations.amuleInstanceId` to `integrations.arrInstanceId`, and existing configurations are updated automatically on start. Category data is updated the same way. If you go back to an older version, it uses the first connected aMule for \*arr again, and re-links categories when it connects.
- **REST API: adding a magnet or torrent without an instance** now uses any connected client that accepts magnet links, instead of looking for an rTorrent. `clientId` still picks a client type when given.

### 📦 Dependencies

- **amule-ec-node upgraded to 3.0.0**, which brings the encrypted aMule connection and the SRP login above.

---

## [3.9.8] - Imports That Wait for the File, Configurable Refresh

### 🐛 Fixed

- **Sonarr and Radarr tried to import aMule downloads before the file was there.** aMuTorrent reported a download as complete as soon as aMule had all the data. But aMule still has to check the file and move it from its temp folder to the category folder. When those two folders are on different disks or Docker mounts, that move is a full copy, and Sonarr and Radarr tried to import during it, failing with "path does not exist". A download now shows as "moving" until aMule has finished, which Sonarr and Radarr treat as still downloading. In testing with a 2 GB file, 3.9.7 reported it complete 13 seconds before it existed; now it is reported complete only once it is in place. Completion notifications and download history wait for this moment too (#100).
- **Sonarr and Radarr never retried a failed aMule import.** When aMule finished a download, it could drop out of its category and show aMule's Incoming folder as its location. Sonarr and Radarr only look at their own category, so they took the download as removed and never tried again. This mostly hit categories that Sonarr or Radarr had created themselves. Finished downloads now stay in their category, with the correct path (#100).
- **Sonarr and Radarr got an error when creating a category, even though it worked.** aMule created the category, but aMuTorrent answered with an error, and the new category stayed invisible to Sonarr and Radarr for up to 5 minutes. It now answers correctly and the category can be used at once. If aMule refuses the folder you asked for and uses its default folder instead, a warning in the log says so.
- **BitTorrent tracker and peer scans could pile up.** The scans started every 10 seconds whether or not the previous one had finished, which with qBittorrent meant about 12,000 requests a minute for 1,000 torrents. A reconnect during the first scan could also start a second set of scans, and stopping did not always stop them. A scan now starts only after the previous one has finished, and stopping works (#99).
- **API clients could get data half a minute old.** With no browser open, `/api/v1/data/snapshot` served whatever the last download history update had left, up to 30 seconds old, or data that never changed when history was turned off. It now refreshes stale data before answering, and a recent API request keeps the data current. In testing, data went from 7 to 28 seconds old to under 3 seconds (#99).

### ✨ Added

- **Control how often aMuTorrent refreshes, useful for large libraries.** Three new settings (#99, contributed by @itlezy):
  - `DATA_REFRESH_INTERVAL_MS` (default `3000`) sets how often the download, shared and upload lists are fetched. Speeds, charts and connection status still update every 3 seconds, and your own actions still show on the next update.
  - `TRACKER_REFRESH_INTERVAL_MS` (default `10000`) sets the pause between BitTorrent tracker and peer scans.
  - `TRACKER_REFRESH_SCOPE` set to `active` scans only torrents that are transferring, connected to peers or downloading; the others get their trackers fetched when you open them. The default, `all`, scans every torrent as before.

  With no browser open and no recent API request, aMuTorrent now only fetches what download history needs, and tracker scans only cover torrents it has not seen before. See the [configuration reference](docs/CONFIGURATION.md) for details.

### 📦 Dependencies

- **proxy-addr upgraded to 2.0.8**, which fixes CVE-2026-90711. aMuTorrent was not affected: the flaw needs a trusted proxy subnet written in a specific notation, and aMuTorrent never sets one (#102).

---

## [3.9.7] - Searches That Wait in Line

### 🐛 Fixed

- **A large Sonarr, Radarr or Medusa backlog kept failing with "Timed out waiting for the aMule search lock".** aMule can only run one search at a time, so searches have to wait for each other. But a search kept waiting, and then ran on both networks, even after the app that asked for it had given up. Under a backlog, most of aMule's search time went to answers nobody would read, and the searches still waiting behind them timed out. A search is now dropped as soon as the app that asked for it disconnects, whether it is still waiting or already running. In testing, the next search in line was answered after 104 seconds instead of 157.
- **Waiting searches were served in no particular order.** Whichever one happened to check first got the next turn, so an older search could keep losing to newer ones until it timed out. Searches now take turns in the order they arrived, and each one finishes both ED2K and Kad before the next one starts. A search you start from the web interface can still run between those two steps.

---

## [3.9.6] - A Steady aMule Connection

### 🐛 Fixed

- **Every time aMule went away, aMuTorrent kept one more connection open to it.** If aMule restarted or dropped for a moment, aMuTorrent reconnected correctly, but the old connection also came back by itself and stayed open next to the new one. Two outages left three connections, and they kept piling up until aMuTorrent restarted. Now there is exactly one connection, however often aMule goes away. This needs no settings change.
- **Long titles starting with an accented word could not be found on Kad.** Kad looks up one word from the search, and an accented word only reaches files published with that exact spelling. aMuTorrent already swaps in a plain word from the same title, but it skipped long titles, so a Sonarr or Radarr search for a long title starting with an accented word found nothing on Kad. Those are now handled like any other title.

### 🔧 Changed

- **Less alarming logs on Kad searches.** A Kad search typed in the web interface could log that its words had been "reordered", even when nothing useful changed. This happened when the first word was very short, which aMule already skips when choosing the lookup word. That useless reordering is gone, and the remaining note is logged at debug level only.

---

## [3.9.5] - Accents in the Search Box, Faster Searches on aMule 3.1

### 🐛 Fixed

- **An accented search typed in the web interface returned only half the files.** Searching for a title with an accent could come back with only the files spelled with the accent, while searching the plain spelling returned both. The cause is that the same accented letter has two encodings that look identical on screen, and ED2K servers understand only one of them. Text pasted from a file manager, macOS Finder in particular, uses the other one, so the search was silently unmatchable. Automatic searches from Sonarr and Radarr were already corrected for this; searches you type are now corrected too. Only the encoding is changed - the words sent are still exactly the ones you typed, so the results always match what is on screen.
- **A Kad search typed in the web interface and beginning with an accented word found nothing.** Kad picks one word from the search to decide which part of the network to ask, and an accented one only reaches files published with that exact spelling. A plain word from the same search is now used instead, as it already was for automatic searches. This does not change which files can match, only where they are looked for.

### 🔧 Changed

- **Sonarr, Radarr and Medusa searches are around ten seconds faster on aMule 3.1 and newer.** Every search paused for five seconds before checking its progress, once for each network, because older aMule versions report a misleading figure in the moment just after a search starts - often the previous search's. aMule 3.1 says which search the figure belongs to, so the pause is no longer needed there and is skipped automatically. On aMule 3.0.x nothing changes: the pause is still required, and without it a search would be recorded as finished with nothing found.

---

## [3.9.4] - Accented Titles, and Faster Searches

### 🐛 Fixed

- **Series and films with accented titles returned nothing.** A title or episode name carrying an accent, `é` or `à` for instance, could come back empty from both networks. There were two separate causes. The same accented letter has two encodings that look identical on screen, and ED2K servers only understand one of them, so half the time the search was silently unmatchable. And aMule's own Kad network does not treat accented and plain letters as equivalent at all, so a title spelled one way could not find a file spelled the other. Searches are now normalised before they are sent, and the Kad half is rewritten to match files whatever spelling they were published under.
- **Titles beginning with an accented word were unreachable on Kad.** Kad picks a single word from the search to decide where to look, and an accented one only ever reached files published with that exact spelling. A plain word is now used instead, which in testing took a search from no results at all to thirteen.
- **Curly apostrophes broke searches.** A title copied with a typographic apostrophe, the kind word processors and many metadata sources produce, does not match the plain one used in filenames. It is now converted before searching.
- **A search that timed out was remembered as "nothing found".** If a search was cut short, or aMule rejected it, the empty result was cached for ten minutes and served to every later request without searching again. Only searches that actually finish are cached now. A search that genuinely finds nothing is still remembered, since repeating it would be wasted work.
- **Kad searches waited for a delay that only exists for ED2K.** Every search paused for the ED2K flood-protection gap, including Kad, which has no such limit, and then reset the timer so the next ED2K search waited again. On one report this added ten seconds of pure waiting to every *arr search.

### 🔧 Changed

- **The gap between ED2K searches now defaults to 5 seconds instead of 10.** This is what the configuration reference and the sample `.env` already documented; the code disagreed with them. Combined with the fix above, an *arr search reaches both networks noticeably sooner. Operators who see dropped searches can raise `ED2K_SEARCH_DELAY_MS` again.

---

## [3.9.3] - Searches That Reach aMule

### 🐛 Fixed

- **Series with a country suffix in the name never returned anything.** aMule reads a search as a boolean expression, and it treats brackets of the round kind as part of that expression rather than as part of the name. A show like `Example Show (US)` made the whole search invalid, so aMule rejected it and Sonarr saw an empty list, every time, for every episode. Those characters are now removed before the search is sent, which also covers movie, music and plain searches. When aMule does reject a search, the log now shows the query that was sent, so the next one of these is a one-line diagnosis rather than a guess (#89).
- **aMuTorrent's own automatic Sonarr and Radarr search blocked itself.** aMule can only run one search at a time. aMuTorrent claimed that slot for the whole automatic run, then asked Sonarr to search and waited - but Sonarr searching means Sonarr asking aMuTorrent, which then waited three minutes for a slot aMuTorrent was holding itself, gave up, and returned nothing. This ran every six hours by default, and produced the `Timed out waiting for the aMule search lock` messages (#89).
- **The same search was run over and over during a backlog.** When Sonarr, Radarr or Medusa asked for the same episode several times in a row, each request waited for the previous one to finish and then searched again from scratch, rather than using the answer that had just arrived. Five requests for one episode meant ten searches and around eleven minutes of aMule's time; now they share one search and all get the same results (#89).
- **Episodes numbered without padding were unreachable.** Some series are published as `1x5` rather than `1x05`, and aMuTorrent only asked for the padded form, so the first nine episodes of a season could not be found for those releases. Both forms are searched now (#91).
- **The search box could get stuck greyed out.** Opening the page while Sonarr or Radarr had a search running left the box disabled with nothing to re-enable it. It now follows the actual state.
- **Search results were kept in memory after they expired.** Cached results are cleared on a timer now, rather than only when the same search happened to be repeated.

### 🔧 Changed

- **A search from the web interface during an automatic Sonarr or Radarr run now waits its turn instead of being refused.** It used to fail immediately with "Another search is running". The search box also greys only for as long as a search actually holds aMule, rather than for the whole automatic run.

---

## [3.9.2] - Responsive Searches, Fewer Shared Folder Rescans

### 🐛 Fixed

- **A Sonarr or Radarr search froze everything else.** A search held the aMule connection for as long as it ran, up to two minutes, so downloads stopped updating, adds timed out and the interface looked stuck. Searches now let other work through while they wait: in testing, 244 unrelated requests completed during a 49 second search without any of them waiting more than 10ms. Two searches at once still take turns, since aMule can only run one ED2K search at a time (#88, #89).
- **Episode searches matched too loosely, and missed a naming style.** The fallback that searches for an episode number on its own could match almost anything when the show name was a single word, worst of all when that word is an everyday one, so it is now used only for titles of two words or more. The padded `01x05` form is also searched, alongside the `S01E05` and `1x05` forms already covered (#91).
- **Deleting a finished download did not always report what happened.** The Sonarr and Radarr delete route said "Successfully deleted" whether or not aMule accepted it, and said nothing at all about a file that had already been moved away during import. Both are now reported accurately, and a file that was moved away still gets its entry cleared from aMule's shared list (#81).

### 🔧 Changed

- **aMuTorrent no longer asks aMule to rescan its shared folders when aMule is already watching them.** aMule watches its own shared directories and notices changes by itself, so the rescans aMuTorrent triggered after every delete, after every move and every few hours were repeating work it had already done, and on a large collection each one is slow. aMuTorrent now checks whether that watcher is switched on and stays out of the way when it is. If you have turned it off, or you are on an older aMule without it, nothing changes. **Rescan now** and the Shared view's refresh button always run, whatever the setting.

---

## [3.9.1] - Lidarr Support, Deletion Fix

### ✨ Added

- **Lidarr support.** aMuTorrent now advertises music categories and accepts Lidarr's searches, so it can be added as an indexer exactly like you would for Sonarr or Radarr (#80). Note that ED2K searches cannot be filtered by file type yet, so results will include unrelated files and a mix of tracks, albums and archives.

### 🐛 Fixed

- **Sonarr and Radarr could not delete finished downloads.** aMuTorrent tried to delete the containing folder instead of the file, so the file stayed on disk, aMule kept sharing it, and the download stuck in the queue - while aMuTorrent reported success. Deleting from aMuTorrent's own interface was unaffected, and nothing was ever at risk of being deleted by mistake (#81).

### 🔒 Security

- **Dependency updates clearing five advisories.** One would let anyone able to reach aMuTorrent exhaust its memory and take it offline without logging in - worth updating if your instance is reachable from the internet.

---

## [3.9.0] - Shared Folders Without File Access, Better Search Results

### ✨ Added

- **Manage aMule's shared folders from aMuTorrent, with no shared volume.** The Shared Folders panel now talks to aMule directly instead of editing its files, so there is nothing to mount, no permissions to line up, and no matching user IDs between containers. Add a folder, tick **Subfolders** to share everything beneath it, and aMule handles the rest. Anything it refuses (a path that does not exist, or one it cannot read) is listed on its own, and the folders that were fine still get saved (#75).
- **Search results now show every name a file is shared under.** The same file is often shared under several names, and the one aMule shows is the most common rather than the most useful. A caret next to a result expands the alternatives, and the filter searches them too, so you can find a release by the name that actually describes it. Sonarr and Radarr are offered every name as well, so they can pick whichever their parser understands (#82).
- **Search results tell you what you already have.** Results the connected aMule already knows are badged **Downloaded**, **Queued** or **Cancelled**, so you are not re-adding something twice. This comes from aMule itself, so it stays right after a page reload and covers downloads added by Sonarr, Radarr or another user (#77).
- **Sonarr and Radarr searches now cover Kad as well as the ED2K servers.** Each search runs against both networks and merges the results, which in testing surfaced around 10% more files that the servers alone would have missed. Queries are also sent in a single request per network instead of several, so searches finish faster.
- **Telegram notifications can target a topic.** Groups with Topics enabled no longer get everything in General. There is a new optional **Topic ID** field next to the Chat ID; find the number at the end of the topic's URL in Telegram Web (#83).
- **Rescan shared files on demand.** A **Rescan now** button in the Shared Folders panel asks aMule to re-read its shared files immediately, rather than waiting for the periodic refresh. Previously this was only reachable if you had configured the old shared-folder file (#84).

### 🐛 Fixed

- **Deleting a category could rename or wipe out a different one, and could crash aMule.** aMule identifies categories by position, so removing one shifts the rest, and aMuTorrent was still using the old positions. Editing a category afterwards could land on its neighbour, and on some aMule versions could take the daemon down and undo the deletion on restart. Categories are now matched by name, so deleting one leaves the others alone (#85, #86).
- **Categories reappearing after you disabled the client they came from.** Categories imported from a download client stayed forever, even with that client turned off. aMuTorrent now remembers where each category came from and stops copying it around once every client that had it is disabled. Nothing is deleted, so re-enabling a client brings it back (#85).
- **A category whose folder aMule could not create was reported as failed.** It had actually been saved, only with a different folder. The distinction is now reported correctly, and the message says which folder aMule kept.

### 🗑️ Removed

- **The experimental `shareddir.dat` configuration**, replaced by the panel described above. The `AMULE_SHARED_DIR_DAT` setting, and the file mounts it needed, can be removed from your configuration. Editing that file never reliably worked: aMule keeps its shared-folder settings in more than one place and would undo the changes on its next reload (#75).

### ⚠️ Requirements

- Shared folder management needs a recent aMule. It is not in any aMule release yet, including 3.0.1, so updating to the newest release will not be enough on its own. It is expected in aMule **3.1.0**; until then you can build aMule from source, or use a development build such as `ngosang/amule:develop`. aMuTorrent says so plainly on cores that do not have it, and **Rescan now** still works on every version.

---

## [3.8.8] - LazyLibrarian Compat, qBittorrent 2.11.2 API, Torznab Query Hardening

### ✨ Added

- **LazyLibrarian → aMuTorrent → aMule support.** Multipart `POST /api/v2/torrents/add` handling (LazyLibrarian sends the dummy-file variant even for magnet URLs), new `GET /api/v2/torrents/properties` and `GET /api/v2/torrents/files` endpoints for LazyLibrarian's post-add verification and post-download file discovery, and `invalidateBatchCache()` on successful add so the next `torrents/info` poll sees fresh data (Sonarr/Radarr get the same small QoL win). `savepath` sent alongside `urls` is mapped to a matching aMule category by path when no category/label is set, with explicit warnings when the path doesn't match anything (#71, contributed by @Mika3578).
- **qBittorrent WebAPI ≥2.11.2 route aliases.** `POST /torrents/stop` and `POST /torrents/start` alias `pauseTorrent` / `resumeTorrent` respectively — real qBit renamed those in 2.11.2, and clients like Medusa key off the advertised `webapiVersion` (`2.11.4`) and call the new names. New `POST /torrents/setCategory` handler; returns 409 `text/plain "Category does not exist"` when the requested name isn't in the compat categories cache, matching qBit exactly so clients trigger the `createCategory` + retry handshake (#74).

### 🐛 Fixed

- **rTorrent 0.16.18 stuck showing "Firewalled" regardless of actual state.** rTorrent 0.16.18 deprecated `network.port_open`; our multicall was still calling it and falling into the `false` branch. That command was never a real firewall check anyway — it was a config toggle. Replaced with `network.listen.port > 0` (rTorrent is actually bound and listening), forward-compatible with 0.16.18 and backward-compatible with older builds.
- **`size` / `downloaded` / `completed` shipped as JSON strings, crashing Medusa** (`unsupported operand type(s) for /: 'str' and 'str'`). Real qBit returns numbers; Sonarr/Radarr's .NET deserializer coerces silently, but strict consumers (Python, typed Go/Rust) don't. Root cause: `_mapUnifiedItemToDownload` was needlessly `String()`-casting numeric fields on the way in, and the converter passed them through verbatim. Fixed at both layers: source (drop the casts) and output boundary (`Number()`-coerce every numeric field before returning). Covers `size`, `total_size`, `amount_left`, `downloaded`, `completed`, `downloaded_session`, `uploaded`, `uploaded_session`, `dlspeed`, `upspeed`, `ratio` (#72).
- **Torznab returned 0 items for long `q` values** (Medusa passes series name + full episode title as free-text). aMule's `SearchList.cpp:104` rejects a parsed expression when boolean operators exceed 10; the grammar inserts an implicit AND per adjacent-word pair, so 12+ words trips "Search expression is too complex". Long queries are now capped at 11 words (10 for tvsearch, reserving 1 for the appended format token), with a warn-level log so users can correlate. tvsearch also emits an absolute-style variant (`Show 05`) alongside the existing `1x05` / `S01E05` — catches ED2K releases named "Show 01 - Title" (common French / documentary / anime naming). If all season/episode variants collectively return 0, falls back to a single retry with the bare (capped) series name (#73).

### ♻️ Improved

- **qBittorrent-compat polish.** `_findTorrentInfoByHash` enriches only the matched candidate instead of every one (O(N) → O(1) enrich calls per lookup); negative-result cache (5s TTL, cleared on successful add) so bogus-hash polls don't refetch aMule on every request; 404 responses on `properties` / `files` now `text/plain` matching qBit; `npm test` script portable across all shells (`test/**/*.test.js` glob replaced with `test/` directory recursion).

---

## [3.8.7] - Setup Wizard Field Parity

### 🐛 Fixed

- **Setup wizard was missing the "Category Sync" and "Notifications" toggles** on every client-instance section, so users configuring aMuTorrent for the first time couldn't opt out of either behavior during the initial installation flow — they had to complete setup and then edit each instance individually to change the defaults. Backend behavior was unaffected (missing fields default to `true`, meaning sync + notifications on), so this was purely a first-run UX gap, not a functional break. Root cause: the wizard's per-client sections used their own hand-coded field blocks instead of consuming the same `CLIENT_FIELDS` schema the "edit instance" modal uses, so any new field added to the modal quietly missed the wizard. See the "Improved" entry below for the structural fix (#68).

### ♻️ Improved

- **Single source of truth for client-instance fields.** Extracted the per-client-type field schema (`CLIENT_FIELDS`, `TYPE_LABELS`, `DAEMON_LABELS`, the `F.*` factories, `TYPE_DEFAULTS`) and the field renderer into a new shared module `static/components/settings/clientFields.js`. Both `ClientInstanceModal` (edit an existing instance) and `SetupWizardView` (initial installation flow) now consume the same `<ClientFieldsRenderer>` component. Adding a field to the schema surfaces in both surfaces automatically — no more "we shipped a toggle in the modal but forgot to wire it in the wizard" bugs like the one that hit us with #68. Adapter layer is deliberately thin: each surface passes its own `onFieldChange(field, value)` wrapper and `isFieldFromEnv(field) => bool` accessor, letting the wizard and modal keep their native state models (wizard's flat client-prefixed `fromEnv` map, modal's per-instance `_fromEnv` object). Net −464 lines across both consumers; bundle 729 KB → 721 KB from string + JSX dedupe.

---

## [3.8.6] - Per-Instance Category & Notification Toggles + KAD Firewall Accuracy

### ✨ Added

- **Per-instance "Category Sync" toggle** on every client-instance modal (default ON). Turn it off on any instance to isolate it from the central category registry — the instance won't publish its local categories out, won't accept categories pushed in, and manually-created categories from the aMuTorrent UI won't be pushed to it either. Motivation: users running mixed aMule + BitTorrent setups reported that BitTorrent categories like "Film" / "FreeLeech" were being pushed to aMule, creating stray directories on paths that don't match aMule's local layout and cluttering `amule.conf`. Existing configs stay synced without migration (missing field defaults to true). Internally split into `categorySyncIn` / `categorySyncOut` with the UI unified today, so a future advanced-config UI can override per direction without any data migration (#62).
- **Per-instance "Notifications" toggle** on every client-instance modal (default ON). Silence Apprise notifications sourced from a single client — both download-lifecycle events (`downloadAdded`, `downloadFinished`) and health alerts (`clientAvailable` / `clientUnavailable`) — without touching global notification settings. Event script execution (post-import moves, file cleanup, etc.) stays independent because scripts are automation, not messaging (#67).
- **Status footer tooltip now shows ED2K TCP and KAD UDP listen ports** for aMule. Cached from `getConnectionPreferences()` on connect, surfaced in the single-instance footer and per-instance multi-line summaries. Contributed by @paulo-roger (#56).
- **KAD tooltip: per-port TCP/UDP firewall status breakdown** — when the headline shows "Firewalled," the tooltip now spells out which side (UDP `<port>`, TCP `<port>`) is firewalled versus OK, so users can see exactly what needs work (#57).

### 🐛 Fixed

- **aMule footer shows "Firewalled" when aMule's own GUI shows "Firewall: OK"** for the same node (#57). Root cause: we only checked `EC_TAG_STATS_KAD_FIREWALLED_UDP`, while aMule's Kad panel uses `Kademlia::CKademlia::IsFirewalled()` — the TCP-side check. A node can be UDP-firewalled with TCP fine (or vice versa) depending on how the NAT/router handles each protocol. TCP status is exposed via EC, packed as bit `0x08` of the `EC_TAG_CONNSTATE` value bitfield, per aMule's `ECSpecialCoreTags.cpp`. `getNetworkStatus()` now reads both, and the headline uses the combined "either firewalled → Firewalled" semantic (more conservative than aMule's GUI which only checks TCP — matches user expectation that "Firewalled" means "Kad isn't fully functional"). Per-port breakdown lives in the tooltip.
- **Footer KAD tooltip collapsed UDP and TCP status onto one line.** The tooltip's inner container has `whiteSpace: 'normal'` (so the background pill wraps cleanly), which collapses `\n` in plain-string content to a single space. The two port statuses ended up rendered as `UDP 4672: OK TCP 4662: Firewalled` on one line instead of stacked. `buildKadTooltip` now emits one `<div>` per port wrapped in `space-y-1`, matching how the multi-instance kadTooltip already builds its per-instance rows.
- **Latent toggle-default bug in `ClientInstanceModal`.** The toggle binding was `formState[field] || false`, which silently forced any `toggle` field with `defaultValue: true` to OFF when the field was absent from a legacy saved config — meaning users editing an existing instance would see the new `categorySync` / `notifications` toggles rendered as OFF even though the backend was treating them as ON. Now uses `?? defaultValue ?? false`, so absence gets the declared default and the UI matches backend behavior.

### ♻️ Improved

- **`ClientInstanceModal` field-def dedupe.** Extracted the repeated per-client field definitions (host, port, password, useSsl, reverse-proxy path, categorySync, notifications) into a small factory block. Descriptions interpolate `TYPE_LABELS` (short-form, "qBittorrent") or `DAEMON_LABELS` (long-form, "qBittorrent WebUI"). Fields whose call site would need three or more property overrides (aMule's password, rTorrent's mode + socketPath + XML-RPC path + basic-auth username/password, qBittorrent's admin-default username, Transmission's RPC path + generic username) stay inlined with a comment explaining why — cleaner than growing factory options. Adding a 6th client type (slskd, eMuleBB, etc.) is now mostly picking factories rather than copy-pasting field defs. Bundle shrunk by ~3 KB (string dedupe).

---

## [3.8.5] - Deluge Statistics & Sonarr/Radarr Auth Compatibility

### ✨ Added

- **Bearer API key auth on the qBittorrent-compat API** — Sonarr's recent (May 2026) qBittorrent download client added an "API Key" mode that sends `Authorization: Bearer <apiKey>` on every request and skips the cookie login round-trip entirely. The protected `/api/v2/*` middleware now accepts this header alongside the existing modes, looking up the key via the user's personal API key. Admin role required. See INTEGRATIONS.md for the per-mode setup table (#52).
- **Session cookie support on `/api/v2/auth/login`** — successful login now issues `Set-Cookie: SID=<token>; HttpOnly; Path=/api/v2; SameSite=Lax` with a 1h sliding-window TTL. This makes Sonarr's *classic* username/password mode actually work when authentication is enabled (previously broken — see Fixed). qBit-native browser clients also work against the compat layer now. Logout invalidates the session server-side and clears the cookie.

### 🐛 Fixed

- **Deluge statistics zeroed out by every Deluge restart.** Deluge exposes `total_upload` / `total_download` via `core.get_session_status`, which are libtorrent *session* counters that reset to 0 on every Deluge restart. We were writing the raw value straight into `instance_metrics.total_uploaded`, so each restart became a 0-row and the bucket aggregation's `MIN(total_uploaded) = 0 → 0` guard wiped the entire containing bucket — 1h on the 24h chart (mostly unaffected), 1d on the 7d/30d charts (one restart killed an entire day). Reporter saw `7d total < 24h total`. Deluge's WebUI JSON-RPC doesn't expose a stable PID we could key off (the way we do for rTorrent), so the new path detects restarts via value-decrease — session counters are monotonic during a single run by definition, so `current < previous` is itself a reliable signal. New `tracksCounterReset` capability gates a parallel branch in `_writeInstanceMetrics` that mirrors the rTorrent carryforward, just with a different trigger. **Forward-looking**: existing zero-rows in `metrics.db` stay zero (we can't reconstruct what the counter would have been); the 7d/30d charts fill back in correctly over the following 30 days as post-fix samples accumulate (#47).
- **Sonarr/Radarr's classic username/password mode was silently broken with server-side auth enabled.** Login returned `"Ok."` but never set a Set-Cookie, so every subsequent request hit our Basic-Auth-only middleware demanding credentials Sonarr never sends (it expects the session cookie it just got). The only way *arr integrations worked previously was with `auth.enabled = false`. Fixed in the same pass as the Bearer support — the middleware now accepts the SID cookie issued by login, returns 403 (not 401) on invalid/expired sessions so Sonarr's `QBittorrentProxyV2.cs` re-auth path fires correctly (#52).

---

## [3.8.4] - aMule Completion via Gap Status

### 🐛 Fixed

- **False-positive aMule "Download Complete" notifications when corrupted pieces transiently lifted byte counters past file size.** The v3.8.2 `isComplete` flag for aMule downloads used bytes-equality on `fileSizeDownloaded` (= `EC_TAG_PARTFILE_SIZE_DONE`), which counts every byte received from peers including pieces that subsequently failed hash check before being discarded — so the counter could briefly meet or exceed `fileSize` while real file content was still missing, firing a `downloadFinished` event before the file was actually on disk. The check now derives completion from the lib's decoded gap status: an empty range list means every byte is hashed and written (the same computation aMule shows as "Verified & Written" in its UI). Read on the raw lib field before `flattenRangePairs()`, since that helper collapses both the empty and undefined cases to `null`.

---

## [3.8.3] - aMule Desync Loop & Repeat Completion Notifications

### 🐛 Fixed

- **aMule reconnect loop after deleting the last shared file.** The 1→0 shared-list desync heuristic couldn't tell a legitimate "deleted my only file" transition from a phantom drop, and the throw at the desync site short-circuited the snapshot update two lines below — so the previous-frame count stayed stuck and every successful reconnect re-fired the same desync, looping indefinitely. Detection now matches against hashes we deleted ourselves (recorded by `deleteItem`'s shared branch) and only fires when there's an unexplained disappearance, with the snapshot update always running so worst case is one reconnect (#49).
- **Repeated `downloadFinished` notifications for a single aMule download.** The history-update path was still keyed off the toFixed-rounded display progress, which flips at 99.995% bytes. Combined with the activeKeys SQL resetting `completed → downloading`, lib-reported progress oscillating around "100.00"/"99.99" re-fired the notification on every flip. Now uses the same per-client `isComplete` flag the rest of the system unified on in v3.8.2.

---

## [3.8.2] - *arr Cleanup End-to-End & Completion-Flag Accuracy

### 🐛 Fixed

- **Downloads marked complete at 99.995%** of bytes received. Every normalizer was running progress through `parseFloat((x).toFixed(2))` for display, and the unified item builder then used that rounded value (`progress >= 100`) as the completion oracle. JavaScript's `.toFixed(2)` rounds half-away-from-zero, so e.g. a 100GB aMule file with 5MB still missing (99.9952%) got flipped to `complete=true` — premature `pausedUP` state in the qBit-compat layer, premature shared-vs-active routing in delete/pause handlers. Completion is now sourced per-client from authoritative signals: aMule from bytes-equality on `EC_TAG_PARTFILE_SIZE_DONE` (verified parts only), rTorrent from `d.complete=`, qBittorrent from raw `progress >= 1.0`, Deluge from raw `progress >= 100`, Transmission from `percentDone >= 1.0`. Display `progress` stays at 2-decimal precision; only the completion flag changed.
- **Transmission `downloaded` counter could exceed total size on poisoned torrents** — the field was being shipped from `downloadedEver`, which Transmission's docs explicitly warn "can grow very large" since it includes redundant re-fetches of corrupt data. Now `haveValid + haveUnchecked` (bytes actually on disk).
- **Sonarr/Radarr never called `torrents/delete` after import** even after the v3.8.1 `pausedUP` state fix. Tracing Radarr's `QBittorrent.cs:240`: `CanBeRemoved` requires *three* conjuncts — `RemoveCompletedDownloads`, `state ∈ {pausedUP, stoppedUP}`, AND `HasReachedSeedLimit`. We were emitting `ratio_limit: -2` (= "use global config"), which only resolves to true if the user has `MaxRatioEnabled` in qBit's preferences. The compat layer now emits `ratio_limit: 0`, real `ratio` / `uploaded` / `upspeed` values from `EC_TAG_KNOWNFILE_XFERRED_ALL`, so all three conjuncts are satisfied at completion and `*arr` cleanup fires (#42).
- **`/api/v2/torrents/info` returned `[]` intermittently when no WebSocket clients were connected** — `autoRefreshManager` skips `getBatchData()` entirely when no WS clients are connected (the WS-or-history-due gate), so the cache aged out past the qBit-compat handler's 10s freshness window and the handler shipped empty arrays. The handler now uses a new `DataFetchService.getOrFetchBatchData()` that fetches on cache miss; `getBatchData()` itself is coalesced — concurrent callers (autoRefresh loop + Sonarr/Radarr/Prowlarr polls) share one in-flight fetch instead of triggering parallel client queries (#42).

---

## [3.8.1] - Logger Hardening, qBittorrent 5.2 Compat & *arr Compat Fixes

### ♻️ Improved

- **Dedicated WARN/ERROR ring buffer** — the main 2000-record log ring is FIFO across all levels, so a chatty DEBUG source could scroll warnings out of the LogsView within minutes. A secondary 500-record ring now keeps WARN/ERROR records exclusively, queried when LogsView's level filter is set to "Warnings & errors" or "Errors only". The main ring still serves info/debug as before; the source filter dropdown unions sources from both rings so older warnings stay discoverable.
- **LogsView level filter routes through the dedicated ring server-side** — passing `minLevel` to `getAppLog` lets the server walk the dedicated ERROR/WARN ring when warn/error is selected, surfacing entries far older than the 2000-record main window. Replaces the previous client-side post-filter which depended on whatever happened to be in the main ring at fetch time.
- **Backward-walking log seed on startup** — instead of replaying the last 2000 file lines (which would evict every WARN/ERROR if those were rare in the tail), the seeder now walks the file backwards filling two buckets independently: up to 2000 records for the main ring, up to 500 ERROR/WARN records for the important ring. Stops as soon as both fill, so scan cost stays bounded even on huge logs.
- **LogsView timestamp format** — drops millisecond precision from the visible row (kept in hover tooltip) and prepends a date when the record isn't from today: `HH:MM:SS` for today, `MM-DD HH:MM:SS` for older same-year history, `YYYY-MM-DD HH:MM:SS` across year boundaries.

### 🐛 Fixed

- **qBittorrent 5.2.0 connection failure** ("Login failed: Invalid credentials"). qBittorrent 5.2 renamed the session cookie from `SID` to `QBT_SID_<webUIPort>` and dropped the `Ok.` body in favor of `HTTP 204` with empty content. The HTTP client now stores whatever cookie name the server returns (also handles 5.1.x's user-configurable `WebAPISessionCookieName` preference) and treats any 2xx response as success. Backward compatible with qBittorrent 5.1.4 and earlier (#48).
- **qBittorrent compat layer (Sonarr/Radarr/Prowlarr)** — `pauseTorrent` now actually pauses the matching aMule download (was a no-op before), `deleteTorrent` honors the `deleteFiles` flag, and completed downloads now report `pausedUP` state so *arr cleanup correctly identifies them as ready for import (#42).

---

## [3.8.0] - Structured Logging, aMule Desync Detection & Modal Overflow Fix

### ✨ Added

- **Structured logging across the server** — every log call now produces a record with a level (`error` / `warn` / `info` / `debug`), a source tag (instance ID, module name, or `<ip>(user, nick)` for WS sessions), and an ISO timestamp. The file format is `[ts] [LEVEL] [source] message`; an in-memory ring buffer keeps the last 2000 records, seeded from the file tail at startup so the LogsView keeps history across restarts.
- **Filterable LogsView** with three controls: minimum-level (`Errors only` / `Warnings & errors` / `Info & above` / `All (debug)`), multi-select source filter (OR semantics, sources grouped semantically as `(server)` → instances → user sessions → modules), and free-text search. Records render with per-level row coloring (red / amber / default / muted), absolute-positioned local-timezone timestamp, and a truncated source chip.
- **Mobile LogsView UX** — `ExpandableSearch` + `MobileFilterButton` in the header (active-filter count badge), filters housed in a `MobileFilterSheet` (level radio + source checkboxes), and reflowed row layout that doesn't push content off-screen on narrow viewports.
- **`MultiSelectPopover` (shared)** — generic checkbox-list popover extracted from `TrackerMultiSelect`. Same OR-semantics multi-select UX is now reused by the LogsView source filter; `TrackerMultiSelect` is a thin wrapper that injects favicon decorations.

### ♻️ Improved

- **aMule state desync detection** — when `getUpdate()` returns successfully but `_updateState` collapses (sharedFiles count drops from non-zero to zero), the manager now treats it the same as a thrown failure: closes the stale socket so aMule's `CValueMap` resets, schedules a 1 s reconnect, and lets the next full-state fetch resync both sides. Previously this case was silently accepted and the UI kept showing a stale "no items" frame indefinitely.
- **Log levels properly tuned across the codebase** — every `this.log('❌ …')` is now `this.error(…)`, every `this.log('⚠️ …')` is `this.warn(…)`, and unprefixed catch-block logs (Error / Failed / Cannot / Unable patterns) were upgraded too. High-cadence trace lines (HTTP request middleware, WS message receipts, routine fetch-success traces) demoted to `debug` so the `info` stream is meaningful by default. Auth/SSO events at correct severity throughout.

### 🐛 Fixed

- **Add Download modal grew beyond the viewport** when many `.torrent` files were selected, hiding the download path field and action buttons (#40). The modal box now caps at `85vh` (mobile-`md`) / `90vh` (desktop), letting the body scroll while the header and footer stay visible.

---

## [3.7.1] - Shared Files Auto-Reload & aMule State Resync Fixes

### 🐛 Fixed

- **Doubled `refreshSharedFiles()` every auto-reload cycle** — the v3.7.0 fix that made `rescanAndWrite()` reload aMule on connect also unintentionally caused the hourly auto-reload scheduler to call `refreshSharedFiles()` twice per cycle (once inside `rescanAndWrite()`, once standalone right after). Over many hours with large shared libraries this could wedge aMule's EC handler. The scheduler now delegates the reload to `rescanAndWrite()` when shared-dir roots are configured, or does a standalone refresh when not — never both.
- **Silent `getUpdate()` failure masking state drift** — the aMule fetch loop was swallowing `getUpdate()` errors and returning empty arrays, making the UI show "no items" while on-demand calls (search, logs, categories) still worked. Worse, aMule's server-side `CValueMap` flips to "delivered" even when our request times out, permanently desyncing the incremental diff state for any fields that changed in that cycle. Now: a failed `getUpdate()` explicitly closes the stale socket (resetting aMule's valuemap), clears the client, and schedules a 1 s reconnect — so the next full-state fetch resynchronizes both sides cleanly.
- **Transient fetch failures no longer flash the UI to empty** — `DataFetchService` now caches the last successful frame per client manager and reuses it for one cycle on a transient fetch exception (aMule reconnecting, a BitTorrent client's HTTP timeout, etc.). The next cycle reflects whatever real state then returns. Applies to all managers, not just aMule.

---

## [3.7.0] - Tracker Favicons, Multi-Select Filter, Ratings & Download Path Column

### ✨ Added

- **Set Rating & Comment on shared files (aMule)** — new action in the Shared files context menu opens a star-picker + textarea modal. Exposed via WebSocket (`setFileRatingComment`) and HTTP (`POST /api/v1/downloads/rating-comment`). Guarded by a new `set_comment` capability
- **`set_comment` capability** — new sibling to `rename_files`, added to `ALL_CAPABILITIES`, `SSO_DEFAULT_CAPABILITIES`, the "Full" preset, CAPABILITY_GROUPS (Downloads), and the history-import migration defaults. Shown in the User Management UI
- **Star rating column on aMule search results** (desktop, sortable) — rendered when aMule emits a rating (requires aMule PR #452). Mobile cards show the rating in the detail row alongside size and sources
- **Canonical `comment` / `rating` fields** on unified shared items replace the raw `EC_TAG_KNOWNFILE_*` plumbing in the File Info modal. Rating + Comment rows are always shown under "File Identification" with "Not rated" / "No comment" placeholders when unset
- **Peer completion percentage for aMule** in the File Info modal — the "Done" column now renders for aMule peers too, matching the native aMule GUI's segment-bar semantics. Download sources use `EC_TAG_CLIENT_AVAILABLE_PARTS` directly; upload peers use the peer-reported `EC_TAG_CLIENT_UPLOAD_PART_STATUS` bitmap (bits counted on our side) because aMule's `availableParts` reads the download-side bitmap and is always 0 for pure uploaders.
- **Download Path column** in Downloads and Shared Files views (desktop, hidden by default, togglable via "Configure columns"). For aMule partfiles without a filesystem path, falls back to the category's configured path or the client's default download directory
- **Tracker favicons** across the app — fetched on first use, cached to disk under `data/favicons/` with a 24h TTL and stale-on-failure fallback, served via `GET /api/favicon/tracker/:host`. Rendered in tracker labels, desktop filter trigger/dropdown, mobile filter sheet, and mobile filter pills; falls back to a `server` icon when a favicon isn't reachable. 1MB per-blob cap, single-flight per host to dedupe concurrent fetches
- **Multi-select tracker filter (desktop)** — custom popover dropdown with per-row favicons, summary count in the trigger, click-outside/Escape dismissal, and "Clear" action. Multiple trackers use OR logic; selections reflect into the mobile pills/sheet

### ♻️ Improved

- **`shareddir.dat` reload fires on connect** — `rescanAndWrite()` now threads the manager into `expandAndWrite()`, so aMule re-reads the refreshed file after the server-side sync on connect (previously wrote the file but never triggered the reload)
- **Segments bar renders for aMule files with 0 sources** — both in the File Info modal and on the Downloads-view progress bar hover. aMule skips emitting `EC_TAG_PARTFILE_PART_STATUS` when no sources are contributing part-frequency data, but still emits `EC_TAG_PARTFILE_GAP_STATUS`. We now fall back to gap-only rendering: completed regions stay green, missing regions show solid red (the "missing, no sources" color in aMule's own palette)
- **File Info modal is wider on desktop** — bumped from `max-w-4xl` to `max-w-5xl` so long tracker URLs, paths, and peer comment lists breathe a bit more. Mobile is unchanged (still `w-full`)
- **Multiple peer ratings now rendered** in the Download Info modal — aMule emits `EC_TAG_PARTFILE_COMMENTS` as a flat sequence of 4 child tags per peer (username, filename, rating, comment), all under the same tag ID. The formatter now chunks the array back into tuples and renders one card per peer (previously silently truncated to the first peer only)
- **Column config respects `defaultHidden` for newly-added columns** — previously, once a user saved a column configuration, any column added in a later release was forced visible. Now columns declared hidden-by-default stay hidden for existing users too
- **SSO / history-import capability defaults unified** — `userManager.js` is the single source of truth for `SSO_DEFAULT_CAPABILITIES`; `trustedProxy.js` and the legacy history-user import both consume the same list, so adding a default-on capability only requires one edit
- **Dockerfile copies `server/package-lock.json` and uses `npm ci`** — ensures deterministic installs and that lockfile bumps (e.g. git-dep SHA updates) actually invalidate the Docker layer instead of serving cached `node_modules`

### 📦 Dependencies

- **amule-ec-node** — four updates since 3.6.1:
  - **Mojibake filename correction** — non-ASCII filenames (CJK, accented European, etc.) that aMule reports in the wrong encoding are now decoded correctly. The raw value is preserved as `rawFileName` so move/category commands still address the file by the name aMule expects
  - **Canonical `comment` / `rating` parsing plus a new `setFileRatingComment` method** for shared files (8da8eaa)
  - **Aggregated user rating on search results** (95879bb, requires aMule PR #452 to be merged upstream or applied to your aMule build for the tag to actually be emitted)
  - **`EC_TAG_CLIENT_UPLOAD_PART_STATUS` parsing** (df97f5e) — exposes the peer-reported part bitmap for upload peers so we can compute their real completion %, matching what aMule's native GUI shows

---

## [3.6.1] - Upload Peers, Chart Improvements & Fixes

### ✨ Added

- **Queued uploads in Uploads view** — shows queued, connecting, and pending aMule upload peers (not just active uploaders). Upload state labels (e.g. "Queued", "Connecting") shown with clock icon when peer has no active transfer
- **Shared Dirs button in Settings** — aMule client cards show a "Shared Dirs" button when connected, opening the Shared Dirs modal pre-selected to that instance
- **Chart crosshair interaction (mobile)** — home speed widget replaces the obstructive tooltip with a vertical crosshair line; hovering/touching shows historical speed + timestamp in the status bar, reverting to live speeds on release
- **Chart tooltip timestamps (Statistics)** — 7-day and 30-day chart tooltips now show `DD/MM HH:MM` instead of just `DD/MM`

### 🐛 Fixed

- **eMule client software labels** — `CLIENT_SOFTWARE_LABELS` mapping corrected to match aMule source `EClientSoftware` enum (18 client types); SO_EMULE=0 was incorrectly mapped to "aMule" instead of "eMule"

### 📦 Dependencies

- **amule-ec-node** — updated with authentication salt fix (leading zeros)

---

## [3.6.0] - Custom Save Path, aMule Shared Directory Management & Improvements

### ✨ Added

- **Custom save path for downloads** — "Edit Save Path" button in the Add Download modal lets you override the category's default download directory. Available for all BitTorrent clients (rTorrent, qBittorrent, Deluge, Transmission). Quick destination buttons reuse category paths, or enter a custom path manually. Summary line shows the effective path in bold
- **aMule shared directory management (experimental)** — manage aMule's `shareddir.dat` from the Shared Files view via "Manage Shared Dirs". Add/remove root directories with automatic subdirectory expansion. Roots are persisted to config and survive aMule reboots — auto-synced on connect and periodic reload. Includes directory browser, instance selector for multi-aMule setups, and Docker-aware info box

### ♻️ Improved

- **rTorrent magnet handling** — properties (label, directory, priority) now passed as inline load commands instead of post-load RPC calls, fixing metadata resolution resetting properties
- **rTorrent torrent file handling** — also uses inline load commands, removing the paused-load workaround
- **Docker host detection for default hostname** — wizard and settings default client host to `host.docker.internal` when running in Docker
- **Client connection defaults centralized** in `clientMeta.js` (`connectionDefaults`) — single source of truth for default ports, paths, and usernames. `config.js` and `ClientInstanceModal` both derive from it
- **Move to... modal** — filename now uses `break-all` for long names

### 🐛 Fixed

- **Setup wizard test button stuck disabled** — Deluge/Transmission fields had no default port values in the API defaults response, causing the "Test BitTorrent Connections" button to stay disabled. Fixed by populating `connectionDefaults` for all client types

---

## [3.5.1] - IPv6 Fallback & Setup Wizard Auth Fix

### 🐛 Fixed

- **IPv6 fallback for server listen** — server now tries `::` (dual-stack) first and automatically falls back to `0.0.0.0` if IPv6 is not available (`EAFNOSUPPORT` / `EADDRNOTAVAIL`), fixing startup failures on IPv4-only hosts (#38)
- **Setup wizard blocked by auth on first run** — when `WEB_AUTH_ENABLED=true` was set without a `WEB_AUTH_PASSWORD` (the default in the Unraid template), the login page blocked access to the setup wizard. Auth is now automatically disabled for the setup wizard when no password is configured, and re-enabled once the user sets one during setup (#39)
- **Config status endpoint auth** — `/api/config/status` (returns only `firstRun` and `isDocker`) no longer requires admin authentication, allowing the frontend to detect first-run state before login

---

## [3.5.0] - REST API v1, Reverse Proxy Support & Connection Improvements

### ✨ Added

- **REST API v1** — full HTTP REST API at `/api/v1/` exposing all download management features: add/pause/resume/stop/delete downloads, categories CRUD, ED2K search (blocking and non-blocking), move files, permission checks, logs, and data snapshots. Zero code duplication — bridges directly to existing WebSocket handlers
- **API key authentication for REST API** — `X-API-Key` header support in the auth middleware, allowing stateless REST API access without session cookies. Populates session from the user's API key for seamless capability/ownership checks
- **API keys for all users** — API keys are now generated for all users (not just admins), enabling scoped REST API access with limited capabilities (e.g., a user with only `add_downloads` permission). Torznab and qBittorrent-compatible APIs remain admin-only
- **Reverse proxy URL path for qBittorrent and Deluge** — optional URL path field (e.g., `/qbittorrent`) for clients behind a reverse proxy. Available in Settings UI, Setup Wizard, and via `QBITTORRENT_PATH` / `DELUGE_PATH` environment variables

### ♻️ Improved

- **getStats disconnect detection** — all client managers (rTorrent, qBittorrent, Deluge, Transmission) now trigger reconnect on stats fetch failure, not just data fetch failure. Fixes cases where client goes offline but health events don't fire
- **API documentation** — comprehensive docs for all REST API v1 endpoints with request/response examples, capability requirements, and authentication methods

### 🐛 Fixed

- **aMule category creation** — aMule EC protocol returns no category ID on creation (`EC_OP_NOOP`); now re-fetches category list after successful creation to discover the new ID by name
- **Batch delete event clientType resolution** — delete event emission now uses the manager's `clientType` (always reliable) instead of relying on request body or cache lookup, fixing "Unknown client type: undefined" errors
- **aMule segment bar corruption** — direct EC calls from qBittorrent-compatible API were interfering with aMule's server-side incremental diff state for `getUpdate()`, causing XOR buffer corruption in segment visualization data. `getTorrentsInfo` now reads from cached DataFetchService data instead of calling `getDownloadQueue()`/`getSharedFiles()` directly on the EC connection, preventing aMule incremental diff state corruption
- **Metrics recording** — skips recording when `getStats()` returns empty data (client unresponsive), preventing zero-value rows that drag down chart averages
- **SCGI socket config validation** — config validation correctly requires `socketPath` instead of `host`/`port` for SCGI socket mode. Fixes "host is required" error blocking config saves and version-seen tracking
- **Deluge and Transmission in wizard review step** — setup wizard now shows all 5 client configurations in the final review step

---

## [3.4.4] - Move to..., Search Re-download, Segments Fix & rTorrent Improvements

### ✨ Added

- **"Move to..." feature** — standalone file move action in context menus (Downloads & Shared views) with category quick links, manual path input, permission pre-check, and batch support. Works with all clients via `MoveOperationManager`
- **Per-instance download tracking** — search results track which client instances have each download, allowing re-download to different clients.
- **Magnet name resolution** — rTorrent magnet downloads show the real name from history DB instead of `HASH.meta`, with `(resolving)` indicator that clears automatically when metadata resolves
- **SCGI connection info** — Settings client cards show `SCGI TCP: host:port` or `SCGI Socket: /path` instead of "Not configured"

### ♻️ Improved

- **rTorrent post-load property setting** — label, directory, and priority are now set via separate `system.multicall` after `load.raw_start` instead of inline arguments, avoiding rTorrent's 4KB execute arg buffer overflow (`exec_file.cc buffer_size = 4096`)
- **Tooltip component** — Improved dark mode contrast with lighter background and border
- **aMule EC timeout** — increased from 30s to 60s for large shared file lists
- **Reconnection resilience** — requests are skipped during EC reconnection to prevent "Invalid request" spam on the aMule side

### 🐛 Fixed

- **aMule segment bar corruption** — qBittorrent compatibility API was calling `getDownloadQueue()` / `getSharedFiles()` directly on the EC connection, interfering with aMule's server-side incremental diff state for `getUpdate()`. Now reads from cached data instead
- **aMule EC XOR reconstruction** — fixed buffer resize logic to match aMule's `Realloc` + XOR algorithm. Clears client-side XOR state on reconnection to prevent stale diff corruption
- **rTorrent completed status** — stopped torrents at 100% now correctly show "Stopped" instead of "Seeding" in Shared Files view (`completed` status no longer mapped to `seeding`)
- **Client disconnect detection** — all client managers now trigger reconnect on any fetch error, not just specific error codes (fixes SCGI socket `ENOENT` not being detected)
- **Search result delete tracking** — deletion from one client only removes that instance from the per-instance download map, preserving other instances' status. Alias lookup handles Prowlarr GUID → real hash mapping

---

## [3.4.3] - Client Health Events, Notifications & Flood Prevention

### ✨ Added

- **Client health events** — new `clientUnavailable` and `clientAvailable` events fire on connection state transitions, with debouncing (3 consecutive failures before declaring offline, immediate recovery on first success)
- **Health notifications** — push notifications via Apprise when a client goes offline or comes back online, with configurable event toggles in the Notifications settings
- **Notification flood prevention** — per-client per-event-type rate limiter: after 3 notifications of the same type within 10 minutes, further notifications are suppressed for 1 hour. The last notification before suppression includes a warning. Online and offline notifications are tracked independently
- **Health event scripting** — new `EVENT_STATUS`, `EVENT_PREVIOUS_STATUS`, `EVENT_ERROR`, `EVENT_DOWNTIME_DURATION` environment variables for custom event scripts. Scripts receive all health events without flood suppression

### ♻️ Improved

- **aMule EC connection recovery** — consecutive request timeouts now trigger automatic socket destruction and reconnection, fixing stale connections that would hang indefinitely

### 🐛 Fixed

- **aMule null stats crash** — fixed `Cannot read properties of null (reading 'EC_TAG_STATS_UL_SPEED')` error during EC reconnection when `getStats()` returned null from the request queue

---

## [3.4.2] - Direct SCGI Connection for rTorrent & Diagnostic Logging

### ✨ Added

- **rTorrent SCGI connection modes** — connect directly to rTorrent via SCGI TCP or Unix socket, bypassing the need for an HTTP proxy (nginx/ruTorrent). Three modes available: HTTP (default, existing behavior), SCGI (direct TCP), and SCGI Socket (Unix domain socket)
- **Connection mode selector** — new dropdown in both Settings and Setup Wizard for rTorrent instances, with conditional field visibility based on the selected mode (host/port for TCP modes, socket path for Unix socket, XML-RPC path/auth/SSL for HTTP only)
- **SCGI environment variables** — `RTORRENT_MODE` and `RTORRENT_SOCKET_PATH` for Docker/env-based configuration
- **Data fetch diagnostics** — warnings logged when a connected client suddenly returns empty data, when an individual client fetch takes >10s, or when the full batch cycle exceeds 15s
- **aMule fetch diagnostics** — warning logged when `getUpdate()` returns no data, indicating potential connection issues
- **Config test error logging** — failed connection tests now log the error message (previously only showed pass/fail emoji)

---

## [3.4.1] - Global Drag-and-Drop, Loading States & Bug Fixes

### ✨ Added

- **Global .torrent drag-and-drop** — drop `.torrent` files anywhere in the app to open the Add Download modal with files pre-loaded, not just from the Downloads view. Visual overlay guides the drop
- **FileInfoModal loading spinner** — shows a spinner while fetching item detail data (raw fields, trackers) instead of blank sections
- **EmptyState loading spinner** — all table views (Downloads, Uploads, History, Shared) now show a spinner alongside loading messages instead of plain text

### 🐛 Fixed

- **Setup wizard auth blocking** — fixed a bug where enabling authentication during first-run setup would fail with "Cannot enable authentication without an admin account", because the admin-account guard ran before the admin user was created by the migration step

### ♻️ Improved

- **Move operation timeouts** — timeout now scales with file size (assumes ~25 MB/s for 5200 RPM HDD under concurrent I/O, with 50% margin + 30s overhead, rounded to 30s intervals) instead of a fixed 2-minute limit
- **Move operation logging** — deduplicated failure logs from 3 redundant messages down to 1 with full context (file name, error cause, timeout duration)
- **Unified native move naming** — renamed `executeQBittorrentNativeMove` to `executeNativeMove` and made all log messages use the actual client type (qBittorrent, Deluge, or Transmission) dynamically
- **Unified LoadingSpinner** — replaced all 17 instances of the CSS `.loader` class with the `LoadingSpinner` React component and removed the custom CSS rule/keyframes

---

## [3.4.0] - WebSocket Optimization, Username in Events & Notifications

### ✨ Added

- **WebSocket delta updates** — new DeltaEngine sends only changed fields per item instead of full snapshots, with seq-based synchronization and automatic snapshot recovery on gaps. Includes peer-level diffing (by peer ID, only changed fields transmitted — ~26KB → ~2KB per cycle) and flat array format for segment data (~56% smaller)
- **Subscription-based segment data** — `gapStatus`/`reqStatus` only sent to clients subscribed to the `segmentData` channel (DownloadsView, FileInfoModal), with reference-counted subscribe/unsubscribe and automatic re-subscribe on reconnect. Saves ~27KB per update for all other views
- **Username in notifications** — Apprise notifications now show the file owner and, when different, who triggered the action (e.g. `👤 john (by admin) · 🏷️ Linux`)
- **Username in event scripts** — new `EVENT_OWNER` and `EVENT_TRIGGERED_BY` environment variables and JSON fields for custom event scripts
- **EC_TAG_PARTFILE_SHARED support** — aMule downloads that are also being shared now appear in SharedView, matching BitTorrent behavior where all items have `shared = true`
- **FileInfoModal auto-refresh** — detail API call refreshes every 5 seconds while the modal is open

### 🐛 Fixed

- **SegmentsBar colors** — fixed gap/requested segment colors in the progress bar visualization
- **FileInfoModal tree auto-expand** — file tree nodes now auto-expand correctly on open
- **Category path mapping not shown in edit modal** — when only one instance of a client type is connected, stored instanceId-based path mappings were not loaded into the edit form (showed placeholder instead of actual path)

---

## [3.3.0] - Unified Peers, Incremental Updates, File Rename

### ✨ Added

- **aMule incremental updates** — new `getUpdate()` method in amule-ec-node uses `EC_OP_GET_UPDATE` with `EC_DETAIL_INC_UPDATE` for stateful incremental polling. Only changed fields are transferred after the initial full response, significantly reducing bandwidth and CPU usage for aMule connections. Replaces the previous full-queue polling approach (`getDownloadQueue` + `getSharedFiles` + `getClients`)
- **Download Sources table in FileInfoModal** — aMule download sources (peers we download from) now have a dedicated table section with columns for User, State, Source origin, Queue rank, Downloaded, and DL speed. Previously only upload peers were shown
- **aMule peer state labels** — download states (Downloading, On Queue, Connecting, etc.), upload states, and source origin labels (Server, Kad, Exchange, etc.) are displayed in human-readable form in the peers tables
- **File rename** — rename downloads and shared files from the context menu (aMule only). Gated by `renameFile` client capability and `rename_files` user permission. New `FileRenameModal` with smart filename selection (selects name without extension)
- **Rename files user capability** — new `rename_files` capability in the Downloads group, configurable per-user in the User Management UI. Included by default in Full preset and SSO auto-provisioned users

### ♻️ Refactored

- **Unified peers model** — replaced three separate peer arrays (`peersDetailed`, `activeUploads`, `downloadSources`) with a single `item.peers` array across all 5 client types. Each peer carries a `role` field: `'peer'` (BitTorrent), `'upload'` (aMule upload), `'download'` (aMule source). Eliminates ~200 lines of duplicated peer extraction/normalization code
- **Peers embedded in source objects** — managers now embed peers directly into download/shared file objects instead of returning separate arrays. Simplifies the data pipeline from 5 parameters to 3 in `assembleUnifiedItems()`
- **Removed source names caching from QueuedAmuleClient** — the `getDownloadQueueWithCache` wrapper and `mergeSourceNames` logic are replaced by amule-ec-node's native incremental update with deep merge, which handles the aMule EC protocol's ID-based source name diffing correctly
- **Removed dead `ipToString`** — IP decoding now lives solely in amule-ec-node (EC protocol-specific little-endian uint32 conversion). Removed unused function and imports from `networkUtils.js`, `downloadNormalizer.js`, `geoIPManager.js`, `hostnameResolver.js`

### 🐛 Fixed

- **Stale item removal** — aMule `getUpdate()` uses set-based reconciliation to remove disconnected peers, completed downloads, and unshared files from the incremental cache
- **Deep merge for incremental EC updates** — raw tag tree merging uses deep merge with ID-based array reconciliation, matching aMule GUI's `CPartFile_Encoder` behaviour. Fixes Source Reported Filenames disappearing after incremental updates replaced nested objects with partial data
- **Empty download source rows** — peers in "Connecting" state with no IP are now filtered out in `amuleManager.fetchData()`
- **UploadsView duplicate rows** — peer IDs generated from `address:port` and row keys include `parentHash` to prevent duplicates when the same peer appears across multiple torrents

---

## [3.2.3] - Unraid Template & Empty Env Var Fix

### ✨ Added

- **Unraid Community Applications template** — Docker template XML (`unraid/amutorrent.xml`) for one-click install from the Unraid CA store. Includes all client configurations, SSL toggles, screenshots, and Prowlarr integration

### 🐛 Fixed

- **Empty env vars treated as unset** — environment variables set to empty strings (e.g. `PASSWORD=''` from Unraid/Portainer templates) are now correctly ignored, allowing the setup wizard to collect values interactively instead of treating them as blank overrides

---

## [3.2.2] - Performance, Memory & Idle Optimization

### ⚡ Performance

- **Remove unused Deluge file tree fetch** — the bulk torrent refresh was requesting the full file list for every torrent every ~3 seconds, parsing tens of MB per cycle that was never used. This drastically reduces memory and CPU usage for large Deluge libraries (#29)
- **Cap tracker/peer refresh concurrency** — per-torrent tracker and peer requests are now batched (10 concurrent) instead of firing all at once. Applied to Deluge, qBittorrent, and Transmission to prevent request storms with large torrent counts (#29)
- **Skip data fetching when idle** — when no browser tabs are connected and download history updates aren't due, the app skips the expensive data fetch cycle entirely, reducing CPU and network usage to near zero in the background
- **Auto-disconnect WebSocket on hidden tabs** — when the browser tab is hidden (sleep, tab switch, minimize), the WebSocket disconnects cleanly and reconnects when the tab becomes visible again. Prevents stale connection buildup and Chrome renderer hangs after sleep/wake

### ✨ Added

- **Debug API for memory diagnostics** — opt-in endpoints (`/api/debug/memory` and `/api/debug/heapsnapshot`) for analyzing memory usage. Enable with `NODE_INSPECT=true` environment variable. Admin-only access
- **Node.js inspector support** — setting `NODE_INSPECT=true` also enables the V8 inspector on port 9229 for remote profiling via Chrome DevTools

### 🐛 Fixed

- **History view tracker label** — tracker labels were not showing in the desktop table view due to a column key mismatch. Now displays correctly in both desktop and mobile views

---

## [3.2.1] - rTorrent HTTPS, Self-Hosted Flags & Script Debugging

### ✨ Added

- **rTorrent HTTPS Support** - Connect to rTorrent XML-RPC endpoints over HTTPS/SSL, matching qBittorrent, Deluge, and Transmission. Configurable via Settings UI, `RTORRENT_USE_SSL` env var, or config.json
- **Self-Hosted Country Flags** - Country flag SVGs are now bundled locally instead of loading from an external CDN, eliminating Content Security Policy issues and external dependencies
- **Self-Hosted Chart.js** - Chart.js is now bundled locally instead of loading from jsdelivr CDN, removing the last external script dependency
- **Event Script CRLF Detection** - Scripts with Windows line endings (CRLF) are detected before execution with a clear warning and fix command in logs

### 🐛 Fixed

- **Event Script Error Logging** - stderr output is now always logged regardless of exit code, and stdout is included on failures for easier debugging
- **Settings Auto-Scroll on Mobile** - Fixed section auto-scroll not working on mobile when expanding sections that stretch the page content

### 🔒 Security

- **Tighter CSP** - Removed `cdn.jsdelivr.net` from `script-src` Content Security Policy directive — all assets are now self-hosted

---

## [3.2.0] - Five-Client Support, Multi-Instance & User Management

### 🎉 Major Release - Five Download Clients & Multi-User

This release adds **Deluge** and **Transmission** as fully supported clients, introduces **multi-instance support** allowing multiple instances of the same client type, and a complete **user management system** with capability-based authorization. The entire client architecture has been rebuilt around an abstract, capability-driven model.

### ✨ Added

#### **Deluge Integration**
- **Full Deluge Support** - Connect to Deluge via its WebUI JSON-RPC API
- **Category Sync** - Bidirectional label synchronization between aMuTorrent and Deluge
- **Torrent Management** - Add magnets and torrent files, pause/resume/delete
- **Transfer Statistics** - Upload/download speeds and totals tracked in metrics
- **File Browser** - View torrent file trees via `GET /api/deluge/files/:hash`
- **Configuration** - Setup via Settings page or environment variables (`DELUGE_ENABLED`, `DELUGE_HOST`, `DELUGE_PORT`, `DELUGE_PASSWORD`)

#### **Transmission Integration**
- **Full Transmission Support** - Connect to Transmission via its RPC API
- **Category Sync** - Bidirectional category synchronization between aMuTorrent and Transmission
- **Torrent Management** - Add magnets and torrent files, pause/resume/stop/delete
- **Transfer Statistics** - Upload/download speeds and totals tracked in metrics
- **File Browser** - View torrent file trees via `GET /api/transmission/files/:hash`
- **Configuration** - Setup via Settings page or environment variables (`TRANSMISSION_ENABLED`, `TRANSMISSION_HOST`, `TRANSMISSION_PORT`, `TRANSMISSION_USERNAME`, `TRANSMISSION_PASSWORD`)

#### **Multi-Instance Support**
- **Multiple Instances Per Client Type** - Run multiple aMule, rTorrent, qBittorrent, Deluge, or Transmission instances simultaneously
- **Dynamic Instance Management** - Add, configure, and remove client instances from Settings without restart
- **Deterministic Instance IDs** - Stable `{type}-{host}-{port}` identifiers for each instance
- **Compound Item Keys** - Downloads identified by `instanceId:hash` for cross-instance uniqueness
- **Per-Instance Category Sync** - Each instance syncs categories independently on connect
- **Environment Variable Configuration** - First instance of each client type configurable via env vars; additional instances managed through Settings UI

#### **User Management**
- **Multi-User Authentication** - Create and manage multiple user accounts with username/password login
- **Trusted Proxy SSO** - Single sign-on via trusted proxy headers (e.g., Authelia, Authentik) with auto-provisioning of SSO users
- **Capability-Based Authorization** - Fine-grained permissions: `add_downloads`, `edit_downloads`, `edit_all_downloads`, `delete_downloads`, `clear_history`, `manage_categories`
- **Admin Users** - Full system access with user management abilities
- **Download Ownership** - Downloads are owned by the user who added them; mutation restricted to owner (or users with `edit_all_downloads`)
- **Per-User WebSocket Filtering** - Each user only sees downloads they own (admins see all)
- **Per-User API Keys** - External API integrations (Torznab, qBittorrent compat) use individual API keys instead of shared password
- **User Management UI** - Admin panel to create, edit, disable, and delete users with capability presets
- **Profile Management** - Self-service password change
- **Session Invalidation** - Disabling a user or changing capabilities force-disconnects their active sessions and WebSocket connections

#### **Client Abstraction Layer**
- **BaseClientManager** - Shared base class for all client managers with common category/download CRUD interface
- **ClientRegistry** - Runtime client dispatch by instance ID, replacing hardcoded client-type lookups
- **clientMeta.js** - Static capability registry (`categories`, `nativeMove`, `sharedFiles`, `stopReplacesPause`, `logs`, `trackers`, `search`, etc.)
- **Capability-Driven Logic** - Frontend and backend use capabilities instead of `clientType === 'x'` checks
- **Field Registry** - Modular field definitions replacing monolithic field formatters

### 🐛 Fixed

- **IPv6 Peer Address Parsing** - Fixed parsing of IPv6 addresses in qBittorrent peer data
- **Healthcheck Dual-Stack Binding** - Healthcheck no longer fails when server binds to `::` (IPv6 dual-stack)
- **Table Column Alignment** - Fixed column alignment and width consistency across views
- **Mobile Download Speed** - Error state items now show download speed in mobile card view
- **Login Delay Timer** - Countdown timer correctly shown on page load after refresh

### 🔧 Changed

#### **Docker**
- **Node 22** - Upgraded Docker base image from Node 18 to Node 22
- **Improved Layer Caching** - npm install runs before source copy for faster rebuilds
- **Simplified docker-compose** - Uses `env_file` directive pointing to `.env` instead of inline commented environment variables
- **Removed qBittorrent Volume** - No download directory mount needed (uses native API for moves/deletes)

#### **Architecture**
- **CategoryManager Refactored** - Per-instance category sync, propagation to other clients on connect, `importCategory()`/`linkAmuleId()`/`getCategoriesSnapshot()` primitives
- **Per-Instance aMule IDs** - Category-to-aMule-ID mapping is now per-instance instead of global
- **Download Normalizer** - Extended with Deluge and Transmission normalizers
- **Unified Item Builder** - `isTorrentClient()` helper, torrent utilities extracted to `torrentUtils.js`
- **WebSocket Handlers** - Capability-gated actions, per-item ownership checks, filtered broadcasts

#### **Frontend**
- **Client Instance Management** - Add/edit/remove client instances from Settings UI
- **Capability-Gated Navigation** - Nav items, action buttons, and views filtered by user capabilities
- **Header User Dropdown** - Profile and logout accessible from header
- **aMule Instance Selector** - Dropdown to select target aMule instance for ED2K downloads
- **New Client Logos** - Dedicated SVG icons for Deluge and Transmission

### 📦 Dependencies

#### Added
- `helmet` - HTTP security headers
- `ipaddr.js` - IP address parsing and validation
- `express-rate-limit` - Request rate limiting

#### Updated
- `xmlbuilder2` 3.x → 4.x

#### Removed
- `js-yaml` - No longer needed

### 📝 Documentation

- **Deluge Integration Guide** - New `docs/DELUGE.md` covering setup, Docker, and label sync
- **Transmission Integration Guide** - New `docs/TRANSMISSION.md` covering setup, Docker, and group mapping
- **User Management Guide** - New `docs/USERS.md` covering multi-user setup, capabilities, SSO, and API keys
- **Updated Configuration Docs** - Multi-instance env vars, new client configs, user management settings
- **Updated Client Docs** - aMule, rTorrent, qBittorrent docs refreshed for multi-instance

---

## [3.1.3] - Configurable Bind Address & Security Hardening

### ✨ Added

- **Configurable Bind Address** - New `BIND_ADDRESS` env var and `server.host` config field to control which network interface the server listens on (default: `0.0.0.0`). Select dropdown in Settings and Setup Wizard shows detected interfaces. Restart warning shown when changed.
- **Network Interfaces API** - New `GET /api/config/interfaces` endpoint returns available IPv4 network interfaces for bind address selection
- **Global Rate Limit** - Second layer of brute force protection: 50 failed login attempts across all IPs within 15 minutes triggers lockout, defending against IPv6 rotation attacks
- **Login Delay Countdown** - Live countdown timer on login button during server-side delay; countdown also shown in error message when rate-limited (429)
- **Exponential Login Delay** - Replace fixed delay tiers with exponential formula (`count * 1.5^(count-1) * 500ms`) starting from first failed attempt
- **curl in Docker Image** - Added `curl` to the Docker image for custom scripting use

### 🐛 Fixed

- **Login Delay Rounding** - Round login delay to whole seconds for clean UI countdown alignment
- **Error Logging** - Improved error logging with cause detail for all download clients
- **Website Carousel** - Fixed slide counts after screenshot cleanup

### 🔧 Changed

- **Password Validator** - Broadened special character validation to accept any non-alphanumeric character
- **Request Validation** - Removed `validateRequest` middleware, inlined validation into `authAPI` and `metricsAPI`

---

## [3.1.2] - UI Polish & Fixes

### ✨ Added

- **Notification Emojis & Redesign** - Apprise notifications now use emoji titles (⬇️ ✅ 🏷️ 📦 🗑️), show client type in title with dot separator, and category with 🏷️ tag
- **MobileStatusTabs Icons** - Status filter pills now show icons from STATUS_DISPLAY_MAP
- **CategoryModal qBittorrent Info** - Path mapping section shows message that qBittorrent doesn't need mapping (uses native API)

### 🐛 Fixed

- **Demo Mode Environment Variable** - `DEMO_MODE=true` env var was overridden by config.json; now reads directly from `process.env`
- **Website Stale Screenshots** - Removed 12 stale screenshots, updated carousels from 12→6 desktop slides and 4→2 mobile slide groups
- **Docs Sync Script** - Screenshot sync now cleans destination before copying to prevent stale files

---

## [3.1.1] - Bug Fixes & Improvements

### ✨ Added

- **File Browser for Script Path** - Settings page script path field now has a browse button that opens a file picker modal
- **Category in Download Events** - `downloadAdded`, `downloadFinished`, `fileDeleted`, and `fileMoved` events now include the `category` field
- **Delete Event** - Now includes `category` field in the event payload

### 🐛 Fixed

- **fileMoved Event Category** - Category was always `null` in fileMoved events due to missing field in DB row mapping and missing parameter in move queue calls
- **fileMoved Notification Destination** - Apprise notification showed "To: Unknown" due to field name mismatch (`destination` vs `destPath`)
- **aMule Category Name Resolution** - aMule category IDs are resolved to human-readable names for event scripting
- **aMule Relative Path in History** - `downloadFinished` events showed relative `.part` paths (e.g., `003.part/file.mkv`) instead of absolute paths; now only uses absolute paths from aMule shared files
- **Path Validation Race Condition** - Multiple client connections triggering concurrent `validateAllPaths()` calls caused inconsistent results; now debounced with 500ms delay
- **Path Validation Error Detail** - Permission check failures now show detailed diagnostics (uid, gid, directory ownership, file mode) instead of generic "Missing write permission"
- **qBittorrent Downloaded Bytes** - Fixed incorrect field name (`sizeDownloaded` → `downloaded`) in history metadata for qBittorrent
- **qBittorrent Peer Data** - Normalize peer data at source to match rTorrent format
- **qBittorrent Peer Counter** - Fix peer counter for qBittorrent downloads in Active Downloads widget
- **Download History Ratio** - Ratio values now rounded to 2 decimal places

### 🔧 Changed

- **UI Path Display** - AlertBox supports `breakAll` prop for better word-breaking of long paths and hashes
- **Client Selector** - BitTorrentClientSelector supports `showFullName` prop to always display full client name
- **Download Normalizer** - rTorrent hash lowercased for consistency, added `category` alias and `finishedTime` field
- **File Selection Mode in Directory Browser** - `DirectoryBrowserModal` supports `mode="file"` to browse and select files (directories still navigable)

### 📝 Documentation

- **Event Scripting README** - Updated `downloadAdded` event documentation with new `category` field and JSON examples
- **Installation Docs** - Updated for three-client support
- **Landing Page** - Updated for three-client support

---

## [3.1.0] - qBittorrent Support

### 🎉 Major Release - Three-Client Support

This release adds full **qBittorrent** integration, making aMuTorrent a unified download manager for aMule, rTorrent, and qBittorrent simultaneously.

### ✨ Added

#### **qBittorrent Integration**
- **Full qBittorrent Support** - Connect to qBittorrent via its WebUI API
- **Auto-Reconnect** - Automatic connection recovery on disconnect
- **Torrent Management** - Add magnets and torrent files, pause/resume/stop/delete
- **Category Sync** - Bidirectional category synchronization between aMuTorrent and qBittorrent
- **Native File Moves** - Uses qBittorrent's `setLocation()` API for efficient moves (no filesystem access needed)
- **Native File Deletion** - Deletes via API (no volume mount required for delete operations)
- **Transfer Statistics** - Upload/download speeds and totals tracked in metrics
- **Connection Status** - Real-time status with port information in footer
- **Application Logs** - View qBittorrent logs in the Logs page
- **Configuration** - Full setup via Settings page or environment variables (`QBITTORRENT_ENABLED`, `QBITTORRENT_HOST`, `QBITTORRENT_PORT`, `QBITTORRENT_USERNAME`, `QBITTORRENT_PASSWORD`, `QBITTORRENT_USE_SSL`)

#### **Event Scripting Enhancements**
- **File Path in Events** - `downloadFinished`, `fileDeleted`, and `categoryChanged` events now include `path` (full file/directory path) and `multiFile` fields
- **Debug Script** - New `scripts/log-to-file.sh` logs all event data to `server/logs/events.log` for debugging
- **JSON Payload Examples** - Complete examples for all 5 event types in `scripts/README.md`

### 🔧 Changed

#### **UI Restructuring**
- **Unified BitTorrent Section** - Settings page combines rTorrent and qBittorrent under "BitTorrent Integration" with sub-sections
- **Client Filter Toggle** - Header ED2K/BT toggle filters all BitTorrent clients (rTorrent + qBittorrent) as one group
- **Multi-Client Footer** - Speed totals from all connected clients with per-client tooltip breakdown
- **Statistics Charts** - Renamed from "rTorrent" to "BitTorrent" to reflect all BT clients
- **Client Display Names** - New `CLIENT_NAMES` constant as single source of truth for client names across the UI
- **Client Icons** - Distinct icons for rTorrent (dedicated SVG) and qBittorrent (dedicated SVG); generic BitTorrent icon for the BT filter toggle

#### **Architecture Improvements**
- **Download Normalizer** - Extended with `normalizeQBittorrentDownload()` for unified item format
- **Unified Item Builder** - Renamed `RTORRENT_DEFAULTS` to `TORRENT_DEFAULTS`, added `isTorrentClient()` helper
- **Data Fetch Service** - qBittorrent added as data source alongside aMule and rTorrent
- **Metrics Collection** - qBittorrent speeds and totals tracked (uses all-time totals, no restart detection needed)
- **Auto Refresh Manager** - Extended refresh loop with qBittorrent stats, history tracking, and external download detection
- **Config Tester** - Added qBittorrent connection testing with detailed diagnostics
- **Field Formatters** - Support for 50+ qBittorrent-specific field labels and state formatting

#### **Category Management**
- **qBittorrent Category Sync** - Categories created/updated/deleted in aMuTorrent are synced to qBittorrent
- **Path Validation** - Enhanced logging showing specific paths and reasons for each warning
- **Default Paths** - Tracked per client (aMule, rTorrent, qBittorrent) for accurate Default category display

#### **Move Operations**
- **qBittorrent Native Moves** - Uses API-based `setLocation()` instead of manual file operations
- **Improved Size Verification** - Uses actual measured size for incomplete downloads
- **Cross-Filesystem Fallback** - Falls back from rename to copy with logging

### 🐛 Fixed

- **aMule Delete Event** - `deletedFromDisk` now correctly reports `true` when cancelling aMule downloads (aMule always deletes temp files)
- **Move Size Verification** - Fixed incorrect size comparison for incomplete downloads
- **Path Translation** - Fixed path mapping to handle both prefix matching and fallback patterns

### 📝 Documentation

- **qBittorrent Integration Guide** - New `docs/QBITTORRENT.md` covering setup, Docker, categories, and first-time password configuration
- **Updated All Docs** - CONFIGURATION.md, RTORRENT.md, PROWLARR.md, and README.md updated to reflect three-client support
- **Event Scripting README** - Added full JSON payload examples for all event types, documented `path` and `multiFile` fields
- **Debug Script** - New `scripts/log-to-file.sh` with usage documentation
- **Documentation Website** - Added GitHub Pages deployment with Starlight, qBittorrent added to sidebar

---

## [3.0.2]

### ✨ Added

- **Demo Mode** - Generate random data for screenshots and showcasing the app without real clients. Enable with `DEMO_MODE=true` environment variable.

### 🐛 Fixed

- **Apprise CLI Detection** - Fix detection of Apprise installed via pipx. Now searches common paths including `~/.local/bin`, `/usr/local/bin`, and other standard locations.

## [3.0.1]

### 🐛 Fixed

- **Path Resolution** - Fix path resolution for categories with `pathMappings: null`. Categories with a `path` but no `pathMappings` now correctly use `path` as the local path instead of falling back to Default category.
- **Version Check** - Handle HTTP redirects in version check to support repo renames. Old images checking the previous repo name will now correctly follow the redirect to find new releases.

## [3.0.0] - aMuTorrent

### 🎉 Major Release - Multi-Client Support & App Rebrand

This release transforms the app from an aMule-only controller into a unified download manager supporting multiple clients. The app has been rebranded to **aMuTorrent** to reflect its expanded capabilities.

### ✨ Added

#### **rTorrent Integration**
- **Full rTorrent Support** - Connect to rTorrent via XML-RPC over HTTP
- **Unified Download Views** - Manage aMule and rTorrent downloads in a single interface
- **Torrent File Upload** - Add torrents via file upload or magnet links
- **Label/Category Support** - Automatic directory assignment based on categories
- **Tracker Information** - Display tracker domain for torrent downloads

#### **Prowlarr Integration**
- **Torrent Search** - Search for torrents via Prowlarr indexer manager
- **Direct Downloads** - Add search results directly to rTorrent
- **Indexer Filtering** - Filter search results by indexer source
- **Category Mapping** - Assign categories when adding from search results

#### **Notifications System**
- **Apprise Integration** - Push notifications via 80+ services (Discord, Telegram, Slack, Pushover, ntfy, Gotify, Email, Webhooks, and more)
- **Form-Based Configuration** - Easy service setup through web UI (no YAML editing)
- **Event Selection** - Choose which events trigger notifications (download added, completed, moved, deleted, category changed)
- **Test Notifications** - Verify service configuration before enabling
- **Apprise Detection** - Graceful handling when Apprise CLI is not installed

#### **Custom Event Scripting**
- **Script Execution** - Run custom scripts when download events occur
- **Multiple Input Methods** - Event data via argument, environment variables, and JSON stdin
- **Example Script** - Included `scripts/custom.sh` with documentation and examples
- **Timeout Protection** - Configurable script timeout to prevent hung processes

#### **Enhanced Search View**
- **Multi-Selection** - Select multiple search results for batch download
- **Category Selection** - Assign category when downloading search results
- **Improved Results Display** - Better formatting and source information

#### **Configurable Table Columns**
- **Column Visibility** - Show/hide columns per view
- **Column Reordering** - Drag to reorder columns
- **Secondary Sorting** - Configure secondary sort column for tie-breaking
- **Persistent Settings** - Column preferences saved to localStorage
- **Per-View Configuration** - Different column setups for each view

#### **Category Path Management**
- **Move to Category Path** - Move downloads (active or completed) to their category's configured directory
- **Directory Browser** - Visual directory picker for category path configuration
- **Background Move Operations** - File moves tracked with progress indication

#### **Selection Mode Improvements**
- **Frozen Sorting** - Sort order locked while in selection mode to prevent confusion
- **Select All/Page** - Quick shortcuts to select all items or current page
- **Visual Indicators** - Clear feedback for selected items count

#### **Shared Files Enhancements**
- **Upload Speed Indicator** - Real-time upload speed per shared file
- **Peer Count in Info Modal** - See connected peers for each shared file
- **Automatic Folder Reload** - Configurable interval to rescan shared folders

#### **App Logs**
- **Application Logs View** - View aMuTorrent server logs in the Logs tab
- **Log Rotation** - Automatic log file management
- **Real-time Updates** - Live log streaming via WebSocket

#### **UI Improvements**
- **Client Icons** - Visual indicators showing which client (aMule/rTorrent) each item belongs to
- **Combined Statistics** - Unified speed and transfer charts for both clients
- **Sticky View Headers** - Headers stay visible while scrolling on mobile
- **Improved Tooltips** - Tooltips now use portals to avoid clipping issues

### 🔧 Changed

#### **History System Overhaul**
- **Background Status Tracking** - Download status now maintained by background task instead of computed on each request
- **Improved aMule Tracking** - Downloads correctly marked as completed after full download
- **Username Tracking Fix** - Fixed username capture for Prowlarr-initiated downloads
- **Performance Improvements** - Reduced database queries for history operations

#### **View Consolidation**
- **Unified Item Views** - Downloads, uploads, and shared files use consistent item components
- **Combined Columns** - Merged related columns with partial sorting for compact views
- **Responsive Breakpoints** - Better adaptation between mobile, tablet, and desktop

#### **Architecture Improvements**
- **Modular Client Handlers** - Separate handler classes for rTorrent and Prowlarr
- **Unified Item Builder** - Common data structure for items from different clients
- **Download Normalizer** - Consistent download representation across clients
- **Category Manager** - Centralized category handling with path mapping

### 🐛 Fixed

- **History Completion Status** - aMule downloads now correctly marked as completed
- **Tooltip Positioning** - Fixed tooltips being clipped by container overflow
- **Selection Mode Sorting** - Prevented confusing reorder while items are selected
- **Username in History** - Fixed username not being recorded for some download methods
- **Chart Memory Leaks** - Proper cleanup of Chart.js instances on unmount
- **WebSocket Reconnection** - Improved handling of connection drops

### 📝 Documentation

- **aMule Integration Guide** - EC protocol setup in `docs/AMULE.md`
- **rTorrent Integration Guide** - XML-RPC setup in `docs/RTORRENT.md`
- **Prowlarr Integration Guide** - Torrent search setup in `docs/PROWLARR.md`
- **Notifications Guide** - Apprise configuration in `docs/NOTIFICATIONS.md`
- **Custom Scripting Guide** - Event script development in `scripts/README.md`
- **Configuration Guide Updated** - New environment variables and multi-client setup

### ⚠️ Breaking Changes

- **App Renamed** - Project renamed from "aMule Web Controller" to "aMuTorrent"
- **Repository Renamed** - GitHub repository URL changed
- **Docker Image** - New Docker Hub repository (old image deprecated)

---

## [2.2.0]

### ✨ Added

#### **Authentication & Security**
- **Web UI Password Protection** - Optional password authentication with brute force protection (exponential backoff and IP lockout after 10 failed attempts)
- **API Authentication** - Torznab and qBittorrent APIs now require authentication when web UI auth is enabled (API key = UI password)

#### **Download History**
- **History Tracking** - Optional persistent download history with filtering and search

#### **Mobile Redesign**
- **New Home Dashboard** - Mobile-optimized widgets for quick overview
- **Bottom Navigation Bar** - Easy thumb-accessible navigation
- **Optimized Card Views** - Improved mobile layouts for all views
- **Mobile Table Features** - Sort and filter controls adapted for touch

#### **Bulk Actions**
- **Download Selection Mode** - Mass pause/resume, category assignment, and delete
- **Shared Files Selection** - Bulk ED2K link export

#### **Enhanced File Views**
- **Detailed Info Modals** - Rich information dialogs for downloads and shared files
- **Context Menus** - Right-click quick actions on downloads and shared files
- **Filter by Filename** - Text filter for downloads, uploads, shared files, and search results
- **Items-per-page Selector** - Configurable page sizes for all views
- **ED2K Link Export** - Export links from shared files

#### **System Monitoring**
- **Disk Space Indicator** - Real-time disk usage in footer
- **CPU Usage Indicator** - System CPU load in footer
- **Hostname Resolution** - Peer hostnames displayed in uploads view

#### **UI Enhancements**
- **Version Badge** - Automatic update check and app version info
- **Font Size Toggle** - Adjustable UI font size
- **Reload Shared Folders Button** - New button in Shared Files view to rescan shared folders from disk

### 🔧 Changed

#### **Build & Deployment**
- **JavaScript Bundling** - All frontend JS bundled into single file using esbuild
- **Updated bcrypt** - Version 6.0.0 removes deprecated dependencies

#### **Code Refactoring**
- **Config Management** - Refactored config.js/configAPI.js with improved secrets handling
- **Sensitive Env Vars** - Environment variables for passwords/API keys now always override config.json and lock UI fields
- **Torznab/qBittorrent APIs** - Refactored indexer and download client implementations
- **Frontend Architecture** - Massive app.js refactoring with contexts, consolidated state management, simplified views
- **Batched WebSocket Updates** - Reduced UI re-renders via autoRefreshManager
- **Deduplicated Code** - Consolidated Sonarr/Radarr logic in configTester.js and arrManager.js

#### **UI Improvements**
- **Server Disconnect Button** - Only shown on currently connected server
- **Header Tooltips** - Added tooltips on navigation buttons
- **Tablet Layout Fixes** - Improved sidebar and view layouts for tablets
- **Form Element Styles** - Unified form styling across views
- **Settings Page** - Reduced horizontal padding on mobile for more content width

### 🐛 Fixed

- **Arr Integration** - Fixed automatic search not initializing when enabled from settings after startup
- **Sonarr TBA Episodes** - Unreleased episodes (TBA) no longer trigger searches
- **Loading States** - Fixed "no files" message shown instead of "loading" on slow connections
- **Chart Rendering** - Fixed laggy home view by deferring chart rendering
- **Mobile Scroll** - Fixed viewport auto-scroll to top on page changes
- **Theme Persistence** - Theme selection now properly remembered
- **Light Mode** - Fixed progress bar text visibility in downloads
- **iOS Safari** - Fixed CSS viewport issues on iOS Safari
- **Loading Spinner** - Fixed spinner CSS styling

### 📝 Documentation

- **Restructured Docs** - Separated into focused guides (Configuration, Integrations, GeoIP, API, Development)
- **Docker Hub Link** - Added link to Docker Hub repository
- **Auth Documentation** - Added authentication setup for Torznab and qBittorrent APIs

## [2.1.0]

### ✨ Added
- Comprehensive monitoring dashboard on Home view (desktop)
- Real-time active downloads and uploads widgets
- 24h statistics with charts and metric cards
- Quick search integration on dashboard
- Auto-refresh every 15 seconds

### 🔧 Changed
- Improve Torznab category support for Prowlarr

## [2.0.0]

### 🎉 Major Release - Complete Refactoring & New Features

This is a major release featuring a complete codebase refactoring and numerous new features that significantly enhance functionality and user experience.

### ✨ Added

#### **Configuration Management**
- **Interactive Setup Wizard** - First-run guided configuration with real-time validation and testing
- **Settings Page** - Manage all configuration through the web interface with live testing
- **Persistent Configuration** - Settings saved to `config.json` with environment variable fallback
- **Configuration Precedence** - Clear hierarchy: config file > env vars > defaults
- **Test Before Save** - Validate individual sections or all settings before applying changes

#### **Sonarr/Radarr Integration**
- **Torznab Indexer API** - Full Torznab compatibility for ED2K network searches
- **qBittorrent Download Client Compatibility** - Works as download client for *arr apps
- **Automatic Library Scanning** - Configurable interval-based searches for missing content
- **Quality Profile Support** - Respects quality upgrade preferences from Sonarr/Radarr
- **Interactive Search Support** - Manual searches from Sonarr/Radarr interface
- **ED2K Rate Limiting** - Prevents server flood protection bans
- **Search Result Caching** - Efficient pagination handling for *arr apps

#### **GeoIP Integration**
- **MaxMind GeoLite2 Support** - Display geographic location of upload peers
- **Country Flags** - Visual country indicators in uploads view
- **City Information** - Detailed location data when available
- **Docker Integration** - GeoIP updater container for automatic database updates
- **Optional Feature** - Works without databases, gracefully degrades

#### **Download Management**
- **Category Management** - Create, edit, and delete download categories
- **Color-Coded Categories** - Customizable colors for visual organization
- **Category Assignment** - Assign downloads to categories via UI
- **Category Filtering** - Filter downloads by category
- **Pause/Resume Downloads** - Control individual download states
- **Multiple ED2K Link Support** - Add multiple ED2K links at once (one per line)
- **Segments Bar Visualization** - Visual representation of file parts availability
- **Detailed Source Counts** - Shows total, current, transferring, and A4AF sources
- **Last Seen Complete** - Color-coded indicators for source freshness

#### **User Experience**
- **Persistent Sorting Preferences** - Sort preferences saved to localStorage
- **Secondary Sorting** - Files with equal values sorted alphabetically by name
- **Improved Mobile UI** - Better touch interactions and responsive design
- **Enhanced Dark Mode** - Improved contrast and visual hierarchy

#### **Historical Statistics**
- **Interactive Charts** - Chart.js integration for speed and transfer visualization
- **Multiple Time Ranges** - 24h, 7d, and 30d views with appropriate aggregation
- **Accurate Calculations** - Fixed statistics calculation bugs (totals, averages, peaks)
- **Peak Speed Tracking** - True peak speeds from raw data, not averaged buckets
- **Database Optimization** - Efficient queries for large datasets

### 🔧 Changed

#### **Codebase Refactoring**
- **Modular Server Architecture** - Separated concerns into focused modules
  - `amuleHandler.js` - aMule EC protocol handling
  - `metricsAPI.js` - Historical statistics endpoints
  - `torznabAPI.js` - Torznab indexer implementation
  - `qbittorrentAPI.js` - qBittorrent API compatibility
  - `geoIPManager.js` - GeoIP database management
  - `config.js` - Centralized configuration
  - `categoriesManager.js` - Category operations
  - `sonarrClient.js` / `radarrClient.js` - *arr integration
- **Component-Based Frontend** - Organized React components
  - `components/common/` - Reusable UI components
  - `components/layout/` - Layout components (Header, Sidebar, Footer)
  - `components/views/` - Page view components
  - `components/modals/` - Modal dialogs
  - `hooks/` - Custom React hooks
  - `utils/` - Utility functions (formatters, validators, sorters)
- **Improved Code Reusability** - Extracted common patterns and utilities
- **Better Error Handling** - Comprehensive try-catch blocks and user feedback
- **Performance Optimizations** - Memoization, efficient queries, reduced re-renders
- **Code Readability** - Consistent naming, better comments, clear structure
- **Maintainability** - Easier to extend, test, and debug

#### **API Improvements**
- **RESTful Endpoints** - Proper HTTP methods and status codes
- **Consistent Response Format** - Standardized JSON responses
- **Better Error Messages** - Actionable error information
- **WebSocket Protocol** - Cleaner message structure
- **Rate Limiting** - Configurable delays for ED2K operations

#### **Database Changes**
- **Efficient Queries** - Added helper methods for common operations
  - `getFirstMetric()` - Get earliest record in range
  - `getLastMetric()` - Get latest record in range
  - `getPeakSpeeds()` - Get true peak speeds from raw data
- **Better Indexing** - Optimized timestamp lookups
- **Cleanup Routines** - Automatic old data retention management

### 🐛 Fixed

- **Statistics Calculation Bugs**:
  - Fixed 30d total upload/download showing less than 7d (100k record limit issue)
  - Fixed peak speeds calculated from averaged buckets instead of raw data
  - Fixed average speeds incorrectly averaging already-averaged bucket data
  - Now uses proper calculations: total/time for averages, MAX() for peaks
- **Secondary Sorting** - Files with equal sort values now alphabetically sorted
- **Dark Mode Consistency** - Improved color schemes across all views
- **Mobile Touch Interactions** - Better tap targets and touch feedback
- **Category Color Display** - Proper hex color rendering
- **WebSocket Reconnection** - More stable connection handling
- **Search Result Caching** - Prevents duplicate ED2K searches
- **Progress Bar Rendering** - Smooth animations and accurate percentages

### 📝 Documentation

- **Comprehensive README** - Updated with all new features and configuration options
- **Setup Instructions** - Clear Docker and native installation guides
- **Configuration Guide** - Detailed explanation of configuration precedence
- **Integration Guides** - Step-by-step Sonarr/Radarr setup
- **API Documentation** - Torznab and qBittorrent API endpoints
- **Troubleshooting Section** - Common issues and solutions
- **GeoIP Setup Guide** - MaxMind license and database configuration

### 📦 Dependencies

#### Added
- `maxmind` - GeoIP database reader
- Chart.js (via CDN) - Interactive charts

#### Updated
- React 18 - Latest stable version
- Tailwind CSS - Latest utilities
- better-sqlite3 - Latest database driver

---

## [1.0.1]

### Added
- Interactive charts for historical statistics
- Support for multiple ED2K links
- Improved statistics visualization

### Fixed
- Various bug fixes and performance improvements

---

## [1.0.0] - Initial Release

### Added
- Real-time search functionality
- Download management
- Upload monitoring
- Shared files view
- Historical statistics (24h/7d/30d)
- Dark mode support
- Responsive design
- WebSocket real-time updates
- Docker support
- Native installation support