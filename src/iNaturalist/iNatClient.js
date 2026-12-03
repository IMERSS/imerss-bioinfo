/* eslint-env node */

"use strict";

// A client for iNaturalist's taxa API in plain JavaScript, with no Infusion and no dependencies beyond Node itself, for
// nameAssigner.js. It shares the SQLite cache of taxonAPI.js - the tables iNatTaxaId (taxon documents by id) and
// iNatTaxaName (name queries) of data/iNaturalist/taxa.db/taxa.sqlite3, with the same keys and zlib-coded JSON
// documents - so that either route reads what the other has fetched. Requests are made no more than once each 2 seconds, as by hortis.iNatAPILimiter, and
// are retried with exponential backoff on failure.
//
// Taxon documents are fetched up to 30 at once from https://api.inaturalist.org/v1/taxa/<id,id,...>, which returns the
// same document for each as the single id form which taxonAPI.js requests. As there, each new document with a
// wikipedia_url is given a wikipedia_summary fetched from Wikipedia.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const {DatabaseSync} = require("node:sqlite");

const common = require("./taxonAPICommon.js");

const iNatClient = {};

iNatClient.defaults = Object.freeze({
    // The cache shared with taxonAPI.js - see hortis.iNatTaxonSource
    dbFile: path.resolve(__dirname, "../../data/iNaturalist/taxa.db/taxa.sqlite3"),
    apiBase: "https://api.inaturalist.org/v1/taxa",
    wikipediaBase: "https://en.wikipedia.org/w/api.php?action=query&exchars=450&prop=extracts&redirects&format=json&titles=",
    // The least interval between requests to iNaturalist, in milliseconds
    rateLimit: 2000,
    // The least interval between requests to Wikipedia, in milliseconds
    wikipediaRateLimit: 200,
    // The number of taxa fetched in one request
    batchSize: 30,
    // A cached document older than this is fetched again - about the interval at which iNaturalist's open data taxa table
    // and the Catalogue of Life are released. Between releases, a document the dump shows to be out of date is fetched
    // again whatever its age - see nameAssigner.js
    refreshInDays: 28,
    // Entries of the request log older than this are deleted
    requestLogDays: 90,
    retry: {
        attempts: 6,
        initialDelay: 5000 // doubled after each failed attempt
    },
    userAgent: "imerss-bioinfo assignBNames.js",
    wikipediaUserAgent: "IMERSSBot/1.0 (https://imerss.org;amb26wiki@ponder.org.uk)",
    // If true, no request is made, and every cached document is used however old
    offline: false,
    // If true, new taxon documents are given a wikipedia_summary
    wikipedia: true
});

iNatClient.createStrings = [
    "CREATE TABLE IF NOT EXISTS iNatTaxaId (id INTEGER PRIMARY KEY, fetched_at TEXT, doc BLOB)",
    "CREATE TABLE IF NOT EXISTS iNatTaxaName (name TEXT PRIMARY KEY, fetched_at TEXT, doc BLOB)",
    // One row for each request made, of kind "autocomplete", "taxa" or "wikipedia", with its HTTP status, or 0 if it
    // failed without one
    "CREATE TABLE IF NOT EXISTS iNatRequestLog (at TEXT, kind TEXT, status INTEGER)",
    "CREATE INDEX IF NOT EXISTS iNatRequestLog_at ON iNatRequestLog (at)"
];

// The cache's tables of documents, by the name under which their ages are reported
iNatClient.cacheTables = Object.freeze({
    taxa: "iNatTaxaId",
    names: "iNatTaxaName"
});

iNatClient.DAY_IN_MS = 24 * 60 * 60 * 1000;

/**
 * Encode a document for storage, as the "zlib" codec of src/dataProcessing/sqlite.js does - Node's zlib and pako
 * both write and read the zlib format of RFC 1950
 * @param {any} doc - The document
 * @return {Buffer|undefined} The deflated JSON of the document, or `undefined` if there is none
 */
iNatClient.encode = function (doc) {
    const string = JSON.stringify(doc);
    return string === undefined ? undefined : zlib.deflateSync(string);
};

