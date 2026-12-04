# Resolving names from taxonomy dumps, and a shared iNaturalist taxon service

Written 2026-12-03. Measurements made on 2026-12-02 against the dumps listed below.

## Background

`src/assignBNames.js` assigns names in a list to the iNaturalist taxonomy, one name at a time, through the iNaturalist
API, which is rate limited to one request every 2 seconds (`hortis.iNatAPILimiter`). The responses are cached in
`data/iNaturalist/taxa.db/taxa.sqlite3` (tables `iNatTaxaId`, `iNatTaxaName`; 71k taxa and 76k name queries at the time
of writing). On a cold cache the run over the 5,712 names of the Saanich 2026 GBIF + iNaturalist fusion took about 8
hours (checklist-catalogue-alignment-workflow, November 2026).

Most of that time goes not on the name query but on the follow-up by-id requests: `hortis.scoreNameMatch` fetches the
ancestry of every near-exact candidate to check its phylum, and `hortis.storeTaxon` and `hortis.iNat.getRanks` fetch
the ancestry of each match.

The value of the API lookup is chiefly that it resolves synonyms, which iNaturalist's own taxonomy export doesn't
carry. GBIF now uses the Catalogue of Life Extended Release (COL XR) as its backbone, and COL publishes regular dumps
including synonymy. The question was how much of the assignment can be done from dumps alone.

## Dumps used

Kept on E: rather than the WSL drive, in `/mnt/e/data/taxonomy-dumps/`:

| Dump | Source | Date | Size | Holds |
|---|---|---|---|---|
| `col-xr-2026-11-20/NameUsage.tsv` | ChecklistBank dataset 317037, `https://api.checklistbank.org/dataset/317037/export.zip?format=ColDP` | 2026-11-20 | 177 MB zip | id, parentID, status, rank, name, authorship. A synonym's parentID is its accepted usage. 1.76M usages under Tracheophyta |
| `inat-dwca-2026-12-01/` | `https://www.inaturalist.org/taxa/inaturalist-taxonomy.dwca.zip` | 2026-12-01 | 82 MB zip | Active taxa with Linnaean ranks, and vernacular names per language. No synonyms, no preferred-name flag, no photos |
| `inat-opendata-taxa-2026-11-27/taxa.csv` | `https://inaturalist-open-data.s3.amazonaws.com/taxa.csv.gz` | 2026-11-27 | 40 MB gz | All taxa, active and inactive (1.44M and 237k), with full ancestry, rank and rank level |

The latest COL release (non-XR) is at `https://download.checklistbank.org/col/latest_coldp.zip` (1 GB). There is no
`latest_xr_*` alias, so the XR is found as the newest dataset with `origin` `xrelease` from
`https://api.checklistbank.org/dataset?releasedFrom=3`.

## Method

A trial resolver, in Python, in `scripts/taxonomy-dumps/` (see its README), did the following for each name:
1. It sanitized the name as `hortis.sanitizeSpeciesName` does.
2. It looked for an exact match among active iNaturalist Tracheophyta taxa, using the open-data ancestry to restrict to
   phylum 211194. Where a name matched more than one taxon, it used the rank to choose.
3. Failing that, it found the name in COL and gathered the whole COL cluster: the accepted usage and all its synonyms.
   It then matched every member of the cluster against active iNaturalist taxa. Where more than one matched:
   - it preferred the taxon bearing COL's accepted name;
   - otherwise it took the one which is an iNaturalist ancestor of all the others, e.g. a species over its subspecies.
4. Anything left was "unresolved", to be sent to the API.

The whole run took 38 seconds, most of it loading COL. It was compared with the ids `assignBNames.js` assigned.

## Results

### Saanich 2026 fusion, 5,712 names (`/mnt/e/data/Saanich 2026/Saanich_GBIF_And_iNat_2026_10_11-reduced-assigned.csv`)

The API run gave 5,329 accepted, 296 unaccepted, 16 invalid and 71 unknown.

