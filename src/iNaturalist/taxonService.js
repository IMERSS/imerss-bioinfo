/* eslint-env node */

"use strict";

// The taxon service of api.imerss.org: looks up names and taxa with iNaturalist's API for clients which resolve names
// against taxonomy dumps of their own, e.g. the R package taxonomy.assignr, rationing requests to iNaturalist between
// them and caching its answers. It holds no dumps itself - see notes/taxonomy-dumps-and-name-service.md. Plain
// JavaScript with no dependencies beyond Node (22.13 or later, for node:sqlite), listening on a local port behind Caddy.
//
//   node src/iNaturalist/taxonService.js --cacheDb <taxa.sqlite3> [--port 8790] [--host 127.0.0.1]
//       [--refreshInDays 28] [--statsFullIps] [--offline]
//
// Endpoints - all public, as all are free to use, but requests to iNaturalist are rationed between clients:
//   POST /jobs           body {"names": [{"name", "phylum", "rank"?, "refresh"?}, ...], "ids": ["<taxon id>", ...]},
//                        for a client which resolves names against its own dumps, e.g. the R package taxonomy.assignr.
//                        Each name is looked up with iNaturalist's API alone, as given - already sanitized, with
//                        iNaturalist's phylum - and asked of the API again, whatever the cache holds, where "refresh"
//                        is true. Answered with 202 and {"job": <status>}. Once done, the job's answer holds "names",
//                        in the order submitted, each {"id", "name", "nameStatus", "phylumMatch"} or null where the
//                        API found nothing, and "taxa", the details of each taxon of "ids" and each taxon answered for
//                        a name: {"id", "name", "rank", "active", "ancestry", "commonName", "iNaturalistTaxonImage"},
//                        "ancestry" being the ids from the root separated by "/".
//   GET /jobs/<id>       {"job": <status>}, with once the job is done its answer, "names" and "taxa". A status holds "id", "url", "status" ("queued",
//                        "running", "done" or "failed"), "submittedAt", "finishedAt", "total", "done", "apiRemaining",
//                        the requests to iNaturalist the job may yet need, "etaSeconds", when it is expected to
//                        finish given the other jobs taking turns with it, and "error". A job is kept for up to an
//                        hour after finishing - less if the service is busy, as it holds a bounded number of names.
//   GET /stats           an HTML page of requests made to iNaturalist, the age of the cache and the current queue
//   GET /stats.json      the same, as JSON
//   GET /health          200 "ok"
// Requests to iNaturalist are made no more than once each 2 seconds, shared by all clients. Each job looks up its names
// one after another, so concurrent jobs take turns at the limiter, and a name wanted by several jobs at once is looked
// up once for all. A client may have only a few jobs open at once, of a bounded number of names, and the service only a
// bounded number in all.

const http = require("http");
const crypto = require("crypto");

const common = require("./taxonAPICommon.js");
const nameAssigner = require("./nameAssigner.js");
const serviceStats = require("./serviceStats.js");

const taxonService = {};

taxonService.defaults = Object.freeze({
    port: 8790,
    host: "127.0.0.1",
    refreshInDays: 28,
    // The most names in one request to /resolve
    maxNamesPerRequest: 5000,
    // The most taxon ids in one job of /jobs
    maxIdsPerJob: 20000,
    // The most jobs not yet finished for one client address, and for the service in all
    maxOpenJobsPerClient: 2,
    maxOpenJobs: 10,
    // The most names held in all jobs, open and finished - the oldest finished jobs are forgotten beyond it, so that the
    // results kept for clients to collect stay within bounded memory
    maxRetainedNames: 30000,
    // How long a finished job is kept
    jobRetentionMs: 60 * 60 * 1000,
    // The most bytes in a request's body
    maxBodyBytes: 2 * 1024 * 1024,
    // How long the cache's ages are reused for the statistics, since counting them reads every document's date
    cacheAgesMs: 60 * 1000,
    // The number of days of requests to iNaturalist shown on the statistics page
    statsDays: 30,
    // If false, client addresses are shown on the statistics page with their last part hidden
    statsFullIps: false,
    offline: false
});

