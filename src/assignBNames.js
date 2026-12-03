/* eslint-env node */

"use strict";

// Assign the names in the rows of a CSV file to the iNaturalist taxonomy, writing beside it, by default
//   <trunk>-assigned.csv       the rows, with iNaturalist's id and name for each, its name status and higher ranks
//   <trunk>-assigned-taxa.csv  every taxon assigned, with its ancestors of the ranks in common.storeRanks, each with
//                              its parent, name, common name, rank and image, as the visualisations read
//   <trunk>-mismatches.csv     the names which could not be assigned
//   <trunk>-review.csv         the names assigned via the Catalogue of Life's synonymy, or on which the dumps and the
//                              API disagree, for review
//   <trunk>-driver.json5       a driver file which will reproduce the run
// where <trunk> is the input file's name without any last hyphenated suffix, e.g. "-orig".
//
// The names are resolved, and the taxa table assembled, by src/iNaturalist/nameAssigner.js - first from local
// taxonomy dumps, iNaturalist's open data taxa table and a Catalogue of Life release, then for any name not found
// exactly there, from iNaturalist's API, whose responses are cached in the SQLite cache shared with
// src/iNaturalist/taxonAPI.js. See that module, and notes/taxonomy-dumps-and-name-service.md.
//
//   node src/assignBNames.js <input.csv> --DwCA --dumps /mnt/e/data/taxonomy-dumps [--swaps <swaps.csv>] [--offline]
// --dumps names a directory holding the newest dumps in subdirectories inat-opendata-taxa-<date>/taxa.csv and
// col-xr-<date>/NameUsage.tsv; alternatively name the two files with --inatTaxa and --col. If the directory holds a
// database taxonomy-dumps.sqlite3 loaded from those dumps by src/iNaturalist/loadDumps.js, names are looked up there
// instead of reading the dumps into memory - or name a database with --dumpsDb; --noDumpsDb reads the dumps
// regardless. --offline makes no request, assigning from the dumps and the cache alone. A driver file written by an earlier run may be supplied with
// --driver, whose values the command line overrides.

const fs = require("fs");
const path = require("path");
const minimist = require("minimist");
const JSON5 = require("json5");
const csvParser = require("csv-parser");
const csvWriter = require("csv-writer");

const common = require("./iNaturalist/taxonAPICommon.js");
const dumpResolver = require("./iNaturalist/dumpResolver.js");
const nameAssigner = require("./iNaturalist/nameAssigner.js");

const assign = {};

assign.moduleRoot = path.resolve(__dirname, "..");

/**
 * Resolve a path which may begin with the module prefix "%imerss-bioinfo"
 * @param {String} filePath - The path
 * @return {String} The path with any module prefix replaced by the root of this module
 */
assign.resolveModulePath = function (filePath) {
    return filePath.replace(/^%imerss-bioinfo/, assign.moduleRoot);
};

/**
 * Extracts the "trunk" portion of an input file path by removing the file extension and, if present, the last
 * hyphen-separated suffix after the last slash.
 * @param {String} inputFile - The input file path to process.
 * @return {String} The trunk portion of the input file path.
 */
assign.inputFileToTrunk = function (inputFile) {
    const lastdotpos = inputFile.lastIndexOf(".");
    const lasthypos = inputFile.lastIndexOf("-");
    const lastslashpos = inputFile.lastIndexOf("/");
    const trunkPos = (lasthypos === -1 || lasthypos <= lastslashpos) ? lastdotpos : lasthypos;
    return inputFile.substring(0, trunkPos);
};

