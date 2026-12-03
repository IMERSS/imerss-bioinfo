/* eslint-env node */

"use strict";

// Resolves taxon names to the iNaturalist taxonomy offline, from two dumps:
//   - iNaturalist's open data taxa table, https://inaturalist-open-data.s3.amazonaws.com/taxa.csv.gz (tab separated:
//     taxon_id, ancestry, rank_level, rank, name, active), which holds inactive taxa as well as active ones
//   - a Catalogue of Life release in ColDP form, e.g. the Extended Release GBIF uses as its backbone - its NameUsage.tsv,
//     in which a synonym's parentID is its accepted usage
// A name resolves, in order of preference, as
//   "inat-exact"            - an exact match to one active iNaturalist taxon of the phylum - where several bear the
//                             name, the one of the rank supplied, or else the most specific
//   "inat-hybrid-sign"      - an exact match once a hybrid sign is inserted, e.g. "Typha glauca" for "Typha × glauca"
//   "col-synonymy"          - via COL, whose cluster for the name (its accepted usage with all synonyms) holds the
//                             name of exactly one active iNaturalist taxon
//   "col-accepted-pref"     - as above where several match, preferring the one bearing COL's accepted name
//   "col-ancestor-collapse" - as above, taking the one which is an iNaturalist ancestor of all the others
//   "inat-ambiguous", "col-ambiguous", "unresolved" - no id, to be resolved through the iNaturalist API
// Matches via COL are suggestions which should be confirmed against iNaturalist - see
// notes/taxonomy-dumps-and-name-service.md, which reports this algorithm's trial in Python (scripts/taxonomy-dumps)
// Plain JavaScript with no Infusion dependency, as that note recommends for the name pipeline. Used by assignBNames.js.
//
// Run directly, it resolves the names of a CSV written by assignBNames.js and compares the result with the ids the
// API assigned:
//   node src/iNaturalist/dumpResolver.js --inatTaxa <taxa.csv> --col <NameUsage.tsv> --input <...-assigned.csv>
//       [--nameField scientificName] [--rankField taxonRank] [--phylum Tracheophyta] [-o <output.csv>]

const fs = require("fs");
const path = require("path");
const readline = require("readline");

const common = require("./taxonAPICommon.js");

const dumpResolver = {};

/**
 * Normalise a supplied name for lookup, as the API route does
 * @param {String} name - The name as supplied
 * @return {String} The sanitized name
 */
dumpResolver.sanitizeSpeciesName = common.sanitizeSpeciesName;

/**
 * Remove the connecting terms of a COL infraspecific name, e.g. "Rorippa islandica var. glabrata", giving the
 * trinomial form iNaturalist uses
 * @param {String} name - A COL scientific name
 * @return {String} The name without connecting terms
 */
dumpResolver.normaliseColName = function (name) {
    return name.replace(/ (subsp\.|var\.|f\.|forma|subvar\.|nothosubsp\.|nothovar\.) /g, " ");
};

/**
 * Key under which names are indexed, tolerant of the spacing of the hybrid sign
 * @param {String} name - A taxon name
 * @return {String} The key for the name
 */
dumpResolver.nameKey = function (name) {
    return name.replace(/× ?/g, "× ").replace(/ +/g, " ").trim();
};

/**
 * Whether a COL taxonomic status is one whose parentID is the accepted usage rather than the parent taxon
 * @param {String} status - The status, e.g. "accepted", "synonym", "ambiguous synonym", "misapplied"
 * @return {Boolean} `true` if the usage is a synonym
 */
dumpResolver.isSynonymStatus = function (status) {
    return status.includes("synonym") || status === "misapplied";
};

/**
 * Read a tab separated file line by line, without interpreting quotes, as these dumps are written
 * @param {String} file - Path of the file
 * @param {Function} onRow - Called with each row's fields as an array of strings, the header row excepted
 * @return {Promise} A promise resolving when the file has been read
 */