| Outcome | Names |
|---|---|
| Exact match to an active iNaturalist taxon, same id as the API | 5,328 |
| Resolved through COL synonymy, same id as the API | 221 |
| Resolved from the dumps where the API found nothing | 59 |
| Different id from the API | 34 |
| Unresolved, so to go to the API (it resolved 58 of these) | 70 |

The 34 differences fall into two groups:
- **23 are only a choice of rank.** These are mostly a species against its autonym subspecies, e.g. *Rumex acetosella*
  against *R. acetosella acetosella*. One policy rule would settle them.
- **11 are taxonomic, and the errors cut both ways.**
  - COL is sometimes wrong for our purposes, e.g. *Vaccinium parviflorum* → *Gaylussacia baccata*, and *Salicornia
    virginica* → *Arthrocaulon macrostachyum* where iNaturalist has *Salicornia depressa*.
  - The API's fuzzy match is sometimes wrong, e.g. *Epilobium angustifolium angustifolium* → *Epilobium canum
    angustifolium*, which it marked "invalid".
  - In one case COL is ahead: *Cynosurus echinatus*, see below.

### Saanich published summary, 1,102 names (`saanich-peninsula-flora/tabular_data/…ultimate-summary_2026-11-15-assigned.csv`)

- 1,063 names agree with the API.
- 15 differ, of which 9 are only a choice of rank.
- 24 would go to the API.

### Staleness of what the visualisation shows

This covers the 1,750 taxa of `…ultimate-summary_2026-11-15-assigned-taxa.csv`, with columns `id`, `parentId`,
`iNaturalistTaxonName`, `commonName`, `rank` and `iNaturalistTaxonImage`.

- **Ids, names, ranks, parents and ancestry:** the dumps hold all of these. The DwC-A holds 1,748 of the 1,750 taxa.
- **Taxa now inactive:** two have gone inactive since the run.
  - *Cynosurus echinatus* has been swapped to *Falona echinata*, which COL already gave.
  - *Anthoxanthum aristatum aristatum*.
- **Cache age:** most cached documents for these taxa were fetched in March–April 2026. That is within the cache's
  365-day `refreshInDays`, so no run would have noticed the swaps.
- **Common names:** the DwC-A doesn't mark which vernacular iNaturalist prefers. Taking the first English vernacular
  matches the cached `preferred_common_name` for 1,332 of the 1,617 taxa which have one; for 272 the cached name is
  present but not first, and for 10 it is absent.
- **Photos (`default_photo`) and Wikipedia summaries:** neither dump has them.

### Trial gaps

- The sanitizer port is approximate.
- Names written without the hybrid sign aren't matched, e.g. *Typha glauca* against *Typha × glauca*.
- The autonym rule hasn't been tested.

## What still needs the iNaturalist API

1. **Unresolved names:** about 1.2% of names, 70 here.
2. **COL-derived matches:** about 300 names here. COL makes good suggestions but is not reliable enough to accept
   unchecked. One autocomplete request each confirms or rejects the suggestion; the ancestry checks are no longer
   needed, since the dump has the ancestry.
3. **Display fields for every taxon shown:** preferred common name, default photo, Wikipedia URL. `/v1/taxa/<id,id,…>`
   takes 30 ids per request, as `src/assignEstablishment.js` already uses, so 1,750 taxa is about 60 requests.

On a cold cache that is about 430 requests, roughly 15–20 minutes at the current rate limit, against 8 hours. With a
shared warm cache, only new names cost anything.

## Proposed work: a shared taxon service

The aim is to move what the SQLite cache does now into a service shared by every downstream project
(saanich-peninsula-flora, howe-sound-mapping-2026, checklist-catalogue-alignment-workflow, the bee atlases). It would be
deployed as a further sub-flake of the galfgo-nix repository.

### Shape

- **Store:** one SQLite database under the `sqlite-substrate` convention, declared with
  `services.sqliteSubstrate.databases.<name>`, which gives snapshots and the nightly backup for free. The tables would be:
  - `inatTaxon`: id, name, rank, rank level, ancestry, active, from the open-data dump;
  - `colUsage`: id, accepted id, status, rank, name, normalised name, restricted to the kingdoms we need, or all of COL
    if size allows;
  - `vernacular`: from the DwC-A;
  - `inatDoc`: the API documents fetched, as `iNatTaxaId` now;
  - `nameResolution`: one row per query, holding the method by which it was resolved (`inat-exact`, `col-synonymy`,
    `col-accepted-pref`, `col-ancestor-collapse`, `api`, `unresolved`), the iNat id, the name status, the dump versions
    and the date;
  - `establishment`: the `iNatEstablishment` table of `assignEstablishment.js`.
