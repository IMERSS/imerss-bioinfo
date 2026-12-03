/* eslint-env node */

"use strict";

// Assigns names to the iNaturalist taxonomy, and assembles the taxa table which the visualisations read for the taxa
// assigned - the core of assignBNames.js, apart from its reading and writing of files, so that the same logic can
// serve the planned taxon service (see notes/taxonomy-dumps-and-name-service.md).
//
// An assigner is made once and answers any number of calls. It opens the taxonomy dumps for each phylum when first
// asked for one, and keeps its API client, the taxon records it has found and the resolutions it has made between calls.
//
// A name is resolved first from the dumps, by dumpResolver.js. A name found exactly in iNaturalist's taxonomy, or found
// once a missing hybrid sign is inserted, is assigned with no request. Any other is looked up with iNaturalist's API,
// by iNatClient.js, whose answer prevails unless it is a fuzzy ("invalid") match or none and the dumps resolved the
// name via COL's synonymy. A cached answer is looked up again where the dump shows its taxon to have gone inactive or
// been renamed since. Ancestry and ranks are taken from the dump; common names and images from taxon documents,
// refetched where the dump shows the cached document to be out of date.

const common = require("./taxonAPICommon.js");
const dumpResolver = require("./dumpResolver.js");
const iNatClient = require("./iNatClient.js");

const nameAssigner = {};

// The most resolutions an assigner remembers between calls, so that a long-running service's memory stays bounded
nameAssigner.resolutionLimit = 20000;

// The most records of taxa from API documents an assigner remembers - without dumps, every taxon it meets is one, so that
// for a long-running service these are bounded too, and a record forgotten is read again from the cache
nameAssigner.recordLimit = 20000;

// The number of taxa whose details are gathered at once
nameAssigner.detailChunk = 1000;

/**
 * A query to be resolved
 * @typedef {Object} NameQuery
 * @property {String} name - The name, as it is to be looked up - already sanitized and swapped, if it is to be
 * @property {String} [phylum] - iNaturalist's name for the phylum to which the name belongs - a name without one cannot
 * be resolved
 * @property {String} [rank] - Optional rank of the name, used to choose between taxa bearing the same name
 */

/**
 * The outcome of resolving one query
 * @typedef {Object} NameResolution
 * @property {String} method - How the name was resolved - one of the methods of dumpResolver.js, "api" if by the API,
 * or "no-phylum"
 * @property {String} [id] - The iNaturalist taxon id, if the name was resolved to a taxon whose record is known
 * @property {String} [name] - The taxon's name
 * @property {String} [nameStatus] - "accepted", "unaccepted" or "invalid", as assignBNames.js assigns
 * @property {Object} [review] - For a name not found exactly in the dumps, the answers of both routes, for review -
 * members `queried`, `phylum`, `dumpMethod`, `dumpId`, `dumpName`, `dumpCandidates`, `apiId`, `apiName`, `apiStatus`,
 * `assignedId`, `assignedName` and `agree`
 */

/**
 * Make an assigner
 * @param {Object} options - Holding the dumps, as either `dumpsDb`, the path of a database written by loadDumps.js,
 * or `inatTaxa` and `col`, the paths of the dump files themselves, and optionally `offline`, `true` if no request is to
 * be made, and `client`, further options for iNatClient.js
 * @return {Promise<Object>} A promise for the assigner, holding methods `resolve`, `getRecord`, `lineage`,
 * `assignRanks`, `taxa` and `close`, and `stats`, holding `apiQueries` and the client's `requests`, `fetched` and
 * `cached`
 */