dumpResolver.readTSV = async function (file, onRow) {
    const lines = readline.createInterface({input: fs.createReadStream(file), crlfDelay: Infinity});
    let header = true;
    for await (const line of lines) {
        if (header) {
            header = false;
        } else if (line.length > 0) {
            onRow(line.split("\t"));
        }
    }
};

/**
 * Load the taxa of one phylum from iNaturalist's open data taxa table, together with the phylum's own ancestors, e.g.
 * Life and Plantae
 * @param {String} file - Path of the unpacked taxa.csv
 * @param {String} phylum - Name of the phylum, e.g. "Tracheophyta"
 * @return {Promise<Object>} A promise for the index `{phylum, phylumId, byId, byName}`, where `byId` maps a taxon id to
 * `{id, name, rank, rankLevel, active, ancestry, inPhylum}` with ancestry an array of the ids of its ancestors from the root, and
 * `byName` maps a name key to an array of those records of the phylum
 */
dumpResolver.loadINatTaxa = async function (file, phylum) {
    let phylumId, phylumAncestry;
    await dumpResolver.readTSV(file, function (row) {
        if (row[4] === phylum && row[3] === "phylum" && row[5] === "true") {
            phylumId = row[0];
            phylumAncestry = new Set(row[1].split("/"));
        }
    });
    if (phylumId === undefined) {
        throw new Error("Phylum " + phylum + " not found among active taxa of " + file);
    }
    const byId = new Map();
    const byName = new Map();
    await dumpResolver.readTSV(file, function (row) {
        const [id, ancestryString, rankLevel, rank, name, active] = row;
        const ancestry = ancestryString === "" ? [] : ancestryString.split("/");
        const inPhylum = id === phylumId || ancestry.includes(phylumId);
        if (inPhylum || phylumAncestry.has(id)) {
            const record = {id, name, rank, rankLevel: Number(rankLevel), active: active === "true", ancestry, inPhylum};
            byId.set(id, record);
            if (inPhylum) {
                const key = dumpResolver.nameKey(name);
                const existing = byName.get(key);
                if (existing) {
                    existing.push(record);
                } else {
                    byName.set(key, [record]);
                }
            }
        }
    });
    return {phylum, phylumId, byId, byName};
};

/**
 * Load the usages of one phylum, accepted and synonyms, from a COL ColDP NameUsage.tsv. The file is read twice: first
 * for the parents of accepted usages, from which membership of the phylum is decided, then for the usages themselves.
 * @param {String} file - Path of NameUsage.tsv, whose first six columns are ID, parentID, status, rank, scientificName,
 * authorship
 * @param {String} phylum - Name of the phylum, e.g. "Tracheophyta"
 * @return {Promise<Object>} A promise for the index `{byId, byName, synonymsOf}`, where `byId` maps a usage id to
 * `{id, name, status, rank, acceptedId}`, `byName` maps a name key to an array of usage ids and `synonymsOf` maps an
 * accepted id to the ids of its synonyms
 */
dumpResolver.loadCol = async function (file, phylum) {
    const parentOf = new Map();
    let phylumId;
    await dumpResolver.readTSV(file, function (row) {
        if (!dumpResolver.isSynonymStatus(row[2])) {
            parentOf.set(row[0], row[1]);
            if (row[4] === phylum && row[3] === "phylum") {
                phylumId = row[0];
            }
        }
    });
    if (phylumId === undefined) {
        throw new Error("Phylum " + phylum + " not found among accepted usages of " + file);
    }
    // Memoised membership of the phylum, filled in along each path walked up the tree
    const inPhylum = new Map([[phylumId, true]]);
    const isInPhylum = function (id) {
        const path = [];
        let current = id;
        while (current && !inPhylum.has(current) && parentOf.has(current)) {
            path.push(current);
            current = parentOf.get(current);
        }
        const result = inPhylum.get(current) ?? false;
        path.forEach(function (onPath) {
            inPhylum.set(onPath, result);
        });
        return result;
    };
    const byId = new Map();
    const byName = new Map();
    const synonymsOf = new Map();
    await dumpResolver.readTSV(file, function (row) {
        const [id, parentId, status, rank, name] = row;
        const synonym = dumpResolver.isSynonymStatus(status);
        const acceptedId = synonym ? parentId : id;
        if (isInPhylum(acceptedId)) {
            byId.set(id, {id, name, status, rank, acceptedId});
            const key = dumpResolver.nameKey(dumpResolver.normaliseColName(name));
            const existing = byName.get(key);
            if (existing) {
                existing.push(id);
            } else {
                byName.set(key, [id]);
            }
            if (synonym) {
                const synonyms = synonymsOf.get(acceptedId);
                if (synonyms) {
                    synonyms.push(id);
                } else {
                    synonymsOf.set(acceptedId, [id]);
                }
            }
        }
    });
    return {byId, byName, synonymsOf};
};