- **Refresh:** a systemd timer reloads the three dumps, e.g. weekly for iNaturalist and on each COL XR release. On reload:
  - names whose resolution has changed are flagged;
  - taxa which have gone inactive have their documents marked stale, which catches swaps such as *Cynosurus*;
  - this replaces the blanket 365-day refresh.
- **API client:** the one place where iNaturalist is called, holding the single rate limiter for all users. Requests
  are batched by id where the API allows. It might use an API token, if iNaturalist would grant a higher rate.
- **HTTP interface:**
  - `POST /resolve`: takes a list of `{name, rank, phylum}` and returns ids, name status, method, and a review flag for
    COL-derived or ambiguous matches. Dump answers are immediate. API work is queued, so the call returns a job to poll,
    or holds the connection for small lists.
  - `GET /taxa?ids=…`: returns taxon records with the fields `assignBNames.js` writes to the taxa table (parentId,
    name, rank, commonName, image, ranks).
  - `GET /establishment?ids=…&places=…`.
  - Read endpoints are public. Writes, i.e. anything which queues API work, need a token held in the flake's sops secrets.
- **Client:** `assignBNames.js` (and `assignEstablishment.js`) gain a `--service <url>` option and keep their current
  outputs, so the R scripts don't change. The local SQLite cache remains as an offline fallback until the service has
  proved itself.

### Open decisions

- Whether COL's accepted name or iNaturalist's should win the species-or-autonym choice. iNaturalist's API itself is
  inconsistent here, e.g. *Pentagramma triangularis* → *P. triangularis triangularis*.
- How reviewed decisions are recorded. A per-project swaps file (`taxon-swaps.csv`) already exists. The service could
  hold a shared table of reviewed resolutions instead, so that a review in one project serves all.
- Whether to keep Wikipedia summaries, which cost one more request per taxon and appear only in some visualisations.
  **Decided, 2026-12-03: not in the service.**
  - **The cost:** its first live run, of the Saanich summary against an empty cache, made 2,108 Wikipedia requests,
    against 356 to iNaturalist. That was about 8 of its 19 minutes, for summaries no job returns.
  - **The change:** the service turns them off. A job's estimate of its remaining requests now also counts down as
    each batch of documents is fetched; before, it stood still through that phase.
  - **What remains:** `assignBNames.js` and `taxonAPI.js` still fetch summaries locally.
- How the existing 71k-document cache is migrated: imported once, after which the 365-day refresh is replaced by the
  dump-driven refresh above.
- Rank coverage beyond Tracheophyta: the bee atlases need Arthropoda too. The COL tables then grow to most of COL, about
  5M usages, which is still a modest SQLite database.

### Steps