nameAssigner.make = async function (options) {
    const client = await iNatClient.make({...options.client, offline: !!options.offline});
    const resolvers = new Map();
    // Taxa newer than the dumps, from their API documents, or null where the API returned none
    const apiRecords = dumpResolver.boundedMap(nameAssigner.recordLimit);
    // Resolutions remembered between calls, up to nameAssigner.resolutionLimit of them
    const resolutions = dumpResolver.boundedMap(nameAssigner.resolutionLimit);
    // Resolutions under way, by query key, so that concurrent calls for the same query make one resolution between them
    const inProgress = new Map();
    const stats = {apiQueries: 0, client: client.stats};

    const getResolver = async function (phylum) {
        if (!resolvers.has(phylum)) {
            const loadStart = Date.now();
            resolvers.set(phylum, await dumpResolver.load({db: options.dumpsDb, inatTaxa: options.inatTaxa, col: options.col, phylum}));
            console.log((options.dumpsDb ? "Opened " + options.dumpsDb : "Loaded the dumps") + " for " + phylum + " in " +
                (Date.now() - loadStart) + "ms");
        }
        return resolvers.get(phylum);
    };

    const assigner = {stats, client};

    /**
     * Get the record of a taxon - from the dumps of any phylum opened, or from its API document if it is newer than
     * the dumps
     * @param {String} id - The taxon's id
     * @return {Object|undefined} The record, holding `id`, `name`, `rank`, `active` and `ancestry`, the ids of its
     * ancestors from the root, or `undefined` if none is known
     */
    assigner.getRecord = function (id) {
        let togo = apiRecords.get(id) ?? undefined;
        for (const resolver of resolvers.values()) {
            togo = togo ?? resolver.inat.byId.get(id);
        }
        return togo;
    };

    /**
     * Ensure that records are known for taxa and all their ancestors, fetching the documents of any not in the dumps
     * @param {String[]} ids - The taxa's ids
     * @param {Function} [onFetch] - Called after each batch of documents is fetched from the API
     * @return {Promise} A promise which resolves once the records are known, or have been found not to exist
     */
    assigner.ensureRecords = async function (ids, onFetch) {
        let missing = [...new Set(ids)].filter(id => !assigner.getRecord(id) && !apiRecords.has(id));
        while (missing.length > 0) {
            const docs = await client.getTaxonDocs(missing, undefined, doc => ({
                name: doc.name, rank: doc.rank, is_active: doc.is_active, ancestry: doc.ancestry
            }), onFetch);
            const ancestors = [];
            docs.forEach(function (doc, id) {
                if (doc) {
                    const ancestry = doc.ancestry ? doc.ancestry.split("/") : [];
                    apiRecords.set(id, {id, name: doc.name, rank: doc.rank, active: doc.is_active !== false, ancestry});
                    ancestors.push(...ancestry);
                } else {
                    // Record the absence so that the id is not sought again
                    apiRecords.set(id, null);
                }
            });
            missing = [...new Set(ancestors)].filter(id => !assigner.getRecord(id) && !apiRecords.has(id));
        }
    };

    /**
     * Determine whether a taxon belongs to a phylum
     * @param {Object} resolver - The dump resolver of the phylum
     * @param {String} id - The taxon's id
     * @return {Promise<Boolean>} A promise for `true` if the taxon is the phylum or one of its descendants
     */
    const phylumCheck = async function (resolver, id) {
        await assigner.ensureRecords([id]);
        const record = assigner.getRecord(id);
        const phylumId = resolver.inat.phylumId;
        return !!record && (record.id === phylumId || record.ancestry.includes(phylumId));
    };

    /**
     * Resolve one query which is not already resolved
     * @param {NameQuery} query - The query
     * @return {Promise<NameResolution>} A promise for its resolution
     */
    const resolveOne = async function (query) {
        let resolution;
        if (query.phylum) {
            const resolver = await getResolver(query.phylum);
            const dump = resolver.resolve(query.name, query.rank, true);
            const dumpName = dump.iNaturalistTaxonName ?? "";
            if (dump.method === "inat-exact" || dump.method === "inat-hybrid-sign") {
                resolution = {id: dump.id, name: dumpName, nameStatus: dump.nameStatus, method: dump.method};
            } else {
                ++stats.apiQueries;
                if (stats.apiQueries % 20 === 0) {
                    console.log("Looked up " + stats.apiQueries + " names with the API");
                }
                const check = id => phylumCheck(resolver, id);
                let api = await client.getNameDoc(query, check);
                // A cached answer is out of date if the dump shows its taxon to have gone inactive or been renamed
                const answered = api ? resolver.inat.byId.get(String(api.id)) : undefined;
                if (answered && (!answered.active || answered.name !== api.name) && !client.options.offline) {
                    console.log("Cached answer " + api.name + " for " + query.name + " is out of date - looking it up again");
                    api = await client.getNameDoc(query, check, true);
                }
                const apiUsable = !!api?.phylumMatch;
                const apiId = apiUsable ? String(api.id) : "";
                if (apiUsable && api.nameStatus !== "invalid") {
                    resolution = {id: apiId, name: api.name, nameStatus: api.nameStatus, method: "api"};
                } else if (dump.id) {
                    resolution = {id: dump.id, name: dumpName, nameStatus: "unaccepted", method: dump.method};
                } else if (apiUsable) {
                    resolution = {id: apiId, name: api.name, nameStatus: api.nameStatus, method: "api"};
                } else {
                    resolution = {method: dump.method};
                }
                // Every name not found exactly is listed for review, with the answers of both routes
                resolution.review = {
                    queried: query.name,
                    phylum: query.phylum,
                    dumpMethod: dump.method,
                    dumpId: dump.id ?? "",
                    dumpName,
                    dumpCandidates: dump.candidates.join(";"),
                    apiId: api ? String(api.id) : "",
                    apiName: api?.name ?? "",
                    apiStatus: api ? (api.phylumMatch ? api.nameStatus : "wrong phylum") : (client.options.offline ? "offline" : "none"),
                    assignedId: resolution.id ?? "",
                    assignedName: resolution.name ?? "",
                    agree: dump.id && api ? String(dump.id === apiId) : ""
                };
            }
        } else {
            console.log("No phylum given for name " + query.name + " - cannot assign it");
            resolution = {method: "no-phylum"};
        }
        return resolution;
    };

    /**
     * Classify a query by the work its resolution will take, without resolving it - for estimating how long a queue
     * of queries will take
     * @param {NameQuery} query - The query
     * @return {Promise<String>} A promise for "remembered" if the assigner already holds its resolution, "dump" if it
     * will be resolved from the dumps alone, "no-phylum" if it cannot be resolved, or else "api", if it will be looked
     * up with the API - which may yet be answered from the cache
     */
    assigner.classify = async function (query) {
        let togo;
        if (resolutions.has(common.nameQueryKey(query))) {
            togo = "remembered";
        } else if (query.phylum) {
            const resolver = await getResolver(query.phylum);
            const method = resolver.resolve(query.name, query.rank, true).method;
            togo = method === "inat-exact" || method === "inat-hybrid-sign" ? "dump" : "api";
        } else {
            togo = "no-phylum";
        }
        return togo;
    };

    /**
     * Read the record of the files from which the assigner's database of dumps was loaded
     * @return {Object|undefined} The database's table "meta", or `undefined` if the dumps are read from their files
     */
    assigner.dumpsMeta = function () {
        return options.dumpsDb ? dumpResolver.readDbMeta(options.dumpsDb) : undefined;
    };

    /**
     * Resolve queries, each distinct query once - and once only between concurrent calls, ensuring that the record of each taxon assigned, and of its
     * ancestors, is known. A resolution whose taxon proves to have no record is returned without an id.
     * @param {NameQuery[]} queries - The queries
     * @return {Promise<NameResolution[]>} A promise for the resolution of each query, in the order of the queries
     */
    assigner.resolve = async function (queries) {
        // This call's resolutions, which are kept even if older ones are forgotten
        const thisCall = new Map();
        const fresh = [];
        for (const query of queries) {
            const key = common.nameQueryKey(query);
            if (!thisCall.has(key)) {
                let resolution = resolutions.get(key);
                if (!resolution) {
                    // Coalesce concurrent calls for the same query - a later caller awaits the resolution in progress
                    let pending = inProgress.get(key);
                    if (pending) {
                        resolution = await pending;
                    } else {
                        pending = resolveOne(query);
                        inProgress.set(key, pending);
                        try {
                            resolution = await pending;
                        } finally {
                            inProgress.delete(key);
                        }
                        resolutions.set(key, resolution);
                        fresh.push(resolution);
                    }
                }
                thisCall.set(key, resolution);
            }
        }
        await assigner.ensureRecords(fresh.map(resolution => resolution.id).filter(id => id));
        fresh.forEach(function (resolution) {
            if (resolution.id && !assigner.getRecord(resolution.id)) {
                console.log("No record found for taxon " + resolution.id + " " + resolution.name);
                delete resolution.id;
            }
        });
        return queries.map(query => thisCall.get(common.nameQueryKey(query)));
    };

    /**
     * Return a taxon and its ancestors, nearest first
     * @param {String} id - The taxon's id
     * @return {Object[]} The records of the taxon and its ancestors, or an empty array if the taxon is not known
     */
    assigner.lineage = function (id) {
        const record = assigner.getRecord(id);
        return record ? [record, ...[...record.ancestry].reverse().map(assigner.getRecord).filter(ancestor => ancestor)] : [];
    };

    /**
     * Assign the ranks of a taxon's lineage into a structure - see `common.assignRanks`
     * @param {String} id - The taxon's id
     * @param {Object} rankTarget - The structure to receive the ranks
     * @param {String[]} [fields] - [optional] Uncapitalised ranks to be assigned
     * @param {String} [scientificName] - [optional] The name as supplied, for logging
     * @return {Object} The structure `rankTarget` with ranks filled in
     */
    assigner.assignRanks = function (id, rankTarget, fields, scientificName) {
        return common.assignRanks(assigner.lineage(id), rankTarget, fields, scientificName);
    };

    /**
     * Assemble the taxa table for a set of taxa - each taxon, with every ancestor of a rank in `common.storeRanks`, each
     * with its nearest such ancestor as its parent, its name and rank from the dumps, and its common name and image
     * from its taxon document. The rows are sorted from the root downwards.
     * @param {String[]} ids - The ids of the taxa, whose records must be known
     * @return {Promise<Object[]>} A promise for the rows, each holding `id`, `parentId`, and the fields of
     * `common.newRecordTransform` - `iNaturalistTaxonName`, `commonName`, `rank` and `iNaturalistTaxonImage`
     */
    assigner.taxa = async function (ids) {
        // Keyed by taxon id, whose integer keys order the rows before they are sorted by depth
        const taxa = {};
        const storeTaxon = function (id, inSummary) {
            if (!taxa[id]) {
                const ancestry = assigner.lineage(id);
                const parent = ancestry.find((ancestor, i) => i > 0 && common.storeRanks.includes(ancestor.rank));
                if (inSummary) {
                    ancestry.forEach(function (ancestor) {
                        if (common.storeRanks.includes(ancestor.rank)) {
                            storeTaxon(ancestor.id, false);
                        }
                    });
                }
                if (parent || id === common.lifeId) {
                    taxa[id] = {id, depth: ancestry.length, parentId: parent?.id};
                } else {
                    console.log("Cannot find parent taxon for taxon " + id + " " + (ancestry[0]?.name ?? ""));
                }
            }
        };
        ids.forEach(id => storeTaxon(id, true));
        const taxonIds = Object.keys(taxa);
        // Common names and images from taxon documents, refetched where the dump shows them out of date
        const docs = await client.getTaxonDocs(taxonIds, function (doc) {
            const record = assigner.getRecord(String(doc.id));
            return !record || (doc.name === record.name && (doc.is_active !== false) === record.active);
        });
        taxonIds.forEach(function (id) {
            const record = assigner.getRecord(id);
            common.addTaxonInfo(common.newRecordTransform, taxa[id], {...docs.get(id), name: record.name, rank: record.rank});
        });
        const rows = Object.values(taxa).sort((a, b) => a.depth - b.depth);
        rows.forEach(row => delete row.depth);
        return rows;
    };

    /**
     * Open the dumps of some phylum, if the assigner has dumps and none is open - the iNaturalist taxa of any phylum
     * are found through any phylum's dumps, so that records come from the dumps rather than the API
     * @param {String} [phylum] - A phylum to open, if it is known to the dumps
     * @return {Promise} A promise which resolves once some phylum's dumps are open, if they can be
     */
    const ensureSomeResolver = async function (phylum) {
        if (resolvers.size === 0 && (options.dumpsDb || options.inatTaxa)) {
            try {
                await getResolver(phylum ?? "Tracheophyta");
            } catch (e) {
                await getResolver("Tracheophyta");
            }
        }
    };

    /**
     * Look up a name with the API alone, for a client which has resolved it against its own dumps. Whether an answer
     * belongs to the query's phylum is judged from the answer's lineage, from the dumps where the assigner has them,
     * else from taxon documents. Concurrent lookups of the same query are coalesced.
     * @param {NameQuery} query - The query, already sanitized, with iNaturalist's phylum
     * @param {Boolean} [refresh] - If `true`, the API is asked again whatever the cache holds
     * @return {Promise<Object|undefined>} A promise for the answer, holding `id`, `name`, `nameStatus` and
     * `phylumMatch`, or `undefined` if the API found nothing
     */
    assigner.lookupName = async function (query, refresh) {
        const key = "lookup|" + common.nameQueryKey(query) + (refresh ? "|refresh" : "");
        let pending = inProgress.get(key);
        if (!pending) {
            pending = (async function () {
                await ensureSomeResolver(query.phylum);
                ++stats.apiQueries;
                const check = async function (id) {
                    await assigner.ensureRecords([id]);
                    return assigner.lineage(id).some(record => record.rank === "phylum" && record.name === query.phylum);
                };
                return client.getNameDoc(query, check, !!refresh);
            })();
            inProgress.set(key, pending);
            pending.finally(() => inProgress.delete(key)).catch(() => undefined);
        }
        return pending;
    };

    /**
     * Count the requests to iNaturalist that `assigner.details` would make for taxa, at most - for estimating how long
     * a job will take
     * @param {String[]} ids - The taxa's ids
     * @return {Number} The number of batches of documents to fetch
     */
    assigner.detailRequests = function (ids) {
        return Math.ceil(client.uncachedCount(ids) / client.options.batchSize);
    };

    /**
     * Get the details of taxa that a client's taxa table needs - each taxon's name, rank, active state and ancestry,
     * from the dumps where the assigner has them, and its common name and image, from its document
     * @param {String[]} ids - The taxa's ids
     * @param {Function} [onFetch] - Called after each batch of documents is fetched from the API
     * @return {Promise<Object[]>} A promise for the details of each taxon known, holding `id`, `name`, `rank`,
     * `active`, `ancestry` (ids from the root, separated by "/"), `commonName` and `iNaturalistTaxonImage`
     */
    assigner.details = async function (ids, onFetch) {
        await ensureSomeResolver();
        const distinct = [...new Set(ids.map(String))];
        const togo = [];
        // In chunks, well within the records remembered, so that none is forgotten before it is read
        for (let i = 0; i < distinct.length; i += nameAssigner.detailChunk) {
            const chunk = distinct.slice(i, i + nameAssigner.detailChunk);
            await assigner.ensureRecords(chunk, onFetch);
            const records = new Map(chunk.map(id => [id, assigner.getRecord(id)]).filter(([, record]) => record));
            const docs = await client.getTaxonDocs([...records.keys()], function (doc) {
                const record = records.get(String(doc.id));
                return !record || (doc.name === record.name && (doc.is_active !== false) === record.active);
            }, doc => ({
                preferred_common_name: doc.preferred_common_name,
                default_photo: {medium_url: common.getPath(doc, "default_photo.medium_url")}
            }), onFetch);
            records.forEach(function (record, id) {
                const doc = docs.get(id);
                togo.push({
                    id,
                    name: record.name,
                    rank: record.rank,
                    active: record.active,
                    ancestry: record.ancestry.join("/"),
                    commonName: doc?.preferred_common_name ?? null,
                    iNaturalistTaxonImage: common.getPath(doc, "default_photo.medium_url") ?? null
                });
            });
        }
        return togo;
    };

    /**
     * Close the assigner's API cache and dumps
     * @return {Promise} A promise which resolves once all are closed
     */
    assigner.close = async function () {
        await client.close();
        resolvers.forEach(resolver => resolver.close());
    };

    return assigner;
};

module.exports = nameAssigner;