/**
 * Find the newest dumps in a directory of dumps, held in subdirectories named with their source and date
 * @param {String} dumpsDir - The directory, e.g. /mnt/e/data/taxonomy-dumps
 * @return {Object} Members `inatTaxa`, the path of the newest inat-opendata-taxa-<date>/taxa.csv, `col`, of the
 * newest col-xr-<date>/NameUsage.tsv, and `db`, of the database loaded from them by loadDumps.js, if there is one and
 * it was loaded from those files
 */
dumpResolver.findDumps = function (dumpsDir) {
    const newest = function (prefix, file) {
        const dirs = fs.readdirSync(dumpsDir).filter(dir => dir.startsWith(prefix) &&
            fs.existsSync(path.join(dumpsDir, dir, file))).sort();
        if (dirs.length === 0) {
            throw new Error("No directory " + prefix + "<date> holding " + file + " found in " + dumpsDir);
        }
        return path.join(dumpsDir, dirs[dirs.length - 1], file);
    };
    const togo = {
        inatTaxa: newest("inat-opendata-taxa-", "taxa.csv"),
        col: newest("col-xr-", "NameUsage.tsv")
    };
    const dbFile = path.join(dumpsDir, dumpResolver.dbFileName);
    if (fs.existsSync(dbFile)) {
        const meta = dumpResolver.readDbMeta(dbFile);
        if (meta.inatTaxa === path.resolve(togo.inatTaxa) && meta.col === path.resolve(togo.col)) {
            togo.db = dbFile;
        } else {
            console.log("Not using " + dbFile + ", which was loaded from " + meta.inatTaxa + " and " + meta.col +
                " rather than the newest dumps - rerun src/iNaturalist/loadDumps.js to reload it");
        }
    }
    return togo;
};

// The name of the database into which loadDumps.js loads the dumps, beside them
dumpResolver.dbFileName = "taxonomy-dumps.sqlite3";

/**
 * Read the record of the files from which a database of dumps was loaded
 * @param {String} dbFile - Path of the database written by loadDumps.js
 * @return {Object} The database's table "meta", as members `inatTaxa`, `col` and `loadedAt`
 */
dumpResolver.readDbMeta = function (dbFile) {
    const {DatabaseSync} = require("node:sqlite");
    const db = new DatabaseSync(dbFile, {readOnly: true});
    const togo = Object.fromEntries(db.prepare("SELECT key, value FROM meta").all().map(row => [row.key, row.value]));
    db.close();
    return togo;
};

// The most values a lazy map remembers, so that a long-running service's memory stays bounded
dumpResolver.lazyMapLimit = 10000;

/**
 * Make a Map remembering at most a number of entries, forgetting the least recently used first
 * @param {Number} limit - The most entries remembered
 * @return {Object} An object with methods `has`, `get` and `set` as those of a Map
 */
dumpResolver.boundedMap = function (limit) {
    const map = new Map();
    return {
        has: key => map.has(key),
        get: function (key) {
            const value = map.get(key);
            if (map.has(key)) {
                // Move the entry to the most recent end of the Map's insertion order
                map.delete(key);
                map.set(key, value);
            }
            return value;
        },
        set: function (key, value) {
            map.delete(key);
            map.set(key, value);
            if (map.size > limit) {
                map.delete(map.keys().next().value);
            }
        }
    };
};