1. Port the trial resolver into bagatelle as a module, `src/iNaturalist/dumpResolver.js`, with a loader script
   for the three dumps into SQLite. Make `assignBNames.js` use it first, falling back to the API. This alone takes the
   8-hour run down to minutes, before any service exists.

   **Done, 2026-12-03.** The SQLite loader came second, below; before it, the dumps were read directly, in about 25 s
   per phylum.
   - **Modules:** `assignBNames.js` is rewritten in plain JavaScript over three modules:
     - `src/iNaturalist/dumpResolver.js`;
     - `src/iNaturalist/iNatClient.js`, an API client sharing the SQLite cache's tables and document format with
       `taxonAPI.js`;
     - `src/iNaturalist/taxonAPICommon.js`, which holds what both routes share. `taxonAPI.js` now re-exports it.
   - **Command line:** it takes the dumps with `--dumps <dir>` (or `--inatTaxa` and `--col`), and `--offline` makes no
     requests.
   - **Outputs:** it writes the same outputs with the same columns, plus a `-review.csv` of every name not found
     exactly in the dump, with the dump's and the API's answers.
   - **Tie-breaks:** where several active taxa bear a name, the dump prefers the most specific, as the API does.
   - **Hybrid signs:** a name found only once a missing hybrid sign is inserted is assigned "unaccepted".
   - **Staleness:** a cached API answer or taxon document is refetched where the dump shows the taxon to have gone
     inactive or been renamed.

   **Results on the Saanich summary (1,102 names):**
   - 1,016 names were assigned from the dump alone, and 86 went through the API route, all answered from the cache.
   - Against the 15 Nov API run, 3 ids changed, each a fuzzy match by the API corrected:
     - *Mentha piperita* had gone to the form *M. piperita citrata*;
     - *Eschscholzia californica* had gone to the subspecies *E. californica californica*;
     - *Poa bulbosa ssp. vivipara* now goes to the form *Poa bulbosa vivipara*, an exact match at a different rank.
   - Name statuses are current. A live run refetched only the two swapped taxa: *Cynosurus echinatus* is now assigned to
     *Falona echinata*.
   - The taxa table is otherwise identical.
   - Downstream commands printed by the projects' R scripts (e.g. `prepare_summary.R`) need `--dumps` adding.

   **SQLite loader, 2026-12-03:** `src/iNaturalist/loadDumps.js --dumps <dir>` loads both dumps whole into
   `<dir>/taxonomy-dumps.sqlite3`.
   - **Contents:** 1.68M iNaturalist taxa and 8.5M COL usages, each with its phylum worked out at load, indexed on the
     resolver's name key; 1.9 GB.
   - **Use:** `assignBNames.js --dumps <dir>` uses the database whenever it was loaded from the newest dumps there (it
     records its sources in a table `meta`). `--dumpsDb <file>` names a database, and `--noDumpsDb` reads the dumps
     into memory instead.
   - **Same results:** `dumpResolver.openDb` gives the same index interface, looked up on demand, so `resolve` is
     unchanged. Outputs from the database were byte-identical to those from memory on both test lists.

   Timings, all offline (answers from the API cache):

   | | Dumps read into memory | Database on E: (9p mount) | Database on local disk |
   |---|---|---|---|
   | Load into SQLite, once per dump release | — | 241 s | 49 s |
   | Open or load, per run per phylum | 26 s, 3.2 GB peak | 1 s | 0.01 s |
   | `assignBNames.js`, Saanich summary (1,102 names) | 27 s | 13 s | 0.8 s |
   | `assignBNames.js`, Saanich fusion (5,712 names) | 29 s | 44 s | 2.5 s, 0.4 GB peak |

   - **Lookups over 9p:** on E:, each lookup is a random read across WSL's 9p mount of the Windows drive, which costs
     about 10 ms. A run of many names is then slower than reading the dumps into memory.
   - **Load over 9p:** most of the extra time of the load on E: is in indexing (96 s against 9 s) and in closing the
     file.
   - **Where the database should live:** on a native disk - the WSL drive, or the server's for the service - it is
     much the fastest. Which to use here is an open choice, against the wish to keep large files off the WSL drive.
   **Library, 2026-12-03:** the core of `assignBNames.js` is now `src/iNaturalist/nameAssigner.js`, which the service
   will share. `nameAssigner.make({dumpsDb | inatTaxa + col, offline})` returns a long-lived assigner:
   - `resolve([{name, phylum, rank}])` returns resolutions with id, name status, method and review details. These are
     the planned `POST /resolve`.
   - `taxa(ids)` returns the rows of the taxa table. This is the planned `GET /taxa`.
   - It opens each phylum's dumps on first use, and remembers resolutions and taxon records between calls.

   `assignBNames.js` now only reads and writes files. Its outputs were byte-identical before and after the refactor,
   on both test lists.

   **Service, 2026-12-03:** `src/iNaturalist/taxonService.js` serves the assigner at api.imerss.org.
   - **Dependencies:** none beyond Node 22.13+. `iNatClient.js` now uses `node:sqlite` and `node:zlib`, which read and
     write the cache's documents as pako did.
   - **Endpoints:**
     - `POST /resolve`: answered within 5 s, or else with a job to follow at `GET /jobs/<id>`;
     - `GET /taxa?ids=`;
     - `GET /stats` (HTML) and `/stats.json`: requests to iNaturalist per day for 30 days, the age of the cache's
       documents against its expiry, and the live queue, with clients' addresses masked, and an upper bound on when
       it drains;
     - `GET /health`.
   - **Access:** fully public. Requests to iNaturalist share one 2 s limiter, and concurrent jobs take turns at it.
     There are caps of 5,000 names per request, 2 open jobs per client address and 50 in all. Concurrent requests for
     the same name are coalesced in `nameAssigner.js`.
   - **Expiry:** the cache now expires at **28 days**, in both routes (was 365), about the interval between dump
     releases. Between releases the dump check refetches anything renamed or inactive. Refreshing the Saanich summary's
     March answers this way corrected some and lost others, e.g. iNaturalist's autocomplete no longer fuzzy-matches
     *Bromus inermis* ssp. *thominii*.
   - **Memory, for galfgo's 1 GB, shared with other services** - measured, all at about the same speed:

     | | Peak |
     |---|---|
     | Loader, phylum map in JavaScript, 1 GB SQLite cache | 2.8 GB |
     | Loader, phyla worked out in SQLite, 64 MB cache | 364 MB |
     | Loader, 8 MB cache, V8 old space 64 MB, semi-space 2 MB | 112 MB |
     | Service, idle | 60 MB |
     | Service after 30,000 names, as first written | 195 MB |
     | Service after 30,000 names, tighter caps and the same Node flags | 134 MB |

     - **Database:** the lean loader's database is identical to the first one.
     - **The service's caps:** 10,000 remembered lookups per table, 20,000 resolutions, 10 open jobs, and 30,000 names
       held across all jobs, open and finished - beyond which the oldest finished jobs are forgotten.
     - **The Node flags:** `--max-semi-space-size=2` made the difference. A 4 MB SQLite cache and
       `MALLOC_ARENA_MAX=2` did not.
     - **galfgo-nix:** the module sets soft and hard limits above these peaks - service 160/224 MB, loader 144/192 MB.
       It also sets OOM scores, so that the loader, then the service, go before other services.
   - **Deployment:** `flakes/taxon-service/` in galfgo-nix packages the service and loader. Its module runs the service
     behind Caddy, keeps the cache in the sqlite-substrate layout (so it is snapshotted and backed up), and fetches and
     loads new dumps weekly, restarting the service on a new load.