/**
 * Decode a stored document, as the "zlib" codec of src/dataProcessing/sqlite.js does
 * @param {Uint8Array} [buffer] - The stored document
 * @return {any} The document, or `undefined` if none was stored
 */
iNatClient.decode = function (buffer) {
    return buffer ? JSON.parse(zlib.inflateSync(buffer).toString("utf8")) : undefined;
};

/**
 * Wait for an interval
 * @param {Number} ms - The interval, in milliseconds
 * @return {Promise} A promise which resolves once it has passed
 */
iNatClient.delay = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Make a limiter which spaces the calls it is given by at least an interval, running them one at a time in the order
 * given
 * @param {Number} interval - The least interval between the starts of successive calls, in milliseconds
 * @return {Function} A function accepting an async function, which it runs in turn, returning a promise for its result.
 * Its member `queued` counts the calls given to it which have not yet finished.
 */
iNatClient.makeRateLimiter = function (interval) {
    let last = 0;
    let tail = Promise.resolve();
    const limiter = function (task) {
        ++limiter.queued;
        const run = async function () {
            const wait = last + interval - Date.now();
            if (wait > 0) {
                await iNatClient.delay(wait);
            }
            last = Date.now();
            return task();
        };
        const togo = tail.then(run, run);
        tail = togo.catch(() => undefined);
        togo.then(() => --limiter.queued, () => --limiter.queued);
        return togo;
    };
    limiter.queued = 0;
    return limiter;
};

/**
 * Make a client for iNaturalist's taxa API, opening its cache
 * @param {Object} [options] - Options overriding `iNatClient.defaults`
 * @return {Promise<Object>} A promise for the client, holding methods `getNameDoc`, `getTaxonDocs`, `requestCounts`,
 * `cacheAges`, `queued` and `close`, and `stats`, counting `requests` made and documents `fetched` and `cached`
 */
