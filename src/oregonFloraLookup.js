/* eslint-env node */
"use strict";

// Look up in OregonFlora (https://oregonflora.org) each taxon of the Oregon Nursery Native Plants lists, as assigned to
// iNaturalist's taxa by assignBNames.js, and mark those of the Grow Natives collection whose garden page may be linked
// to. Adds to data/b-team/Oregon Nursery Native Plants/All Nurseries-assigned-taxa.csv the columns
//     OregonNativeTaxonId - the id of OregonFlora's accepted taxon of the name, as its search page would redirect to,
//         e.g. https://oregonflora.org/taxa/index.php?taxon=4890 - empty if its search finds no taxon of that name
//     GrowNative - 1 if the taxon is listed in the Grow Natives collection, and OregonFlora's garden page for it,
//         e.g. https://oregonflora.org/taxa/garden.php?taxon=4890, holds a garden description
// Run as
//     node src/oregonFloraLookup.js
// Any columns of these names already held are replaced, so that it may be run again.

const fluid = require("infusion");
const path = require("path");
const hortis = fluid.registerNamespace("hortis");

require("./dataProcessing/readCSV.js");
require("./dataProcessing/readCSVwithoutMap.js");
require("./dataProcessing/writeCSV.js");

const dataDir = path.join(__dirname, "../data/b-team/Oregon Nursery Native Plants");
const taxaFile = path.join(dataDir, "All Nurseries-assigned-taxa.csv");
const growNativesFile = path.join(dataDir, "Grow_Natives_Complete_Collection_20261203.csv");

const searchAPI = "https://oregonflora.org/taxa/rpc/api.php?search=";
const taxonAPI = "https://oregonflora.org/taxa/rpc/api.php?taxon=";
// Requests in flight at once
const concurrency = 8;

/**
 * Read a CSV file.
 * @param {String} inputFile - The path of the file
 * @return {Promise<Object>} A promise for the rows and headers of the file
 */
hortis.readCSVRows = function (inputFile) {
    const reader = hortis.csvReaderWithoutMap({inputFile});
    return reader.completionPromise;
};

/**
 * Fetch a JSON document, retrying a few times on failure.
 * @param {String} url - The URL of the document
 * @return {Promise<any>} A promise for the parsed document, or `null` if the response could not be parsed
 */
hortis.fetchJSON = async function (url) {
    let togo;
    let attempt = 0;
    let done = false;
    while (!done) {
        try {
            const response = await fetch(url);
            const text = await response.text();
            try {
                togo = JSON.parse(text);
            } catch (e) {
                togo = null;
            }
            done = true;
        } catch (e) {
            ++attempt;
            if (attempt >= 4) {
                throw e;
            } else {
                await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
            }
        }
    }
    return togo;
};

/**
 * Find OregonFlora's taxon of a name, as its search page would - the only taxon found, or, for surety, the one found
 * whose name is exactly the name sought - and resolve it to its accepted taxon, if it is a synonym.
 * @param {String} name - The scientific name
 * @return {Promise<Object|null>} A promise for the taxon found, holding `tid`, the id of the accepted taxon, and
 * `scinames`, its name and the name sought, or `null`
 */
hortis.oregonFloraTaxon = async function (name) {
    const results = await hortis.fetchJSON(searchAPI + encodeURIComponent(name)) || [];
    const exact = results.filter(result => result.sciname === name);
    const found = exact.length === 1 ? exact[0] : (results.length === 1 ? results[0] : null);
    let togo = null;
    if (found) {
        const accepted = found.tidaccepted ? await hortis.fetchJSON(taxonAPI + found.tidaccepted) : found;
        togo = {tid: String(found.tidaccepted || found.tid), scinames: [name, found.sciname, accepted && accepted.sciname]};
    }
    return togo;
};

/**
 * Write an iNaturalist name of a subspecies or variety as OregonFlora writes it, e.g. "Holodiscus discolor microphyllus"
 * as "Holodiscus discolor var. microphyllus".
 * @param {String} name - The iNaturalist name
 * @param {String} rank - The rank to mark, "subspecies" or "variety"
 * @return {String} The name, with its rank marked, if it is of a subspecies or variety
 */
hortis.rankedName = function (name, rank) {
    const marker = {subspecies: "subsp.", variety: "var."}[rank];
    const words = name.split(" ");
    return marker && words.length === 3 ? [words[0], words[1], marker, words[2]].join(" ") : name;
};

/**
 * Determine whether OregonFlora's garden page for a taxon holds a garden description.
 * @param {String} tid - The id of the taxon
 * @return {Promise<Boolean>} A promise for `true` if the taxon's garden page holds a description
 */
hortis.hasGardenPage = async function (tid) {
    const taxon = await hortis.fetchJSON(taxonAPI + tid + "&type=garden");
    return !!(taxon && String(taxon.gardenId) === tid && taxon.gardenDescription);
};

/**
 * Apply an asynchronous function to each of a list of items, with a bounded number in flight at once.
 * @param {any[]} items - The items
 * @param {Function} func - The function, returning a promise
 * @return {Promise<any[]>} A promise for the results, in the order of the items
 */
hortis.mapConcurrently = async function (items, func) {
    const togo = new Array(items.length);
    let next = 0;
    const worker = async function () {
        while (next < items.length) {
            const index = next++;
            togo[index] = await func(items[index], index);
        }
    };
    await Promise.all(fluid.generate(concurrency, () => worker(), true));
    return togo;
};

const main = async function () {
    const taxa = await hortis.readCSVRows(taxaFile);
    const growNatives = await hortis.readCSVRows(growNativesFile);
    const growNames = new Set(growNatives.rows.map(row => row.ScientificName.trim()));
    const start = Date.now();
    let found = 0, grown = 0, unverified = 0;
    const listed = new Set();
    await hortis.mapConcurrently(taxa.rows, async function (row) {
        // iNaturalist's ranks of infraspecific taxa do not always agree with OregonFlora's, so both are tried
        const taxon = await hortis.oregonFloraTaxon(row.iNaturalistTaxonName) ||
            await hortis.oregonFloraTaxon(hortis.rankedName(row.iNaturalistTaxonName, row.rank)) ||
            await hortis.oregonFloraTaxon(hortis.rankedName(row.iNaturalistTaxonName, row.rank === "variety" ? "subspecies" : "variety"));
        row.OregonNativeTaxonId = taxon ? taxon.tid : "";
        row.GrowNative = "";
        if (taxon) {
            ++found;
            const name = taxon.scinames.find(name => growNames.has(name));
            if (name) {
                listed.add(name);
                if (await hortis.hasGardenPage(taxon.tid)) {
                    row.GrowNative = "1";
                    ++grown;
                } else {
                    ++unverified;
                    console.log("Garden page of " + row.iNaturalistTaxonName + " (" + taxon.tid + ") holds no description");
                }
            }
        }
    });
    console.log("Looked up " + taxa.rows.length + " taxa in " + (Date.now() - start) + " ms: found " + found +
        ", of which " + grown + " are Grow Natives with garden pages, and " + unverified + " Grow Natives without");
    const missing = [...growNames].filter(name => !listed.has(name));
    console.log(missing.length + " of " + growNames.size + " Grow Natives are not among the taxa: " + missing.join(", "));
    const headers = taxa.headers.filter(header => header !== "OregonNativeTaxonId" && header !== "GrowNative")
        .concat(["OregonNativeTaxonId", "GrowNative"]);
    await hortis.writeCSV(taxaFile, headers, taxa.rows, fluid.promise());
};

// Run only when invoked as a script, so that src/oregonFloraNames.js may use the lookup
if (require.main === module) {
    main().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}