2. Settle the open decisions against the 34 + 15 differences found here.
3. Wrap the module in an HTTP service. Add `flakes/taxon-service/` to galfgo-nix, holding a package, a NixOS module with
   the service user, the sqlite-substrate database, a dump-refresh timer and a Caddy vhost, following the pattern of
   `flakes/software-substrates`.
4. Point the downstream projects' scripts at the service.

### Revision, 2026-12-03: dumps resolved in the client, the R package taxonomy.assignr

The service's main users will call it from R, through a package taking a data frame and a driver much like
`assignBNames.js`'s. That suggests a different split: each client resolves names against the dumps itself, and the
service only does what needs iNaturalist's API.

- **Client:**
  - It fetches the dumps and builds the database on the user's machine.
  - It settles exact matches, which is most names, and works out ranks and the taxa table from the dumps.
  - It sends the rest to the service as one job, and polls the job for an expected time of completion.
- **Service:** iNaturalist's API behind one shared rate limit, the cache of its answers, and the job queue.

The package is drafted at `taxonomy.assignr` (a sibling checkout of this repository).

**Assessment: workable, and better.**

- **The service slims down to its essential job.**
  - **Gone:** the 1.9 GB dumps database (up to 5 GB on disk during a reload), the weekly fetch-and-load unit, with its
    112 MB peak and its restart, and the dump-side lookup caches.
  - **Kept:** the response cache, the rate limiter and the queue.
  - **The cost** is a little more API work for the phylum check, which reads the answered taxon's ancestry from its
    API document rather than from the dump. Those documents are cached and widely shared.