iNatClient.make = async function (options) {
    const o = {...iNatClient.defaults, ...options};
    fs.mkdirSync(path.dirname(o.dbFile), {recursive: true});
    const db = new DatabaseSync(o.dbFile);
    // Wait rather than fail if another process, e.g. assignEstablishment.js, holds the cache for a moment
    db.exec("PRAGMA busy_timeout = 10000");
    iNatClient.createStrings.forEach(createString => db.exec(createString));
    const nameRead = db.prepare("SELECT name, fetched_at, doc FROM iNatTaxaName WHERE name = ?");
    const nameWrite = db.prepare("INSERT OR REPLACE INTO iNatTaxaName (name, fetched_at, doc) VALUES (?, ?, ?)");
    const idRead = db.prepare("SELECT id, fetched_at, doc FROM iNatTaxaId WHERE id = ?");
    const idWrite = db.prepare("INSERT OR REPLACE INTO iNatTaxaId (id, fetched_at, doc) VALUES (?, ?, ?)");
    const logWrite = db.prepare("INSERT INTO iNatRequestLog (at, kind, status) VALUES (?, ?, ?)");
    db.prepare("DELETE FROM iNatRequestLog WHERE at < ?").run(new Date(Date.now() - o.requestLogDays * iNatClient.DAY_IN_MS).toISOString());
    const limit = iNatClient.makeRateLimiter(o.rateLimit);
    const wikipediaLimit = iNatClient.makeRateLimiter(o.wikipediaRateLimit);
    const stats = {requests: 0, fetched: 0, cached: 0};

    const isFresh = function (row) {
        return o.offline || Date.now() - Date.parse(row.fetched_at) < o.refreshInDays * iNatClient.DAY_IN_MS;
    };

    const getJSON = async function (url, limiter, userAgent, kind) {
        let delay = o.retry.initialDelay;
        let result, lastError;
        let succeeded = false;
        for (let attempt = 1; attempt <= o.retry.attempts && !succeeded; ++attempt) {
            try {
                result = await limiter(async function () {
                    console.log("GET " + url);
                    ++stats.requests;
                    let response;
                    try {
                        response = await fetch(url, {headers: {"User-Agent": userAgent, "Accept": "application/json"}});
                    } finally {
                        logWrite.run(new Date().toISOString(), kind, response ? response.status : 0);
                    }
                    if (!response.ok) {
                        throw new Error("Request " + url + " failed with status " + response.status);
                    }
                    return response.json();
                });
                succeeded = true;
            } catch (e) {
                lastError = e;
                if (attempt < o.retry.attempts) {
                    console.log("Got API error on attempt " + attempt + " of " + o.retry.attempts + ", retrying in " + delay + "ms: ", e.message);
                    await iNatClient.delay(delay);
                    delay *= 2;
                } else {
                    console.log("Got API error on final attempt " + attempt + ", giving up: ", e.message);
                }
            }
        }
        if (succeeded) {
            return result;
        } else {
            throw lastError;
        }
    };

    const wikipediaSummary = async function (wikipediaUrl) {
        const title = wikipediaUrl.substring(wikipediaUrl.indexOf("wiki/") + 5);
        let togo;
        try {
            const response = await getJSON(o.wikipediaBase + title, wikipediaLimit, o.wikipediaUserAgent, "wikipedia");
            const pages = response.query.pages;
            const extract = pages[Object.keys(pages)[0]]?.extract;
            // Trim the extract at its first heading, as hortis.wikipediaExtracts.trimPage does
            togo = extract === undefined ? undefined : extract.substring(0, extract.indexOf("<h2") === -1 ? extract.length : extract.indexOf("<h2"));
        } catch (e) {
            console.log("Error fetching Wikipedia extract", e.message);
            togo = "Error";
        }
        return togo;
    };

    const client = {stats, options: o};

    /**
     * Look up a name with iNaturalist's autocomplete API, choosing the best result as taxonAPI.js does, from the
     * cache if a fresh answer is held there
     * @param {Object} query - The query, holding `name`, and optionally `phylum` and `rank`
     * @param {Function} phylumCheck - Called with a result's id where its phylum is to be checked, returning a
     * promise for `true` if the taxon is of the query's phylum
     * @param {Boolean} [refresh] - If `true`, any cached answer is disregarded, unless the client is offline
     * @return {Promise<Object|undefined>} A promise for the document for the best result - see
     * `common.nameQueryDoc` - or `undefined` if there was none, or none is cached and the client is offline
     */
    client.getNameDoc = async function (query, phylumCheck, refresh) {
        const key = common.nameQueryKey(query);
        const cached = nameRead.get(key);
        let togo;
        if (cached && cached.doc && isFresh(cached) && (o.offline || !refresh)) {
            ++stats.cached;
            togo = iNatClient.decode(cached.doc);
        } else if (!o.offline) {
            const live = await getJSON(o.apiBase + "/autocomplete?q=" + encodeURIComponent(query.name), limit, o.userAgent, "autocomplete");
            ++stats.fetched;
            if (live && live.results.length > 0) {
                for (const result of live.results) {
                    let score = common.nameMatchScore(result, query);
                    if (common.shouldCheckPhylum(score, result, query) && await phylumCheck(String(result.id))) {
                        score |= common.scoreBits.phylum;
                    }
                    result.$score = score;
                }
                const sorted = live.results.sort((a, b) => b.$score - a.$score);
                const record = sorted[0];
                if (common.topScoreRun(sorted) > 0) {
                    record.$ambiguous = sorted[1];
                    console.log("!*!*!*!* Warning - ambiguous name search for ", query.name, " - record ", sorted[1].name, sorted[1].id, " matches equally well");
                }
                togo = common.nameQueryDoc(record, query);
                nameWrite.run(key, new Date().toISOString(), iNatClient.encode(togo));
            }
        }
        return togo;
    };

    /**
     * Get the documents of taxa, from the cache where a fresh and current one is held there, otherwise from the API,
     * in batches, caching each
     * @param {String[]} ids - The ids of the taxa
     * @param {Function} [isCurrent] - Called with a cached document, returning `false` if it is out of date, e.g. its
     * name no longer agrees with the taxonomy dump - such a document is fetched again unless the client is offline
     * @param {Function} [project] - Called with each document, returning what of it is to be returned - documents are
     * large, up to 60 kB of JSON with their listings and photos, so a caller wanting many keeps only what it needs
     * @param {Function} [onFetch] - Called after each batch of documents is fetched from the API, e.g. to count down a
     * job's remaining requests
     * @return {Promise<Map<String, Object>>} A promise for a map of each id to its document, or what `project` kept of
     * it, or to `undefined` if there is none
     */
    client.getTaxonDocs = async function (ids, isCurrent, project, onFetch) {
        const keep = project ?? (doc => doc);
        const togo = new Map();
        const toFetch = [];
        for (const id of new Set(ids)) {
            const cached = idRead.get(Number(id));
            const doc = cached ? iNatClient.decode(cached.doc) : undefined;
            if (doc && isFresh(cached) && (o.offline || !isCurrent || isCurrent(doc))) {
                ++stats.cached;
                togo.set(id, doc === undefined ? undefined : keep(doc));
            } else if (o.offline) {
                togo.set(id, doc === undefined ? undefined : keep(doc));
            } else {
                toFetch.push(id);
            }
        }
        for (let i = 0; i < toFetch.length; i += o.batchSize) {
            const batch = toFetch.slice(i, i + o.batchSize);
            const live = await getJSON(o.apiBase + "/" + batch.join(","), limit, o.userAgent, "taxa");
            onFetch?.();
            const byId = new Map(live.results.map(result => [String(result.id), result]));
            for (const id of batch) {
                const result = byId.get(id);
                let doc;
                if (result) {
                    const {ancestors, ...censored} = result; // eslint-disable-line no-unused-vars
                    doc = censored;
                    if (o.wikipedia && doc.wikipedia_url) {
                        doc.wikipedia_summary = await wikipediaSummary(doc.wikipedia_url);
                    }
                    idWrite.run(Number(id), new Date().toISOString(), iNatClient.encode(doc));
                    ++stats.fetched;
                } else {
                    console.log("No taxon returned for id " + id);
                }
                togo.set(id, doc === undefined ? undefined : keep(doc));
            }
        }
        return togo;
    };

    /**
     * Count the taxa whose documents are not held fresh in the cache, and so would be fetched - for estimating how long
     * fetching documents will take
     * @param {String[]} ids - The ids of the taxa
     * @return {Number} The number of distinct ids without a fresh cached document
     */
    client.uncachedCount = function (ids) {
        let count = 0;
        for (const id of new Set(ids)) {
            const cached = idRead.get(Number(id));
            if (!cached || !isFresh(cached)) {
                ++count;
            }
        }
        return count;
    };

    /**
     * Count the requests made in each of the last days, by kind
     * @param {Number} days - The number of days, counting today
     * @return {Object[]} One row for each day and kind on which requests were made, holding `day` as "YYYY-MM-DD" (UTC),
     * `kind`, `count` and `failed`, the number which failed or did not return status 200
     */
    client.requestCounts = function (days) {
        const since = new Date(Date.now() - (days - 1) * iNatClient.DAY_IN_MS).toISOString().substring(0, 10);
        return db.prepare("SELECT substr(at, 1, 10) AS day, kind, COUNT(*) AS count, SUM(status <> 200) AS failed " +
            "FROM iNatRequestLog WHERE at >= ? GROUP BY day, kind ORDER BY day").all(since);
    };

    /**
     * Count the documents of each table of the cache by their age
     * @return {Object} Map of each name of `iNatClient.cacheTables` to an array of rows holding `age`, in whole days
     * since the document was fetched, and `count`
     */
    client.cacheAges = function () {
        return Object.fromEntries(Object.entries(iNatClient.cacheTables).map(([name, table]) => [name,
            db.prepare("SELECT CAST(julianday('now') - julianday(fetched_at) AS INTEGER) AS age, COUNT(*) AS count FROM " +
                table + " GROUP BY age ORDER BY age").all()]));
    };

    /**
     * Report the requests waiting at the client's rate limiters
     * @return {Object} Members `iNaturalist` and `wikipedia`, the numbers of requests given to each limiter which have not
     * yet finished, and `rateLimit`, the least interval between requests to iNaturalist in milliseconds
     */
    client.queued = function () {
        return {iNaturalist: limit.queued, wikipedia: wikipediaLimit.queued, rateLimit: o.rateLimit};
    };

    /**
     * Close the client's cache
     * @return {Promise} A promise which resolves once it is closed
     */
    client.close = async function () {
        db.close();
    };

    return client;
};

module.exports = iNatClient;