// Only current use of "rawName" is to be spat out for "unmapped taxa"
assign.strategies = {
    bees: {
        plant: {
            iNatName: "plantINatName",
            rawName: "plantScientificName",
            iNatId: "plantINatId",
            nameStatus: "plantNameStatus",
            assignedINatName: "plantAssignedINatName",
            phylum: "Tracheophyta"
        },
        pollinator: {
            iNatName: "pollinatorINatName",
            rawName: "scientificName",
            iNatId: "pollinatorINatId",
            nameStatus: "pollinatorNameStatus",
            assignedINatName: "pollinatorAssignedINatName",
            phylum: "Arthropoda",
            sanitize: true
        }
    },
    DwC: {
        iNatName: "verbatimScientificName",
        rawName: "verbatimScientificName",
        iNatId: "iNaturalistTaxonId",
        nameStatus: "nameStatus",
        assignedINatName: "iNaturalistTaxonName",
        assignRanks: ["kingdom", "phylum", "class", "order", "infraorder", "superfamily", "family", "subfamily", "genus"],
        sanitize: true,
        csvOptions: {
            separator: "\t"
        }
    },
    DwCA: { // The form that Howe Sound is in
        iNatName: "scientificName",
        rawName: "scientificName",
        iNatId: "iNaturalistTaxonId",
        nameStatus: "nameStatus",
        assignedINatName: "iNaturalistTaxonName",
        commonName: "commonName",
        assignRanks: ["kingdom", "phylum", "subphylum", "class", "subclass", "superorder", "order", "infraorder", "superfamily", "family", "subfamily", "tribe", "genus", "species", "subspecies", "variety", "hybrid"],
        sanitize: true
    },
    DwCR: { // Reduced DwC as it comes direct from GBIF
        iNatName: "species",
        rawName: "species",
        iNatId: "iNaturalistTaxonId",
        nameStatus: "nameStatus",
        assignedINatName: "iNaturalistTaxonName",
        assignRanks: ["kingdom", "phylum", "class", "order", "infraorder", "superfamily", "family", "subfamily", "genus"],
        sanitize: true
    },
    // Has been reintegrated already, info should match and we just need to compute and assign higher taxa
    reintegrated: {
        iNatName: "iNaturalist taxon name",
        rawName: "Taxon name",
        iNatId: "iNaturalist taxon ID",
        nameStatus: "nameStatus",
        assignedINatName: "iNaturalist taxon name"
    },
    // Raw iNat obs output
    iNat: {
        iNatName: "scientific_name",
        rawName: "scientific_name",
        iNatId: "taxon_id",
        nameStatus: "nameStatus",
        assignedINatName: "scientific_name",
        assignRanks: ["kingdom", "phylum", "class", "order", "infraorder", "superfamily", "family", "subfamily", "genus"]
    },
    Saanich: {
        iNatName: "iNaturalistTaxonName",
        rawName: "iNaturalistTaxonName",
        iNatId: "iNaturalistTaxonId",
        nameStatus: "nameStatus",
        assignedINatName: "iNaturalistTaxonName",
        assignRanks: ["kingdom", "phylum", "class", "order", "infraorder", "superfamily", "family", "subfamily", "genus"],
        sanitize: true
    }
};

// Strategy fields which may be overridden from the command line or a driver file
assign.overridableFields = ["phylum", "phylumField", "rank", "rankField", "rawName", "iNatName"];

// Paths held in a driver file, which are stored relative to the driver file's own directory
assign.driverPaths = ["input", "swaps", "output", "taxa", "mismatches", "review"];

// Paths held in a driver file which are stored absolute, since the dumps they name are kept outside any project - a
// relative path is still read relative to the driver file's directory
assign.absoluteDriverPaths = ["inatTaxa", "col", "dumpsDb"];

/**
 * Load a driver file, resolving any paths it holds against the driver file's directory.
 * @param {String} driverFile - Path to a JSON5 driver file
 * @return {Object} The driver record with its paths made absolute
 */
assign.readDriver = function (driverFile) {
    const driver = JSON5.parse(fs.readFileSync(driverFile, "utf8"));
    const driverDir = path.dirname(path.resolve(driverFile));
    [...assign.driverPaths, ...assign.absoluteDriverPaths].forEach(function (key) {
        if (driver[key] !== undefined) {
            driver[key] = path.resolve(driverDir, assign.resolveModulePath(driver[key]));
        }
    });
    return driver;
};

/**
 * Write a driver file which will reproduce this run, with paths relative to the driver file's directory.
 * @param {String} driverFile - Path at which to write the JSON5 driver file
 * @param {Object} driver - The fully resolved driver record for this run
 */