/**
 * Make an object with the `get` and `has` methods of a Map, whose values are looked up on demand and remembered, up to
 * `dumpResolver.lazyMapLimit` of them
 * @param {Function} lookup - Called with a key, returning its value, or `undefined` if it has none
 * @param {Function} count - Returns the number of entries, as the Map's `size`
 * @return {Object} The map-like object
 */
dumpResolver.lazyMap = function (lookup, count) {
    const memo = dumpResolver.boundedMap(dumpResolver.lazyMapLimit);
    const get = function (key) {
        if (!memo.has(key)) {
            memo.set(key, lookup(key));
        }
        return memo.get(key);
    };
    return {
        get,
        has: key => get(key) !== undefined,
        get size() {
            return count();
        }
    };
};

/**
 * Open the indexes of one phylum in a database of dumps written by loadDumps.js. The indexes have the same shape as
 * those which `dumpResolver.loadINatTaxa` and `dumpResolver.loadCol` build in memory, but look up each entry on
 * demand - except that `inat.byId` holds every taxon, not only those of the phylum and its ancestors.
 * @param {String} dbFile - Path of the database
 * @param {String} phylum - Name of the phylum, e.g. "Tracheophyta"
 * @return {Object} Members `inat` and `col`, the indexes, and `close`, a function closing the database
 */
dumpResolver.openDb = function (dbFile, phylum) {
    const {DatabaseSync} = require("node:sqlite");
    const db = new DatabaseSync(dbFile, {readOnly: true});
    const phylumRow = db.prepare("SELECT id FROM inat_taxon WHERE name = ? AND rank = 'phylum' AND active = 1").get(phylum);
    if (!phylumRow) {
        throw new Error("Phylum " + phylum + " not found among active taxa of " + dbFile);
    }
    const toINatRecord = row => ({
        id: row.id,
        name: row.name,
        rank: row.rank,
        rankLevel: row.rank_level,
        active: row.active === 1,
        ancestry: row.ancestry === "" ? [] : row.ancestry.split("/"),
        inPhylum: row.phylum === phylum
    });
    const inatById = db.prepare("SELECT * FROM inat_taxon WHERE id = ?");
    const inatByName = db.prepare("SELECT * FROM inat_taxon WHERE name_key = ? AND phylum = ?");
    const inatCount = db.prepare("SELECT COUNT(*) AS count FROM inat_taxon WHERE phylum = ?");
    const colById = db.prepare("SELECT * FROM col_usage WHERE id = ? AND phylum = ?");
    const colByName = db.prepare("SELECT id FROM col_usage WHERE name_key = ? AND phylum = ?");
    const colSynonyms = db.prepare("SELECT id FROM col_usage WHERE accepted_id = ? AND phylum = ? AND id <> accepted_id");
    const colCount = db.prepare("SELECT COUNT(*) AS count FROM col_usage WHERE phylum = ?");
    const nonEmpty = rows => rows.length > 0 ? rows : undefined;
    const inat = {
        phylum,
        phylumId: phylumRow.id,
        byId: dumpResolver.lazyMap(function (id) {
            const row = inatById.get(id);
            return row ? toINatRecord(row) : undefined;
        }, () => inatCount.get(phylum).count),
        byName: dumpResolver.lazyMap(key => nonEmpty(inatByName.all(key, phylum).map(toINatRecord)), () => inatCount.get(phylum).count)
    };
    const col = {
        byId: dumpResolver.lazyMap(function (id) {
            const row = colById.get(id, phylum);
            return row ? {id: row.id, name: row.name, status: row.status, rank: row.rank, acceptedId: row.accepted_id} : undefined;
        }, () => colCount.get(phylum).count),
        byName: dumpResolver.lazyMap(key => nonEmpty(colByName.all(key, phylum).map(row => row.id)), () => colCount.get(phylum).count),
        synonymsOf: dumpResolver.lazyMap(id => nonEmpty(colSynonyms.all(id, phylum).map(row => row.id)), () => colCount.get(phylum).count)
    };
    return {inat, col, close: () => db.close()};
};

