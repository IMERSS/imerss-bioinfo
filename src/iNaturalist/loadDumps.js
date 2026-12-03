/* eslint-env node */

"use strict";

// Load the taxonomy dumps read by dumpResolver.js - iNaturalist's open data taxa table and a Catalogue of Life release's
// NameUsage.tsv - into one SQLite database, so that a run looks up only the names it needs rather than reading the
// dumps whole. Every taxon and usage of each dump is loaded, each with the name of its phylum worked out at load time,
// and indexed by the key under which dumpResolver.js looks names up. Built in a temporary file renamed into place, so
// that an interrupted load leaves no partial database.
//
//   node src/iNaturalist/loadDumps.js --dumps /mnt/e/data/taxonomy-dumps [-o <file>] [--cacheMiB 64]
// which loads the newest dumps of the directory (see assignBNames.js) into <dumps>/taxonomy-dumps.sqlite3 by default,
// or name the dumps with --inatTaxa <taxa.csv> --col <NameUsage.tsv>. The database records the files it was loaded
// from in its table "meta".
//
// Tables:
//   inat_taxon (id, ancestry, rank_level, rank, name, name_key, active, phylum)
//   col_usage (id, parent_id, status, rank, name, name_key, accepted_id, phylum) - phylum is that of the accepted usage

const fs = require("fs");
const path = require("path");
const {DatabaseSync} = require("node:sqlite");

const dumpResolver = require("./dumpResolver.js");

const loadDumps = {};

loadDumps.schema = [
    "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)",
    "CREATE TABLE inat_taxon (id TEXT PRIMARY KEY, ancestry TEXT, rank_level REAL, rank TEXT, name TEXT, name_key TEXT, " +
        "active INTEGER, phylum TEXT)",
    "CREATE TABLE col_usage (id TEXT PRIMARY KEY, parent_id TEXT, status TEXT, rank TEXT, name TEXT, name_key TEXT, " +
        "accepted_id TEXT, phylum TEXT)"
];

// Created once the tables are filled, which is faster than maintaining them during the load
loadDumps.indexes = [
    "CREATE INDEX inat_taxon_name ON inat_taxon (name_key, phylum)",
    "CREATE INDEX col_usage_name ON col_usage (name_key, phylum)",
    "CREATE INDEX col_usage_accepted ON col_usage (accepted_id, phylum)"
];

loadDumps.defaultFile = dumpResolver.dbFileName;

// The page cache SQLite may use, in MiB, for each of the database and the staging database, unless --cacheMiB is given -
// small enough for a server with 1 GB of memory
loadDumps.defaultCacheMiB = 64;

/**
 * Time a step, logging how long it took
 * @param {String} label - Description of the step
 * @param {Function} step - The step, which may return a promise
 * @return {Promise<any>} A promise for the step's result
 */
loadDumps.timed = async function (label, step) {
    const start = Date.now();
    const togo = await step();
    console.log(label + " took " + ((Date.now() - start) / 1000).toFixed(1) + " s");
    return togo;
};

/**
 * Load iNaturalist's open data taxa table into the table inat_taxon. The file is read twice: first for the phyla, then
 * for the taxa, each given the name of the phylum among its ancestors. Only the phyla, a few hundred, are held in
 * memory.
 * @param {DatabaseSync} db - The database
 * @param {String} file - Path of the unpacked taxa.csv
 * @return {Promise<Number>} A promise for the number of taxa loaded
 */