assign.writeDriver = function (driverFile, driver) {
    const driverDir = path.dirname(path.resolve(driverFile));
    const togo = {...driver};
    assign.driverPaths.forEach(function (key) {
        if (togo[key] !== undefined) {
            togo[key] = path.relative(driverDir, path.resolve(assign.resolveModulePath(togo[key]))).replace(/\\/g, "/");
        }
    });
    assign.absoluteDriverPaths.forEach(function (key) {
        if (togo[key] !== undefined) {
            togo[key] = path.resolve(togo[key]).replace(/\\/g, "/");
        }
    });
    fs.writeFileSync(driverFile, JSON5.stringify(togo, null, 4) + "\n");
    console.log("Written driver file " + driverFile);
};

/**
 * Read the rows of a CSV file
 * @param {String} file - Path of the file
 * @param {Object} [csvOptions] - Options for csv-parser, e.g. `{separator: "\t"}`
 * @return {Promise<Object[]>} A promise for the rows, each keyed by the file's headers
 */
assign.readCSV = function (file, csvOptions) {
    return new Promise(function (resolve, reject) {
        const rows = [];
        fs.createReadStream(file)
            .on("error", reject)
            .pipe(csvParser(csvOptions ?? {}))
            .on("data", row => rows.push(row))
            .on("error", error => reject(new Error("Error reading " + file + ": " + error)))
            .on("end", () => resolve(rows));
    });
};

/**
 * Collect the keys of a set of rows, in the order in which each is first seen
 * @param {Object[]} rows - The rows
 * @return {String[]} Every key held by any row
 */
assign.unionKeys = function (rows) {
    const keys = new Set();
    rows.forEach(row => Object.keys(row).forEach(key => keys.add(key)));
    return [...keys];
};

/**
 * Write rows to a CSV file, as hortis.writeCSV does
 * @param {String} file - Path of the file
 * @param {String[]} headers - The columns to be written
 * @param {Object[]} rows - The rows
 * @return {Promise} A promise which resolves once the file has been written
 */
assign.writeCSV = async function (file, headers, rows) {
    const writer = csvWriter.createArrayCsvWriter({header: headers, path: file});
    await writer.writeRecords(rows.map(row => headers.map(header => row[header])));
    console.log("Written " + rows.length + " lines to CSV file " + file);
};

/**
 * Determine a value such as phylum or rank for a row, taking it from the configured field if present,
 * falling back to any configured default.
 * @param {Object} row - The row being processed
 * @param {String} [field] - The name of the field holding the value
 * @param {String} [defaultValue] - Value to use if the field is absent or empty
 * @return {String} The resolved value, or undefined
 */
assign.rowValue = function (row, field, defaultValue) {
    return (field && row[field]) || defaultValue;
};

/**
 * Assign a value to a field of a row, logging if it replaces a different value already there
 * @param {Object} row - The row
 * @param {String} field - The field
 * @param {any} value - The value, which is not assigned if `undefined`
 */
assign.assignField = function (row, field, value) {
    if (value !== undefined) {
        if (row[field] && String(row[field]) !== String(value)) {
            console.log(`Inconsistency in reintegrated data - assigning ${value} to field ${field} over existing value ${row[field]}`);
        }
        row[field] = value;
    }
};

/**
 * Parse the command line and any driver file into the driver record for a run
 * @param {String[]} argv - The command line arguments, after the script's name
 * @return {Object} The driver, holding `strategy`, `input`, `swaps`, `noRank`, `overrides`, `inatTaxa`, `col`,
 * `offline` and the paths of the outputs, `output`, `taxa`, `mismatches`, `review` and `driverOut`
 */
