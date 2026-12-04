/* eslint-env node */

"use strict";

// Write the JavaScript name pipeline's answers for a list of names as JSON, for the R package taxonomy.assignr to check
// its port against - its tests/testthat/test-conformance.R. For each name, as assignBNames.js would look it up: the
// sanitized name, the dump resolution, the offline assignment and the ranks assigned; and the taxa table of the ids
// assigned. Runs offline, with an empty cache of iNaturalist's responses in a scratch directory, so makes no requests.
//
//   node scripts/taxonomy-dumps/conformanceFixture.js --input <names.csv> --name scientificName --phylumField phylum
//       [--rankField taxonRank] --dumpsDb <taxonomy-dumps.sqlite3> --scratch <directory> -o <fixture.json>

const fs = require("fs");
const path = require("path");
const {parseArgs} = require("util");
const Papa = require("papaparse");

const common = require("../../src/iNaturalist/taxonAPICommon.js");
const dumpResolver = require("../../src/iNaturalist/dumpResolver.js");
const nameAssigner = require("../../src/iNaturalist/nameAssigner.js");

// The ranks of the DwCA strategy of assignBNames.js
const dwcaRanks = ["kingdom", "phylum", "subphylum", "class", "subclass", "superorder", "order", "infraorder",
    "superfamily", "family", "subfamily", "tribe", "genus", "species", "subspecies", "variety", "hybrid"];

// Names whose sanitizing exercises each of its rules
const sanitizeCases = ["  Carex sp. ", "Blidingia spp.", "Myxicola sp.A", "Haliclona sp.1", "Salix ?", "Salix / Populus",
    "Typha x glauca", "x Elyleymus", "Galium (Galium) aparine", "Rubus 'Himalayan Giant'", "Poa annua ssp. annua",
    "Poa annua subs. annua", "Poa annua subsp. annua", "Carex grp.", "Carex grp", "Carex group", "Carex nr pachystachya",
    "Rosa nutkana var. hispida", "Carex ined.", "Carex etc.", "Carex aff. obnupta", "Rubus agg.", "Carex s.lat.",
    "Carex s. lat.", "Rosa f. alba", "Taraxacum officinale species complex", "Carex complex", "Carex cf. obnupta",
    "Carex cfr. obnupta", "Carex cf obnupta", "Carex obnupta ?", "M�ller", "Agrostis  stolonifera"];

/**
 * Write the fixture
 * @param {Object} args - The parsed command line
 * @return {Promise} A promise which resolves once the fixture is written
 */
const main = async function (args) {
    const rows = Papa.parse(fs.readFileSync(args.input, "utf8"), {header: true, skipEmptyLines: true}).data;
    const queries = rows.map(row => ({
        raw: row[args.name],
        name: common.sanitizeSpeciesName(row[args.name]),
        phylum: common.adaptPhylum(row[args.phylumField]),
        rank: args.rankField ? row[args.rankField] || undefined : undefined
    }));
    const assigner = await nameAssigner.make({
        dumpsDb: args.dumpsDb,
        offline: true,
        client: {dbFile: path.join(args.scratch, "empty-cache.sqlite3")}
    });
    const resolvers = new Map();
    const names = [];
    for (const query of queries) {
        if (!resolvers.has(query.phylum)) {
            resolvers.set(query.phylum, await dumpResolver.load({db: args.dumpsDb, phylum: query.phylum}));
        }
        const dump = resolvers.get(query.phylum).resolve(query.name, query.rank, true);
        const [assigned] = await assigner.resolve([{name: query.name, phylum: query.phylum, rank: query.rank}]);
        names.push({
            raw: query.raw, name: query.name, phylum: query.phylum, rank: query.rank ?? null,
            method: dump.method, id: dump.id ?? null, iNaturalistTaxonName: dump.iNaturalistTaxonName ?? null,
            candidates: dump.candidates.join(";"), note: dump.note,
            assignedId: assigned.id ?? null, assignedName: assigned.name ?? null,
            assignedStatus: assigned.nameStatus ?? null,
            ranks: assigned.id ? assigner.assignRanks(assigned.id, {}, dwcaRanks) : null
        });
    }
    const taxa = await assigner.taxa(names.map(name => name.assignedId).filter(id => id));
    const fixture = {
        dumps: dumpResolver.readDbMeta(args.dumpsDb),
        sanitize: sanitizeCases.map(name => ({name, sanitized: common.sanitizeSpeciesName(name)})),
        names,
        taxa: taxa.map(row => ({id: row.id, parentId: row.parentId ?? null, iNaturalistTaxonName: row.iNaturalistTaxonName,
            rank: row.rank}))
    };
    fs.writeFileSync(args.o, JSON.stringify(fixture, null, 1));
    await assigner.close();
    resolvers.forEach(resolver => resolver.close());
    console.log("Wrote " + names.length + " names and " + taxa.length + " taxa to " + args.o);
};

main(parseArgs({options: {
    input: {type: "string"}, name: {type: "string"}, phylumField: {type: "string"}, rankField: {type: "string"},
    dumpsDb: {type: "string"}, scratch: {type: "string"}, o: {type: "string", short: "o"}
}}).values).catch(function (error) {
    console.log("Error writing fixture: ", error);
    process.exitCode = 1;
});