loadDumps.loadINat = async function (db, file) {
    const phyla = new Map();
    await dumpResolver.readTSV(file, function (row) {
        if (row[3] === "phylum") {
            phyla.set(row[0], row[4]);
        }
    });
    const insert = db.prepare("INSERT INTO inat_taxon VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
    let count = 0;
    await dumpResolver.readTSV(file, function (row) {
        const [id, ancestry, rankLevel, rank, name, active] = row;
        const phylumId = phyla.has(id) ? id : ancestry.split("/").find(ancestor => phyla.has(ancestor));
        insert.run(id, ancestry, Number(rankLevel), rank, name, dumpResolver.nameKey(name), active === "true" ? 1 : 0,
            phylumId ? phyla.get(phylumId) : null);
        ++count;
    });
    return count;
};

/**
 * Load a COL ColDP NameUsage.tsv into the table col_usage, in three stages which hold nothing of the file in memory:
 *   1. Each row is inserted as it is read into the table col_raw of the attached staging database.
 *   2. The phylum of each accepted usage is found by walking down the tree of accepted usages from each phylum, in one
 *      recursive query over an index of their parents, into the table col_phylum.
 *   3. col_usage is filled from col_raw, each usage taking the phylum of its accepted usage - a synonym that of the
 *      usage it is a synonym of. A usage with no phylum among its ancestors is given none.
 * @param {DatabaseSync} db - The database, with the staging database attached as "staging"
 * @param {String} file - Path of NameUsage.tsv
 * @return {Promise<Number>} A promise for the number of usages loaded
 */
loadDumps.loadCol = async function (db, file) {
    db.exec("CREATE TABLE staging.col_raw (id TEXT PRIMARY KEY, parent_id TEXT, status TEXT, rank TEXT, name TEXT, " +
        "name_key TEXT, accepted_id TEXT)");
    // Where an id recurs, the last row read prevails
    const insert = db.prepare("INSERT OR REPLACE INTO staging.col_raw VALUES (?, ?, ?, ?, ?, ?, ?)");
    let count = 0;
    await loadDumps.timed("  Inserting usages", () => dumpResolver.readTSV(file, function (row) {
        const [id, parentId, status, rank, name] = row;
        const acceptedId = dumpResolver.isSynonymStatus(status) ? parentId : id;
        insert.run(id, parentId, status, rank, name, dumpResolver.nameKey(dumpResolver.normaliseColName(name)), acceptedId);
        ++count;
    }));
    await loadDumps.timed("  Finding the phylum of each accepted usage", function () {
        // Only accepted usages are walked through - a synonym's parent_id is its accepted usage, not its parent
        db.exec("CREATE INDEX staging.col_raw_parent ON col_raw (parent_id) WHERE id = accepted_id");
        db.exec("CREATE TABLE staging.col_phylum (id TEXT PRIMARY KEY, phylum TEXT) WITHOUT ROWID");
        db.exec(`INSERT OR IGNORE INTO staging.col_phylum
            WITH RECURSIVE descendant (id, phylum) AS (
                SELECT id, name FROM staging.col_raw WHERE rank = 'phylum' AND id = accepted_id
                UNION
                SELECT child.id, descendant.phylum FROM staging.col_raw AS child
                    JOIN descendant ON child.parent_id = descendant.id
                    WHERE child.id = child.accepted_id AND child.rank <> 'phylum'
            )
            SELECT id, phylum FROM descendant`);
    });
    await loadDumps.timed("  Writing usages with their phyla", () => db.exec(`INSERT INTO col_usage
        SELECT raw.id, raw.parent_id, raw.status, raw.rank, raw.name, raw.name_key, raw.accepted_id, phylum.phylum
            FROM staging.col_raw AS raw LEFT JOIN staging.col_phylum AS phylum ON phylum.id = raw.accepted_id`));
    return count;
};

/**
 * Load both dumps into a new SQLite database, replacing any at the same path once the load is complete. Memory is held
 * to SQLite's page cache of `cacheMiB` for each database, whatever the size of the dumps - working tables are built in a staging
 * database beside the output, deleted afterwards, and SQLite's temporary files go to the directory named by the
 * environment variable SQLITE_TMPDIR, or else TMPDIR.
 * @param {Object} options - Holding `inatTaxa`, the path of iNaturalist's taxa.csv, `col`, the path of COL's
 * NameUsage.tsv, `output`, the path of the database to be written, and optionally `cacheMiB`, the page cache in MiB
 * @return {Promise<Object>} A promise for members `inatCount` and `colCount`, the numbers of rows loaded
 */
loadDumps.load = async function (options) {
    const cacheKiB = (options.cacheMiB ?? loadDumps.defaultCacheMiB) * 1024;
    const building = options.output + ".building";
    const staging = options.output + ".staging";
    fs.rmSync(building, {force: true});
    fs.rmSync(staging, {force: true});
    const db = new DatabaseSync(building);
    db.exec("ATTACH DATABASE '" + staging.replace(/'/g, "''") + "' AS staging");
    db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA staging.journal_mode = OFF; " +
        "PRAGMA staging.synchronous = OFF; PRAGMA temp_store = FILE; " +
        "PRAGMA cache_size = -" + cacheKiB + "; PRAGMA staging.cache_size = -" + cacheKiB);
    loadDumps.schema.forEach(statement => db.exec(statement));
    db.exec("BEGIN");
    const inatCount = await loadDumps.timed("Loading " + options.inatTaxa, () => loadDumps.loadINat(db, options.inatTaxa));
    const colCount = await loadDumps.timed("Loading " + options.col, () => loadDumps.loadCol(db, options.col));
    const meta = db.prepare("INSERT INTO meta VALUES (?, ?)");
    meta.run("inatTaxa", path.resolve(options.inatTaxa));
    meta.run("col", path.resolve(options.col));
    meta.run("loadedAt", new Date().toISOString());
    db.exec("COMMIT");
    db.exec("DETACH DATABASE staging");
    fs.rmSync(staging, {force: true});
    await loadDumps.timed("Indexing", () => loadDumps.indexes.forEach(statement => db.exec(statement)));
    await loadDumps.timed("Analysing", () => db.exec("ANALYZE"));
    db.close();
    fs.renameSync(building, options.output);
    return {inatCount, colCount};
};

module.exports = loadDumps;

if (require.main === module) {
    const {parseArgs} = require("util");
    const args = parseArgs({options: {
        dumps: {type: "string"}, inatTaxa: {type: "string"}, col: {type: "string"}, o: {type: "string", short: "o"},
        cacheMiB: {type: "string"}
    }}).values;
    const dumps = args.dumps ? dumpResolver.findDumps(args.dumps) : {};
    const inatTaxa = args.inatTaxa ?? dumps.inatTaxa;
    const col = args.col ?? dumps.col;
    if (inatTaxa && col) {
        const output = args.o ?? path.join(args.dumps ?? path.dirname(path.dirname(inatTaxa)), loadDumps.defaultFile);
        const start = Date.now();
        const cacheMiB = args.cacheMiB === undefined ? undefined : Number(args.cacheMiB);
        loadDumps.load({inatTaxa, col, output, cacheMiB}).then(function (result) {
            console.log("Loaded " + result.inatCount + " iNaturalist taxa and " + result.colCount + " COL usages into " +
                output + " in " + ((Date.now() - start) / 1000).toFixed(1) + " s");
        }, function (error) {
            console.log("Error loading dumps: ", error);
            process.exitCode = 1;
        });
    } else {
        console.log("Usage: node src/iNaturalist/loadDumps.js --dumps <directory> [-o <file>], or --inatTaxa <taxa.csv> --col <NameUsage.tsv> -o <file>");
        process.exitCode = 1;
    }
}