assign.parseDriver = function (argv) {
    const parsedArgs = minimist(argv, {
        boolean: [...Object.keys(assign.strategies), "noRank", "offline", "noDumpsDb"],
        string: [...assign.overridableFields, "inatTaxa", "col", "dumps", "dumpsDb"]
    });
    const fileDriver = parsedArgs.driver ? assign.readDriver(parsedArgs.driver) : {};
    const argStrategy = parsedArgs.strategy || Object.keys(assign.strategies).find(strategy => parsedArgs[strategy]);
    const argOverrides = {};
    assign.overridableFields.forEach(function (key) {
        if (parsedArgs[key] !== undefined) {
            argOverrides[key] = parsedArgs[key];
        }
    });
    const dumps = parsedArgs.dumps ? dumpResolver.findDumps(parsedArgs.dumps) : {};
    // Values supplied on the command line take priority over those in any driver file
    const driver = {
        strategy: argStrategy || fileDriver.strategy,
        input: parsedArgs._[0] || fileDriver.input || assign.resolveModulePath("%imerss-bioinfo/data/b-team/plant-pollinators-Carril-normalised.csv"),
        swaps: parsedArgs.swaps || fileDriver.swaps || assign.resolveModulePath("%imerss-bioinfo/data/b-team/taxon-swaps-2025.csv"),
        noRank: parsedArgs.noRank || fileDriver.noRank || false,
        // Default to DwC column names for phylum and rank - other layouts supply these via e.g. --phylumField, --rank
        overrides: {phylumField: "phylum", rankField: "taxonRank", ...fileDriver.overrides, ...argOverrides},
        inatTaxa: parsedArgs.inatTaxa || dumps.inatTaxa || fileDriver.inatTaxa,
        col: parsedArgs.col || dumps.col || fileDriver.col,
        dumpsDb: parsedArgs.noDumpsDb ? undefined : parsedArgs.dumpsDb || dumps.db || fileDriver.dumpsDb
    };
    if (!driver.strategy || !assign.strategies[driver.strategy]) {
        throw new Error("Please supply strategy argument via --strategy=<name> or one of " +
            Object.keys(assign.strategies).map(key => "--" + key).join(", "));
    }
    if (!driver.dumpsDb && (!driver.inatTaxa || !driver.col)) {
        throw new Error("Please supply the taxonomy dumps via --dumps <directory>, or --inatTaxa <taxa.csv> and --col <NameUsage.tsv>");
    }
    const inputTrunk = assign.inputFileToTrunk(driver.input);
    driver.output = parsedArgs.o || fileDriver.output || inputTrunk + "-assigned.csv";
    driver.taxa = parsedArgs.taxa || fileDriver.taxa || inputTrunk + "-assigned-taxa.csv";
    driver.mismatches = parsedArgs.mismatches || fileDriver.mismatches || inputTrunk + "-mismatches.csv";
    driver.review = parsedArgs.review || fileDriver.review || inputTrunk + "-review.csv";
    // Not recorded in the driver file, since it depends on how the run was made
    return {
        driver,
        offline: !!parsedArgs.offline,
        driverOut: parsedArgs.driverOut || inputTrunk + "-driver.json5"
    };
};

/**
 * Collect the name lookups to be made for the rows of the input - one for each row, or two for the "bees" strategy
 * @param {Object[]} rows - The input rows
 * @param {Object} driver - The driver for the run
 * @param {Object} invertedSwaps - Map of a supplied name to its row of the swaps file
 * @return {Object[]} The lookups, each holding `row`, `strategyRec`, `scientificName`, `iNatName`, the name after any
 * swap, and `query`, holding the `name` looked up and its `phylum` and `rank`, and `sanitize`
 */
assign.collectLookups = function (rows, driver, invertedSwaps) {
    const strategyRecs = driver.strategy === "bees" ? [assign.strategies.bees.plant, assign.strategies.bees.pollinator] :
        [{...assign.strategies[driver.strategy], ...driver.overrides}];
    const lookups = [];
    rows.forEach(function (row, index) {
        strategyRecs.forEach(function (s) {
            const rawName = row[s.iNatName] || row[s.rawName];
            if (rawName === undefined) {
                throw new Error(`Couldn't get taxon name for row ${index} from field names ${s.iNatName} or ${s.rawName}`);
            }
            const iNatName = invertedSwaps[rawName]?.preferred || rawName;
            const phylum = common.adaptPhylum(driver.strategy === "bees" ? s.phylum : assign.rowValue(row, s.phylumField, s.phylum));
            const rank = driver.noRank || driver.strategy === "bees" ? undefined : assign.rowValue(row, s.rankField, s.rank);
            lookups.push({
                row,
                strategyRec: s,
                scientificName: row[s.rawName],
                iNatName,
                query: {name: s.sanitize ? common.sanitizeSpeciesName(iNatName) : iNatName, phylum, rank},
                sanitize: !!s.sanitize
            });
        });
    });
    return lookups;
};