/**
 * Load both dumps for one phylum and return a resolver over them - from the database written by loadDumps.js if one is
 * given, otherwise by reading the dumps into memory
 * @param {Object} options - Holding `phylum`, the name of the phylum to which names are resolved, and either `db`, the
 * path of the database, or `inatTaxa`, the path of iNaturalist's taxa.csv, and `col`, the path of COL's NameUsage.tsv
 * @return {Promise<Object>} A promise for the resolver - see `dumpResolver.makeResolver`
 */
dumpResolver.load = async function (options) {
    let togo;
    if (options.db) {
        const opened = dumpResolver.openDb(options.db, options.phylum);
        togo = {...dumpResolver.makeResolver(opened.inat, opened.col), close: opened.close};
    } else {
        const [inat, col] = await Promise.all([
            dumpResolver.loadINatTaxa(options.inatTaxa, options.phylum),
            dumpResolver.loadCol(options.col, options.phylum)
        ]);
        togo = {...dumpResolver.makeResolver(inat, col), close: () => undefined};
    }
    return togo;
};

/**
 * Make a resolver over loaded dump indexes
 * @param {Object} inat - The iNaturalist index, as loaded by `dumpResolver.loadINatTaxa`
 * @param {Object} col - The COL index, as loaded by `dumpResolver.loadCol`
 * @return {Object} The resolver, holding the indexes as `inat` and `col` and a method `resolve(name, rank, unsanitized)` - see
 * `dumpResolver.resolve`
 */
dumpResolver.makeResolver = function (inat, col) {
    return {
        inat,
        col,
        resolve: function (name, rank, unsanitized) {
            return dumpResolver.resolve(inat, col, name, rank, unsanitized);
        }
    };
};

/**
 * Find the active iNaturalist taxa bearing a name. Where the name is borne by more than one, they are narrowed to those
 * of the rank supplied, if any are, and then, as iNaturalist's API prefers the most specific taxon, to those of the
 * lowest rank level, e.g. a species rather than the complex of the same name
 * @param {Object} inat - The iNaturalist index
 * @param {String} name - The name to look up
 * @param {String} [rank] - Optional rank used to choose between taxa bearing the same name
 * @return {Object[]} The matching taxon records
 */
dumpResolver.activeINat = function (inat, name, rank) {
    const all = inat.byName.get(dumpResolver.nameKey(name)) ?? [];
    const active = all.filter(record => record.active);
    let togo = active;
    if (active.length > 1 && rank) {
        const ofRank = active.filter(record => record.rank === rank);
        if (ofRank.length > 0) {
            togo = ofRank;
        }
    }
    if (togo.length > 1) {
        const lowest = Math.min(...togo.map(record => record.rankLevel));
        togo = togo.filter(record => record.rankLevel === lowest);
    }
    return togo;
};

/**
 * Find active iNaturalist taxa for a name exactly, or failing that, for a binomial lacking its hybrid sign, with the
 * sign inserted - e.g. "Typha glauca" for "Typha × glauca"
 * @param {Object} inat - The iNaturalist index
 * @param {String} name - The sanitized name
 * @param {String} [rank] - Optional rank used to choose between taxa bearing the same name
 * @return {Object} Members `records`, the matching taxon records, and `hybridSign`, `true` if they were found by
 * inserting the hybrid sign
 */
dumpResolver.activeINatOrHybrid = function (inat, name, rank) {
    const exact = dumpResolver.activeINat(inat, name, rank);
    const words = name.split(" ");
    const tryHybrid = exact.length === 0 && words.length === 2 && !name.includes("×");
    const hybrid = tryHybrid ? dumpResolver.activeINat(inat, words[0] + " × " + words[1], rank) : [];
    return hybrid.length > 0 ? {records: hybrid, hybridSign: true} : {records: exact, hybridSign: false};
};