- **What the client pays:**
  - A first download of about 220 MB: iNaturalist's taxa table as a 40 MB gzip, read directly without unpacking, and
    the 177 MB COL XR export.
  - A build, and about 2 GB of disk. **Measured** by `update_dumps()` from scratch on a local disk:
    - **Time:** 1 minute 45 s in all, downloads included.
      - **Downloads:** a few seconds.
      - **iNaturalist:** 22 s.
      - **COL:** 63 s, of which 32 s inserting, 22 s finding phyla and 10 s writing usages.
      - **Indexing and analysing:** 9 s.
    - **Memory:** a 1 GB peak, with a 64 MB SQLite cache for each database. A smaller cache would lower it.
    - **The slow disk:** the same build on the WSL mount of E: took 33 minutes, mostly in COL's phylum step.
    - **Result:** the database is identical, row for row, to the one `loadDumps.js` wrote: 1,681,330 iNaturalist taxa
      and 8,506,650 COL usages.
  - Repeated only when the user calls `update_dumps()`. Releases come monthly.
- **Not package-relative:** the dumps go in `tools::R_user_dir("taxonomy.assignr", "cache")`.
  - An installed package's directory may be read-only, and is replaced on each reinstall.
  - CRAN policy forbids writing into it.
  - An option or environment variable moves the dumps elsewhere.
- **The real cost is a second implementation** of sanitizing, resolution, ranks and the taxa table, about 400 lines
  of R. It is guarded by a conformance fixture:
  - `scripts/taxonomy-dumps/conformanceFixture.js` writes the JavaScript pipeline's offline answers for a list of names
    to JSON, and the package's tests compare the port with them.
  - On both Saanich lists the port agrees in full: every method, id, candidate list, note, rank and taxa-table row.
- **The client can keep the dump-driven staleness check.** The service no longer holds the dumps, so it can't tell
  when a cached answer has gone out of date. The client can:
  - It looks up each answer in its own dumps. If the taxon has gone inactive or been renamed, it asks for the name
    again with `refresh: true`. *Cynosurus echinatus* is the case.
  - The same round fetches details for any taxa the API assigned that the first job didn't cover.
- **Taxa newer than the dumps:** the service returns each taxon's ancestry with its details, so the client can still
  place them and assign their ranks.

**The service's job API**, which the package's `R/service.R` is written against:

- **`POST /jobs`** takes `{"names": [{"name", "phylum", "rank"?, "refresh"?}], "ids": [...]}` and answers with
  202 and the job's status.
  - The names are sent already sanitized, with iNaturalist's phyla.
  - The ids are the taxa whose details the client wants.
- **`GET /jobs/<id>`** returns the job's status.
  - **Status:** `status`, `total`, `done`, `apiRemaining` and `etaSeconds`.
  - **Once done, `names`:** for each name, `{id, name, nameStatus, phylumMatch}`, or null.
  - **Once done, `taxa`:** `{id, name, rank, active, ancestry, commonName, iNaturalistTaxonImage}`, for the ids asked
    for and for each taxon answered for a name.
- **`etaSeconds`:** jobs take turns at the limiter, so a job's expected time is the sum, over the open jobs, of the
  smaller of each job's remaining requests and its own, times 2 s.

**Server changes this calls for:**
1. Add `/jobs`. **Done:** `POST /jobs` sits beside `/resolve`, and both kinds of job are followed at `GET /jobs/<id>`.
   Supporting it, `nameAssigner.js` gained `lookupName` (the API alone, with the phylum judged from the answer's
   lineage), `details` and `detailRequests`, and `iNatClient.js` gained `uncachedCount`.
   - **Estimate:** a lookup job's `apiRemaining` counts every name, even those the cache will answer, so its
     `etaSeconds` is an upper bound.
   - **Checked** against a local copy of the service, offline over a copy of the cache: R's run of the Saanich
     summary matched the published output, apart from five names whose cached answers are newer.