/**
 * Run the assignment
 * @param {Object} driver - The driver for the run, as parsed by `assign.parseDriver`
 * @param {Boolean} offline - `true` if no request is to be made
 * @param {String} driverOut - The path at which to write the driver file of the run
 * @return {Promise} A promise which resolves once all outputs have been written
 */
assign.run = async function (driver, offline, driverOut) {
    const start = Date.now();
    console.log("Applying strategy ", driver.strategy);
    const strategyCsvOptions = driver.strategy === "bees" ? undefined : assign.strategies[driver.strategy].csvOptions;
    const [rows, swapRows] = await Promise.all([assign.readCSV(driver.input, strategyCsvOptions), assign.readCSV(driver.swaps)]);
    console.log("Read " + rows.length + " rows from " + driver.input);
    const invertedSwaps = {};
    swapRows.forEach(function (swapRow) {
        invertedSwaps[swapRow["Supplied name"]] = {preferred: swapRow["Preferred name"], supplied: swapRow["Supplied name"], comments: swapRow.Comments};
    });
    const lookups = assign.collectLookups(rows, driver, invertedSwaps);

    const assigner = await nameAssigner.make({dumpsDb: driver.dumpsDb, inatTaxa: driver.inatTaxa, col: driver.col, offline});
    const resolutions = await assigner.resolve(lookups.map(lookup => lookup.query));

    const unmappedTaxa = {};
    const methods = {};
    const review = [];
    const reviewed = new Set();
    const assignedIds = [];
    lookups.forEach(function (lookup, i) {
        const s = lookup.strategyRec;
        const row = lookup.row;
        const resolution = resolutions[i];
        methods[resolution.method] = (methods[resolution.method] ?? 0) + 1;
        if (resolution.review && !reviewed.has(resolution)) {
            reviewed.add(resolution);
            review.push({name: lookup.iNatName, ...resolution.review});
        }
        if (resolution.id) {
            assign.assignField(row, s.iNatId, resolution.id);
            assign.assignField(row, s.assignedINatName, resolution.name);
            if (s.assignRanks) {
                assigner.assignRanks(resolution.id, row, s.assignRanks, lookup.scientificName);
            }
            assignedIds.push(resolution.id);
            row[s.nameStatus] = resolution.nameStatus;
        } else {
            assign.assignField(row, s.iNatId, 0);
            assign.assignField(row, s.assignedINatName, "");
            row[s.nameStatus] = "unknown";
            unmappedTaxa[lookup.iNatName] = {scientificName: lookup.scientificName};
        }
    });
    const taxaRows = await assigner.taxa(assignedIds);

    await assign.writeCSV(driver.output, assign.unionKeys(rows), rows);
    await assign.writeCSV(driver.taxa, ["id", "parentId", ...Object.keys(common.newRecordTransform)], taxaRows);

    const unmapped = Object.keys(unmappedTaxa);
    if (unmapped.length > 0) {
        console.log("Listing " + unmapped.length + " unmapped taxa:");
        const unmappedRows = unmapped.map(function (key) {
            const scientificName = unmappedTaxa[key].scientificName;
            console.log(key + ", original name " + scientificName);
            return {taxonName: key, originalName: scientificName};
        });
        await assign.writeCSV(driver.mismatches, ["taxonName", "originalName"], unmappedRows);
    }
    if (review.length > 0) {
        await assign.writeCSV(driver.review, Object.keys(review[0]), review);
    }
    await assigner.close();
    assign.writeDriver(driverOut, driver);
    const clientStats = assigner.stats.client;
    console.log("Assigned " + lookups.length + " names by method: " + JSON.stringify(methods));
    console.log("iNaturalist API: " + clientStats.requests + " requests, " + clientStats.fetched + " documents fetched, " +
        clientStats.cached + " read from the cache. " + review.length + " names to review. Took " +
        Math.round((Date.now() - start) / 1000) + " s");
};

module.exports = assign;

if (require.main === module) {
    try {
        const {driver, offline, driverOut} = assign.parseDriver(process.argv.slice(2));
        assign.run(driver, offline, driverOut).catch(function (e) {
            console.log("Error assigning names: ", e);
            process.exitCode = 1;
        });
    } catch (e) {
        console.log(e.message);
        process.exitCode = 1;
    }
}