/**
 * The outcome of resolving one name
 * @typedef {Object} DumpResolution
 * @property {String} method - How the name resolved - "inat-exact", "inat-hybrid-sign", "col-synonymy", "col-accepted-pref",
 * "col-ancestor-collapse", "inat-ambiguous", "col-ambiguous" or "unresolved"
 * @property {String} sanitized - The name after sanitizing, as looked up
 * @property {String} [id] - The iNaturalist taxon id, if resolved
 * @property {String} [iNaturalistTaxonName] - The iNaturalist taxon's name, if resolved
 * @property {String} [nameStatus] - "accepted" for an exact match, otherwise "unaccepted", as assignBNames.js
 * would assign
 * @property {Boolean} needsReview - `true` if the resolution was made via COL, and so should be confirmed against
 * iNaturalist
 * @property {String[]} candidates - For an ambiguous outcome, the ids of the competing iNaturalist taxa
 * @property {String} note - Whether the name is borne by an inactive iNaturalist taxon, and whether COL holds it
 */

/**
 * Resolve one name against the dumps
 * @param {Object} inat - The iNaturalist index
 * @param {Object} col - The COL index
 * @param {String} rawName - The name as supplied
 * @param {String} [rank] - Optional rank of the name as supplied
 * @param {Boolean} [unsanitized] - If `true`, the name is looked up as supplied, without sanitizing
 * @return {DumpResolution} The outcome
 */
dumpResolver.resolve = function (inat, col, rawName, rank, unsanitized) {
    const sanitized = unsanitized ? rawName : dumpResolver.sanitizeSpeciesName(rawName);
    const togo = {method: "unresolved", sanitized, needsReview: false, candidates: [], note: ""};
    const found = dumpResolver.activeINatOrHybrid(inat, sanitized, rank);
    const exact = found.records;
    if (exact.length === 1) {
        togo.method = found.hybridSign ? "inat-hybrid-sign" : "inat-exact";
        togo.id = exact[0].id;
    } else if (exact.length > 1) {
        togo.method = "inat-ambiguous";
        togo.candidates = exact.map(record => record.id);
    } else {
        const inactive = (inat.byName.get(dumpResolver.nameKey(sanitized)) ?? []).filter(record => !record.active);
        const usageIds = col.byName.get(dumpResolver.nameKey(sanitized)) ?? [];
        const acceptedIds = new Set(usageIds.map(id => col.byId.get(id).acceptedId).filter(id => col.byId.has(id)));
        const candidates = new Map();
        acceptedIds.forEach(function (acceptedId) {
            [acceptedId, ...(col.synonymsOf.get(acceptedId) ?? [])].forEach(function (memberId) {
                const memberName = dumpResolver.normaliseColName(col.byId.get(memberId).name);
                dumpResolver.activeINat(inat, memberName).forEach(function (record) {
                    candidates.set(record.id, record);
                });
            });
        });
        togo.note = (inactive.length > 0 ? "inactive-in-iNat " : "") + (usageIds.length > 0 ? "in-COL" : "not-in-COL");
        const records = [...candidates.values()];
        if (records.length === 1) {
            togo.method = "col-synonymy";
            togo.id = records[0].id;
        } else if (records.length > 1) {
            const acceptedNames = new Set([...acceptedIds].map(id =>
                dumpResolver.nameKey(dumpResolver.normaliseColName(col.byId.get(id).name))));
            const preferred = records.filter(record => acceptedNames.has(dumpResolver.nameKey(record.name)));
            const ancestor = records.find(record => records.every(other =>
                other === record || other.ancestry.includes(record.id)));
            if (preferred.length === 1) {
                togo.method = "col-accepted-pref";
                togo.id = preferred[0].id;
            } else if (ancestor) {
                togo.method = "col-ancestor-collapse";
                togo.id = ancestor.id;
            } else {
                togo.method = "col-ambiguous";
                togo.candidates = records.map(record => record.id).sort();
            }
        }
    }
    if (togo.id !== undefined) {
        togo.iNaturalistTaxonName = inat.byId.get(togo.id).name;
        togo.nameStatus = togo.method === "inat-exact" ? "accepted" : "unaccepted";
        togo.needsReview = !togo.method.startsWith("inat-");
    }
    return togo;
};