2. Give `nameAssigner.js` a mode without dumps. **Done:** an assigner made without dumps works from API documents
   alone. Its records of them are bounded (20,000, read again from the cache when forgotten). `getTaxonDocs` takes a
   projection, so that callers keep only the fields they need: documents run to 60 kB of JSON with their listings
   and photos.
   - **The bug this caught:** without the projection, the first run of the 5,712-name fusion exhausted the 64 MB heap.
3. Run the service without dumps. **Done:**
   - **Service:** `--dumpsDb` is gone, and so are `/resolve` and `/taxa`. The service serves `POST /jobs`,
     `GET /jobs/<id>`, `/stats` and `/health`.
   - **Locally:** `assignBNames.js` keeps its own dumps, through `nameAssigner.js`.
   - **galfgo-nix:** the module drops the dumps directory, the weekly fetch-and-load unit and its timer, and
     `refresh-dumps.sh`. The package drops the loader.
   - **Memory, measured offline over a copy of the cache:** 60 MB idle, and a 112 MB peak through both Saanich
     lists. The fusion was 5,712 names, of which 297 went to the API, plus 6,000 taxa. Before, with the dumps, the
     peak was 134 MB. The caps come down to 136/176 MB, from 160/224 MB.
   - **Results:**
     - **The summary** matched its published output, apart from five newer cached answers.
     - **The fusion:** 65 of its 5,712 rows differ from the October run, all expected.
       - 62 are names that run left unassigned, or got only a fuzzy match for, which COL's synonymy now resolves.
       - Three are the species-versus-autonym choice.
4. `assignBNames.js` could later become a client of `/jobs` in the same way.

**Found along the way:** the Saanich summary's driver names `rankField: 'taxonRank'`, but the CSV's column is
`taxon_rank`. So that run looked up its names with no rank.

## Infusion 4 in the node scripts

The node scripts all use Infusion 4 (`"infusion": "4.6.0"`) and Kettle 2.3.0. About 47 files in `src/` require it.
Within the name assignment path (`assignBNames.js`, `assignEstablishment.js`, `src/iNaturalist/*`,
`src/utils/dataSource.js`, `src/dataProcessing/sqlite.js`, the CSV readers and writers, `src/Wikipedia/wikipedia.js`),
the Infusion features used are:

- **Components:** `fluid.defaults` grades and components, used to configure and compose the sources. Around 34
  definitions, with `distributeOptions` for the JWT headers and `disableCache`.
- **dataSource:** `fluid.dataSource` with `onRead.impl` / `onWrite.impl`, `fluid.dataSource.writable`,
  `encoding.none`, `kettle.dataSource.URL` for HTTP, and `fluid.inMemoryCachedSource`.
- **Two cross-cutting stages:**
  - `fluid.dataSource.rateLimiter` attaches `onRead.rateLimitBefore` / `onRead.rateLimitAfter` around `impl`;
  - `fluid.dataSource.retrying` overrides `get`.
- **Utilities:** `fluid.promise`, `fluid.resourceLoader` (opening the SQLite file), `fluid.module.resolvePath` /
  `fluid.require` (`%imerss-bioinfo` paths), and odds and ends such as `fluid.each`, `fluid.get`, `fluid.copy`,
  `fluid.censorKeys`, `fluid.filterKeys` and `fluid.stringTemplate`.

### The dataSource combinator architecture

`fluid.dataSource.get` fires the `onRead` transform pseudoevent with `fluid.promise.fireTransformEvent`. Each listener
receives `(previousValue, options)`, where `options.directModel` is the query. A rejection ends the chain. Listeners
are ordered by namespace and priority, so a grade can insert a stage relative to the distinguished `impl` stage
(`before:impl`, `after:impl`), or replace the stage by registering under the same namespace. This is how the rate
limiter wraps the HTTP source. Encoding is one more stage.

In our sources the combinator is used rather lightly:
- The cascade proper (in-memory cache → SQLite → live API → upgrade and write back) is not a chain of listeners. It is
  one imperative async function, `hortis.cachedApiSource.read`, registered as `onRead.impl`, which calls the three
  subcomponents' `get` in turn.
- The only genuine multi-stage chain is the rate limiter's before and after stages around the HTTP `impl`.
- Composition otherwise happens through component injection (`byIdSource: "{hortis.cachediNatTaxonById}"`) and option
  distribution.

