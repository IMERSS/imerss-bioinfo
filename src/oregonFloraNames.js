/* eslint-env node */
"use strict";

// Resolve each plant taxon of a taxa table to OregonFlora's accepted name for it, through OregonFlora's search, as
// src/oregonFloraLookup.js does - so that obp-private's R/oregon-flora-establishment.R may align with OregonFlora's
// checklist those taxa whose iNaturalist names the checklist does not hold, e.g. "Frangula californica", which
// OregonFlora accepts as "Rhamnus californica". Writes data/b-team/Oregon Nursery Native Plants/OregonFlora-names.csv,
// with columns id, iNaturalistTaxonName, oregonFloraTaxonId and oregonFloraName, for each plant taxon of species rank
// or below which OregonFlora's search finds.
// Run from the root of this checkout as
//     node src/oregonFloraNames.js ../obp-private/tabular_data/plant-pollinators-Atlas-assigned-taxa.csv

const fluid = require("infusion");
const path = require("path");
const hortis = fluid.registerNamespace("hortis");

require("./oregonFloraLookup.js");

const outFile = path.join(__dirname, "../data/b-team/Oregon Nursery Native Plants/OregonFlora-names.csv");
// The id of Plantae, of which the taxa resolved are descendants
const plantaeId = "47126";
const alignedRanks = new Set(["species", "subspecies", "variety", "form", "hybrid"]);

/**
 * Determine whether a taxon descends from a given taxon.
 * @param {Object} row - The taxon's row
 * @param {Object<String, Object>} rowById - The rows of the taxa table, by id
 * @param {String} ancestorId - The id of the ancestor
 * @return {Boolean} `true` if the taxon descends from the ancestor
 */
hortis.descendsFrom = function (row, rowById, ancestorId) {
    let move = row;
    while (move && move.id !== ancestorId) {
        move = rowById[move.parentId];
    }
    return !!move;
};

/**
 * Resolve a taxon to OregonFlora's accepted taxon, trying its name as iNaturalist writes it, then with its rank marked
 * as OregonFlora writes it - see hortis.rankedName.
 * @param {Object} row - The taxon's row
 * @return {Promise<Object|null>} A promise for OregonFlora's taxon, as found by hortis.oregonFloraTaxon, or `null`
 */
hortis.resolveOregonFlora = async function (row) {
    const name = row.iNaturalistTaxonName;
    return await hortis.oregonFloraTaxon(name) ||
        await hortis.oregonFloraTaxon(hortis.rankedName(name, "subspecies")) ||
        await hortis.oregonFloraTaxon(hortis.rankedName(name, "variety"));
};

const main = async function () {
    const taxaFile = process.argv[2];
    const taxa = await hortis.readCSVRows(taxaFile);
    const rowById = Object.fromEntries(taxa.rows.map(row => [row.id, row]));
    const plants = taxa.rows.filter(row => alignedRanks.has(row.rank) && hortis.descendsFrom(row, rowById, plantaeId));
    const start = Date.now();
    const resolved = await hortis.mapConcurrently(plants, async function (row) {
        const taxon = await hortis.resolveOregonFlora(row);
        // The accepted name is the last of the names the lookup found
        return taxon ? {id: row.id, iNaturalistTaxonName: row.iNaturalistTaxonName, oregonFloraTaxonId: taxon.tid,
            oregonFloraName: taxon.scinames.filter(name => name).pop()} : null;
    });
    const rows = resolved.filter(row => row);
    console.log("Resolved " + rows.length + " of " + plants.length + " plant taxa in " + (Date.now() - start) + " ms");
    await hortis.writeCSV(outFile, ["id", "iNaturalistTaxonName", "oregonFloraTaxonId", "oregonFloraName"], rows, fluid.promise());
};

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