/**
 * Hide the last part of an address, for showing on a public page
 * @param {String} address - An IPv4 or IPv6 address
 * @return {String} An IPv4 address with its last octet replaced by "x", or an IPv6 address cut to its first 48 bits
 */
taxonService.maskAddress = function (address) {
    let togo;
    if (address.includes(":")) {
        togo = address.split(":").slice(0, 3).join(":") + "::/48";
    } else {
        togo = address.split(".").slice(0, 3).join(".") + ".x";
    }
    return togo;
};

/**
 * Determine the address of the client making a request. Behind Caddy, which connects from the loopback address and
 * sets X-Real-IP to the client's address, that header is believed; from anywhere else it is not.
 * @param {http.IncomingMessage} req - The request
 * @return {String} The client's address
 */
taxonService.clientAddress = function (req) {
    const remote = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    const forwarded = req.headers["x-real-ip"];
    return (remote === "127.0.0.1" || remote === "::1") && typeof forwarded === "string" && forwarded ? forwarded : remote;
};

/**
 * Read a request's body as JSON
 * @param {http.IncomingMessage} req - The request
 * @param {Number} maxBytes - The most bytes accepted
 * @return {Promise<any>} A promise for the parsed body, rejecting with an error bearing `status` if it is too large or
 * not JSON
 */