### Infusion 6

Infusion 6 has no `fluid.dataSource`, `fireTransformEvent` or Kettle: none appears in `infusion-6/src`.

Its replacement for namespaced transform chains is the **composite `$effect`**: an array of listener records, each with
a `namespace` and a `priority` (`before:`/`after:`/`first`/`last`/numeric). The records run as a chain; `{$payload}`
passes each record's (resolved) result to the next; a record returning `undefined` passes its input on; and an
unavailable value stops the chain. Records merge across layers by namespace, so a stronger layer can displace `impl` or
insert a stage before it. That covers the ordering and overriding which the `onRead.impl` architecture provides (see
`fluid.expandCompositeEffectRecord`, `FluidIL.js` around line 2333).

It is not adequate for a dataSource as it stands, because the two have different invocation models:
- **One run at a time.** A composite effect is a single reactive cell per component member. It runs when its
  arguments' signals change, and a newer run supersedes an older one (the `generation` counter): a superseded run
  dispatches no further records.
- **Many concurrent calls.** A dataSource is called on demand, as `get(directModel)`, with many independent calls in
  flight at once. The rate limiter's queue exists precisely because hundreds of calls are outstanding together.
- **No query to pass.** There is no per-invocation argument corresponding to `directModel`, and no way to call the
  chain and receive its result as a promise.

Modelling each query as a component, or as a cell argument, would serialise the calls or discard all but the latest,
and would put every request through the reactive graph for no benefit.

To serve here, Infusion 6 would need a **composite `$method`**. That would use the same record syntax, namespace and
priority merging as the composite effect, but would be invoked like a method: `that.read(query)` runs the chain afresh
for that call, with `{$payload}` threaded through and the query available to every record, e.g. as `{0}`, and returns
a promise. All the ordering and layer-merging machinery appears to be reusable (`fluid.collectEffectRecords`,
`fluid.sortByPriority`, `fluid.makeFuncDispatcher`). The difference is a chain run per call, rather than one cell. This
is a framework question, not one for this repo.

### Recommendation: plain JavaScript for the name pipeline

For the service and the scripts which feed it, plain modern JavaScript looks preferable to either Infusion version:
- **The composition we use reduces to function wrappers.** These would be `withRateLimit(source, ms)`,
  `withRetry(source, policy)`, `cached(memory, sqlite, live, upgrade)` and `httpSource(urlTemplate)`, each taking and
  returning an object with `get(query)` (and `set`). Ordering by namespace and priority is not needed when the
  composition is written out at one site, and nothing here is extended by third-party grades.
- **Node now covers the rest.** It has `fetch` (replacing Kettle's URL dataSource) and `node:sqlite` (replacing the
  `sqlite`/`sqlite3` packages and `fluid.resourceLoader`). `papaparse` is already a dependency for CSV.
- **It suits Nix.** A small dependency-free ES module service packages easily with `buildNpmPackage` and runs under a
  NixOS module, with no `%imerss-bioinfo` module resolution or Infusion 4 global state.
- **Infusion 6 is better kept for the visualisations.** Its reactive model serves them well. Putting request/response
  data plumbing into it would mean the framework work above first.

The other scripts still on Infusion 4 (e.g. `marmalise.js`, `intersect.js`, `taxonomise.js`, `materialise.js`)
mostly use it for `fluid.defaults` configuration and small utilities. They can be ported the same way, one at a time.
Once nothing requires `infusion` 4.6.0 or `kettle`, both can be dropped from `package.json`.

### Order of the housekeeping

1. Write `src/lib/sources.js`: the plain-JS wrappers above, with the same caching and rate-limiting behaviour, and
   tests against a recorded response.
2. Port `taxonAPI.js`, `sqlite.js`, `wikipedia.js` and `assignBNames.js` onto it, together with the dump resolver
   (step 1 of the proposed work above).
3. Port `assignEstablishment.js` and `obsAPI.js`.
4. Port the remaining Infusion 4 scripts, or retire those no longer used. Then remove `infusion` and `kettle`.