/**
 * Compare a dump resolution with the id assigned by assignBNames.js through the API
 * @param {DumpResolution} resolution - The dump resolution
 * @param {String} apiId - The id assigned through the API, empty or "0" if none was
 * @return {String} "same", "different", "dump-only", "api-only" or "neither"
 */
dumpResolver.agreement = function (resolution, apiId) {
    const api = apiId && apiId !== "0" ? apiId : "";
    const dump = resolution.id ?? "";
    let togo;
    if (dump && api) {
        togo = dump === api ? "same" : "different";
    } else if (dump) {
        togo = "dump-only";
    } else {
        togo = api ? "api-only" : "neither";
    }
    return togo;
};

/**
 * Resolve the names of a CSV written by assignBNames.js and write a comparison with the ids it assigned through the
 * API, printing a tally of outcomes
 * @param {Object} options - Holding `inatTaxa`, `col`, `phylum`, `input`, `output`, `nameField` and `rankField`
 * @return {Promise} A promise resolving when the comparison has been written
 */
dumpResolver.compareWithAssigned = async function (options) {
    // Required here, so that the resolver itself, as used by the taxon service, has no dependencies
    const Papa = require("papaparse");
    const loadStart = Date.now();
    const resolver = await dumpResolver.load(options);
    console.log("Loaded " + resolver.inat.byId.size + " iNaturalist taxa and " + resolver.col.byId.size +
        " COL usages of " + options.phylum + " in " + (Date.now() - loadStart) + "ms");
    const text = fs.readFileSync(options.input, "utf8").replace(/^\uFEFF/, "");
    const rows = Papa.parse(text, {header: true, skipEmptyLines: true}).data;
    const tally = new Map();
    const out = rows.map(function (row) {
        const rawName = row[options.nameField];
        const rank = row[options.rankField] || undefined;
        const resolution = resolver.resolve(rawName, rank);
        const apiId = row.iNaturalistTaxonId ?? "";
        const agree = dumpResolver.agreement(resolution, apiId);
        const key = [resolution.method, row.nameStatus ?? "", agree].join(" ");
        tally.set(key, (tally.get(key) ?? 0) + 1);
        return {
            name: rawName,
            sanitized: resolution.sanitized,
            rank: rank ?? "",
            method: resolution.method,
            dumpId: resolution.id ?? "",
            dumpName: resolution.iNaturalistTaxonName ?? "",
            apiId: agree === "api-only" || agree === "same" || agree === "different" ? apiId : "",
            apiName: resolver.inat.byId.get(apiId)?.name ?? "",
            apiStatus: row.nameStatus ?? "",
            agree,
            needsReview: resolution.needsReview,
            note: resolution.note + (resolution.candidates.length > 0 ? " " + resolution.candidates.join(";") : "")
        };
    });
    fs.writeFileSync(options.output, Papa.unparse(out) + "\n");
    console.log("Written " + out.length + " rows to " + options.output);
    [...tally.entries()].sort((a, b) => b[1] - a[1]).forEach(function ([key, count]) {
        console.log(count + " " + key);
    });
};

module.exports = dumpResolver;

if (require.main === module) {
    const minimist = require("minimist");
    const args = minimist(process.argv.slice(2), {string: ["inatTaxa", "col", "input", "o", "nameField", "rankField", "phylum"]});
    if (args.inatTaxa && args.col && args.input) {
        const input = args.input;
        dumpResolver.compareWithAssigned({
            inatTaxa: args.inatTaxa,
            col: args.col,
            input,
            output: args.o ?? input.replace(/\.csv$/, "") + "-dumpcompare.csv",
            phylum: args.phylum ?? "Tracheophyta",
            nameField: args.nameField ?? "scientificName",
            rankField: args.rankField ?? "taxonRank"
        }).catch(function (e) {
            console.log("Error resolving names: ", e);
            process.exitCode = 1;
        });
    } else {
        console.log("Usage: node src/iNaturalist/dumpResolver.js --inatTaxa <taxa.csv> --col <NameUsage.tsv> " +
            "--input <assigned.csv> [-o <output.csv>] [--nameField scientificName] [--rankField taxonRank] [--phylum Tracheophyta]");
    }
}