taxonService.readJSON = function (req, maxBytes) {
    return new Promise(function (resolve, reject) {
        const chunks = [];
        let size = 0;
        req.on("data", function (chunk) {
            size += chunk.length;
            if (size > maxBytes) {
                reject(Object.assign(new Error("Request body larger than " + maxBytes + " bytes"), {status: 413}));
                req.destroy();
            } else {
                chunks.push(chunk);
            }
        });
        req.on("end", function () {
            try {
                resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch (e) {
                reject(Object.assign(new Error("Request body is not JSON: " + e.message), {status: 400}));
            }
        });
        req.on("error", reject);
    });
};

/**
 * Normalise a name supplied to /jobs into the query looked up for it - the name as given, already sanitized by the
 * client, with its phylum mapped onto iNaturalist's
 * @param {any} supplied - The name's record as supplied, holding `name`, `phylum` and optionally `rank`
 * @return {Object} Members `supplied`, the record as supplied, and `query`, the query to be looked up
 */
taxonService.toQuery = function (supplied) {
    const name = typeof supplied?.name === "string" ? supplied.name.substring(0, 300) : "";
    const phylum = typeof supplied?.phylum === "string" ? common.adaptPhylum(supplied.phylum) : undefined;
    const rank = typeof supplied?.rank === "string" && supplied.rank ? supplied.rank : undefined;
    return {
        supplied: {name, phylum: supplied?.phylum, rank},
        query: {name, phylum: phylum || undefined, rank}
    };
};

/**
 * Count the distinct names awaiting the API across jobs - a name wanted by several jobs is resolved once for all, as
 * nameAssigner.js coalesces concurrent resolutions of the same query
 * @param {Object[]} jobs - The open jobs, each holding `entries`, of which the first `done` are resolved
 * @return {Number} The number of distinct queries of kind "api" not yet resolved
 */
taxonService.distinctAwaitingApi = function (jobs) {
    // A job of /jobs counts its requests for documents as well as its names
    let detailRequests = 0;
    const keys = new Set();
    jobs.forEach(function (job) {
        job.entries.slice(job.done).forEach(function (entry) {
            if (entry.kind === "api") {
                keys.add(common.nameQueryKey(entry.query));
            }
        });
        detailRequests += job.detailRemaining ?? 0;
    });
    return keys.size + detailRequests;
};

/**
 * Estimate how long a job will take. Open jobs take turns at the rate limiter, one request each, so while this job
 * awaits its own remaining requests, each other job makes as many as it has left, up to the same number.
 * @param {Object} job - The job, holding `apiRemaining`
 * @param {Object[]} open - All open jobs, including this one
 * @param {Number} rateLimit - The least interval between requests to iNaturalist, in milliseconds
 * @return {Number} The expected seconds until the job finishes
 */
taxonService.etaSeconds = function (job, open, rateLimit) {
    const requests = open.reduce((sum, other) => sum + Math.min(other.apiRemaining, job.apiRemaining), 0);
    return Math.ceil(requests * rateLimit / 1000);
};

/**
 * Size of a job, for bounding the names and ids the service holds
 * @param {Object} job - The job
 * @return {Number} Its number of names and of taxon ids
 */
taxonService.jobSize = function (job) {
    return job.entries.length + (job.ids?.length ?? 0);
};

/**
 * Make the taxon service
 * @param {Object} options - Options overriding `taxonService.defaults`, and `cacheDb`, the path of the cache of
 * iNaturalist's responses
 * @return {Promise<Object>} A promise for the service, holding `server`, the unstarted http.Server, `assigner`, and
 * methods `stats` and `close`
 */
taxonService.make = async function (options) {
    const o = {...taxonService.defaults, ...options};
    const assigner = await nameAssigner.make({
        offline: o.offline,
        // No Wikipedia summaries: a job's details do not include them, and fetching one for each new document made
        // most of the service's requests
        client: {dbFile: o.cacheDb, refreshInDays: o.refreshInDays, userAgent: "api.imerss.org taxon service",
            wikipedia: false}
    });
    const jobs = new Map();
    const startedAt = new Date().toISOString();
    let cachedAges, cachedAgesAt = 0;

    const openJobs = () => [...jobs.values()].filter(job => job.status !== "done" && job.status !== "failed");

    const forgetOldJobs = function () {
        const before = Date.now() - o.jobRetentionMs;
        jobs.forEach(function (job, id) {
            if (job.finishedAt && Date.parse(job.finishedAt) < before) {
                jobs.delete(id);
            }
        });
        // Jobs are held in the order they were submitted, so the first finished jobs are the oldest
        let retained = [...jobs.values()].reduce((sum, job) => sum + taxonService.jobSize(job), 0);
        for (const [id, job] of jobs) {
            if (retained > o.maxRetainedNames && job.finishedAt) {
                retained -= taxonService.jobSize(job);
                jobs.delete(id);
            }
        }
    };

    const jobStatus = function (job) {
        const open = openJobs();
        return {
            id: job.id,
            url: "/jobs/" + job.id,
            kind: job.kind,
            status: job.status,
            submittedAt: job.submittedAt,
            finishedAt: job.finishedAt ?? null,
            total: job.entries.length,
            done: job.done,
            apiRemaining: job.apiRemaining,
            etaSeconds: open.includes(job) ? taxonService.etaSeconds(job, open, assigner.client.queued().rateLimit) : 0,
            error: job.error ?? null
        };
    };

    // The answer for a job at /jobs/<id> - its status, and once done its results
    const jobAnswer = function (job) {
        const answer = {job: jobStatus(job)};
        if (job.status === "done") {
            answer.names = job.names;
            answer.taxa = job.taxa;
        }
        return answer;
    };

    // Run a job of /jobs: look up each name with the API, then fetch the details of the taxa asked for and answered
    const runLookupJob = async function (job) {
        job.status = "running";
        try {
            for (let i = 0; i < job.entries.length; ++i) {
                const entry = job.entries[i];
                const api = await assigner.lookupName(entry.query, entry.refresh);
                job.names[i] = api ? {id: String(api.id), name: api.name, nameStatus: api.nameStatus,
                    phylumMatch: !!api.phylumMatch} : null;
                --job.apiRemaining;
                ++job.done;
            }
            const answered = job.names.filter(name => name).map(name => name.id);
            const ids = [...new Set([...job.ids, ...answered])];
            // Re-estimated, now that the ids answered are known
            job.apiRemaining = job.detailRemaining = assigner.detailRequests(ids);
            // Counted down as each batch of documents is fetched - an estimate, as ancestors' documents may be needed too
            job.taxa = await assigner.details(ids, function () {
                job.apiRemaining = job.detailRemaining = Math.max(0, job.detailRemaining - 1);
            });
            job.apiRemaining = job.detailRemaining = 0;
            job.status = "done";
        } catch (e) {
            console.log("Job " + job.id + " failed: ", e);
            job.status = "failed";
            job.error = e.message;
        }
        job.finishedAt = new Date().toISOString();
    };

    const service = {assigner};

    /**
     * Gather the statistics shown at /stats
     * @return {Object} The statistics - see `serviceStats.render`
     */
    service.stats = function () {
        if (!cachedAges || Date.now() - cachedAgesAt > o.cacheAgesMs) {
            cachedAges = assigner.client.cacheAges();
            cachedAgesAt = Date.now();
        }
        const limiter = assigner.client.queued();
        const open = openJobs();
        const apiRemaining = taxonService.distinctAwaitingApi(open);
        return {
            generatedAt: new Date().toISOString(),
            startedAt,
            refreshInDays: o.refreshInDays,
            days: o.statsDays,
            requestCounts: assigner.client.requestCounts(o.statsDays),
            cacheAges: cachedAges,
            queue: {
                jobs: open.map(job => ({
                    id: job.id,
                    client: o.statsFullIps ? job.client : taxonService.maskAddress(job.client),
                    submittedAt: job.submittedAt,
                    status: job.status,
                    total: job.entries.length,
                    done: job.done,
                    apiRemaining: job.apiRemaining,
                    etaSeconds: taxonService.etaSeconds(job, open, limiter.rateLimit),
                    sample: job.entries.slice(0, 5).map(entry => entry.supplied.name)
                })),
                apiRemaining,
                limiter,
                // At most one request for each name awaiting the API, besides those already waiting at the limiter
                drainSeconds: (apiRemaining + limiter.iNaturalist) * limiter.rateLimit / 1000
            }
        };
    };

    const send = function (res, status, body, contentType) {
        const text = typeof body === "string" ? body : JSON.stringify(body);
        res.writeHead(status, {
            "Content-Type": contentType ?? "application/json; charset=utf-8",
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "no-store"
        });
        res.end(text);
    };

    /**
     * Check whether a new job may be admitted, answering the request with an error if not
     * @param {http.ServerResponse} res - The response
     * @param {String} client - The client's address
     * @param {Number} size - The job's number of names and ids
     * @return {Boolean} `true` if the job may be admitted
     */
    const admit = function (res, client, size) {
        let togo = false;
        if (openJobs().filter(job => job.client === client).length >= o.maxOpenJobsPerClient) {
            send(res, 429, {error: "This address already has " + o.maxOpenJobsPerClient + " jobs in progress - wait for one to finish"});
        } else if (openJobs().length >= o.maxOpenJobs ||
            openJobs().reduce((sum, job) => sum + taxonService.jobSize(job), 0) + size > o.maxRetainedNames) {
            send(res, 503, {error: "The service is busy - try again later"});
        } else {
            togo = true;
        }
        return togo;
    };

    const handleJobs = async function (req, res) {
        const body = await taxonService.readJSON(req, o.maxBodyBytes);
        const names = Array.isArray(body?.names) ? body.names : [];
        const rawIds = Array.isArray(body?.ids) ? body.ids : [];
        const ids = [...new Set(rawIds.map(String).filter(id => /^[0-9]+$/.test(id)))];
        const client = taxonService.clientAddress(req);
        forgetOldJobs();
        if (names.length === 0 && ids.length === 0) {
            send(res, 400, {error: "Expected a body {\"names\": [{\"name\": ..., \"phylum\": ...}, ...], \"ids\": [...]}"});
        } else if (names.length > o.maxNamesPerRequest) {
            send(res, 413, {error: "At most " + o.maxNamesPerRequest + " names may be looked up in one job"});
        } else if (ids.length > o.maxIdsPerJob) {
            send(res, 413, {error: "At most " + o.maxIdsPerJob + " taxa may be asked for in one job"});
        } else if (admit(res, client, names.length + ids.length)) {
            const entries = names.map(function (supplied) {
                const entry = taxonService.toQuery(supplied);
                entry.kind = "api";
                entry.refresh = supplied?.refresh === true;
                return entry;
            });
            const detailRemaining = assigner.detailRequests(ids);
            const job = {
                id: crypto.randomUUID(),
                kind: "lookup",
                client,
                submittedAt: new Date().toISOString(),
                status: "queued",
                entries,
                ids,
                done: 0,
                // Each name may need a request, besides the batches of documents for the ids
                apiRemaining: entries.length + detailRemaining,
                detailRemaining,
                names: new Array(entries.length).fill(null),
                taxa: []
            };
            jobs.set(job.id, job);
            runLookupJob(job);
            send(res, 202, {job: jobStatus(job)});
        }
    };

    const handle = async function (req, res) {
        const url = new URL(req.url, "http://localhost");
        const route = url.pathname.replace(/\/+$/, "") || "/";
        if (req.method === "OPTIONS") {
            res.writeHead(204, {
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
                "Access-Control-Allow-Headers": "Content-Type",
                "Access-Control-Max-Age": "86400"
            });
            res.end();
        } else if (req.method === "POST" && route === "/jobs") {
            await handleJobs(req, res);
        } else if (req.method === "GET" && route.startsWith("/jobs/")) {
            const job = jobs.get(route.substring("/jobs/".length));
            if (job) {
                send(res, 200, jobAnswer(job));
            } else {
                send(res, 404, {error: "No such job - finished jobs are kept for up to an hour, fewer when the service is busy"});
            }
        } else if (req.method === "GET" && route === "/stats") {
            send(res, 200, serviceStats.render(service.stats()), "text/html; charset=utf-8");
        } else if (req.method === "GET" && route === "/stats.json") {
            send(res, 200, service.stats());
        } else if (req.method === "GET" && route === "/health") {
            send(res, 200, "ok", "text/plain; charset=utf-8");
        } else if (req.method === "GET" && route === "/") {
            send(res, 200, {
                service: "IMERSS taxon service - looks up names and taxa with the iNaturalist API, for clients resolving names against taxonomy dumps of their own",
                endpoints: ["POST /jobs", "GET /jobs/<id>", "GET /stats", "GET /stats.json", "GET /health"]
            });
        } else {
            send(res, 404, {error: "Not found"});
        }
    };

    service.server = http.createServer(function (req, res) {
        handle(req, res).catch(function (e) {
            console.log("Error handling " + req.method + " " + req.url + ": ", e);
            if (!res.headersSent) {
                send(res, e.status ?? 500, {error: e.status ? e.message : "Internal error"});
            }
        });
    });

    /**
     * Stop the service, closing its server and cache
     * @return {Promise} A promise which resolves once all are closed
     */
    service.close = async function () {
        await new Promise(resolve => service.server.close(resolve));
        await assigner.close();
    };

    return service;
};

module.exports = taxonService;

if (require.main === module) {
    const {parseArgs} = require("util");
    const args = parseArgs({options: {
        cacheDb: {type: "string"}, host: {type: "string"}, port: {type: "string"},
        refreshInDays: {type: "string"}, statsFullIps: {type: "boolean"}, offline: {type: "boolean"}
    }}).values;
    if (args.cacheDb) {
        const options = {
            cacheDb: args.cacheDb,
            host: args.host ?? taxonService.defaults.host,
            port: Number(args.port ?? taxonService.defaults.port),
            refreshInDays: Number(args.refreshInDays ?? taxonService.defaults.refreshInDays),
            statsFullIps: !!args.statsFullIps,
            offline: !!args.offline
        };
        taxonService.make(options).then(function (service) {
            service.server.listen(options.port, options.host, function () {
                console.log("Taxon service listening on " + options.host + ":" + options.port);
            });
            const stop = function () {
                console.log("Stopping taxon service");
                service.close().then(() => process.exit(0));
            };
            process.on("SIGTERM", stop);
            process.on("SIGINT", stop);
        }, function (e) {
            console.log("Error starting taxon service: ", e);
            process.exitCode = 1;
        });
    } else {
        console.log("Usage: node src/iNaturalist/taxonService.js --cacheDb <taxa.sqlite3> [--port 8790] " +
            "[--host 127.0.0.1] [--refreshInDays 28] [--statsFullIps] [--offline]");
        process.exitCode = 1;
    }
}
