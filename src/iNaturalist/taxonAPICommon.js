/* eslint-env node */

"use strict";

// Definitions shared by the two routes to the iNaturalist taxonomy - the API route of taxonAPI.js (Infusion 4) and
// iNatClient.js (plain JavaScript), and the dump route of dumpResolver.js. Plain JavaScript, with no Infusion, so that
// the plain routes need none. taxonAPI.js re-exports these under the hortis namespace for its older users.

const common = {};

// The Linnaean ranks, from kingdom down, under which ranks are assigned into rows
common.ranks = Object.freeze(require("../../data/ranks.json"));

// The ranks of the taxa stored, together with their parents, in a taxa table written by assignBNames.js - a taxon's
// parent is its nearest ancestor of one of these ranks. Includes epifamily so that bees can be included as
// [Epifamily Anthophila]
common.storeRanks = Object.freeze(["stateofmatter", "kingdom", "phylum", "subphylum", "class", "order", "epifamily", "family", "genus"]);

// The id of the root taxon "Life", which alone has no parent
common.lifeId = "48460";

// Normalisation table of phyla onto iNat's preferred ones - this is done when intercepting a name query to ensure
// we don't throw out a query result because of a phylum mismatch - most obsolete funga arose in the BC CDC dataset
common.iNatPhyla = Object.freeze({
    "Bacillariophyta": "Ochrophyta",
    "Anthophyta": "Tracheophyta",
    "Filicinophyta": "Tracheophyta",
    "Lycophyta": "Tracheophyta",
    "Sphenophyta": "Tracheophyta",
    "Coniferophyta": "Tracheophyta",
    "Craniata": "Chordata",
    "Hepatophyta": "Marchantiophyta",
    "Zygomycota": "Mucoromycota",
    "Amoebozoa": "Mycetozoa" // BC CDC has this but some also remain behind in Mycetozoa
});

/**
 * Map a phylum name onto the one iNaturalist uses
 * @param {String} [phylum] - A phylum name, possibly obsolete
 * @return {String} iNaturalist's name for the phylum, or the name as supplied if it has no other
 */
common.adaptPhylum = function (phylum) {
    return common.iNatPhyla[phylum] ?? phylum;
};

/**
 * Normalise a supplied name for lookup in the iNaturalist taxonomy, removing qualifiers such as "sp.", "var." or
 * "cf." and subgenus names, and normalising hybrid signs
 * @param {String} name - The name as supplied
 * @return {String} The sanitized name
 */
common.sanitizeSpeciesName = function (name) {
    name = name.trim();
    // Examples such as Blidingia spp., including Blidingia minima var. vexata
    [" sp.", " spp.", "?", " / ", " x "].forEach(function (toRemove) {
        const index = name.indexOf(toRemove);
        // Special exception to allow us to process Myxicola sp.A and sp.B, as well as Haliclona sp.1 and sp.2 etc.
        if (index !== -1 && !name.match(/sp\.[A-Z0-9]/)) {
            name = name.substring(0, index);
        }
    });
    name = name.replace("�", "ue"); // normalise mangled umlauts
    name = name.replace(/ (\(.*\))/g, ""); // Remove subgenus names
    name = name.replace(/ ('.*')/g, "");
    name = name.replace(" ssp.", "");
    name = name.replace(" subs.", "");
    name = name.replace(" subsp.", "");
    name = name.replace(" grp.", "");
    name = name.replace(" grp", "");
    name = name.replace(" group", "");
    name = name.replace(" nr ", " ");
    name = name.replace(" var.", "");
    name = name.replace(" ined.", "");
    name = name.replace(" etc.", "");
    name = name.replace(" aff.", "");
    name = name.replace(" agg.", "");
    name = name.replace(" s.lat.", "");
    name = name.replace(" s. lat.", "");
    name = name.replace(" f.", "");
    name = name.replace(" species complex", "");
    name = name.replace(" complex", "");
    name = name.replace(" cf. ", " ");
    name = name.replace(" cfr. ", " ");
    name = name.replace(" cf ", " ");
    name = name.replace(" ?", " ");
    name = name.replace(" x ", " × "); // No space to catch initial x
    name = name.replace(/^x /, "× ");
    return name;
};

// Fields of a taxon document from the API copied into rows by marmalise.js, keyed by the field written
common.recordTransform = Object.freeze({
    "wikipediaSummary": "wikipedia_summary",
    "commonName": "preferred_common_name",
    "iNaturalistTaxonId": "id",
    "iNaturalistTaxonImage": "default_photo.medium_url"
});

// Fields of a taxon document from the API written into a taxa table by assignBNames.js, keyed by the field written
common.newRecordTransform = Object.freeze({
    iNaturalistTaxonName: "name",
    commonName: "preferred_common_name",
    rank: "rank",
    iNaturalistTaxonImage: "default_photo.medium_url"
});

/**
 * Get a value at a dotted path within a structure
 * @param {Object} root - The structure
 * @param {String} path - The path, e.g. "default_photo.medium_url"
 * @return {any} The value at the path, or `undefined` if there is none
 */
common.getPath = function (root, path) {
    return path.split(".").reduce((value, segment) => value?.[segment], root);
};

/**
 * Copy fields of a taxon document into a row, for each field of a transform which the row does not already hold
 * @param {Object} transform - Map of the field written to the path in the document from which it is read
 * @param {Object} row - The row to receive the fields
 * @param {Object} fullRecord - The taxon document
 */
common.addTaxonInfo = function (transform, row, fullRecord) {
    Object.entries(transform).forEach(function ([target, path]) {
        if (row[target] === undefined) {
            row[target] = common.getPath(fullRecord, path);
        }
    });
};

/**
 * Return the ids of a taxon's ancestors, nearest first
 * @param {Object} taxonDoc - A taxon document holding `ancestry`, its ancestors' ids from the root separated by "/"
 * @return {String[]} The ancestors' ids, starting with the parent
 */
common.parentTaxaIds = function (taxonDoc) {
    return taxonDoc.ancestry ? taxonDoc.ancestry.split("/").reverse() : [];
};

/**
 * Capitalize the first letter of a string
 * @param {String} string - The string
 * @return {String} The string with its first letter capitalized
 */
common.capitalize = function (string) {
    return string.charAt(0).toUpperCase() + string.slice(1);
};

/**
 * Extract the specific epithet from a species name
 * @param {String} name - A species name, e.g. "Crataegus laevigata"
 * @return {String} Its second word, e.g. "laevigata"
 */
common.extractSpeciesName = function (name) {
    const words = name.split(" ");
    return words[1];
};

/**
 * Find the genus part shared by two names, if each holds the whole of it - see
 * https://claude.ai/chat/edbdf9bc-1bb1-490f-99c4-19d8aff5ff22
 * @param {String} a - One name
 * @param {String} b - The other name
 * @return {String} The shared leading part ending at a word boundary, or "" if there is none
 */
common.genusMatch = function (a, b) {
    let i = 0;
    const len = Math.min(a.length, b.length);
    while (i < len && a[i] === b[i]) {
        i++;
    }
    const aEnded = i === a.length;
    const bEnded = i === b.length;
    let togo;
    if (aEnded && bEnded) {
        // Identical strings — the whole thing is the prefix (genus name alone)
        togo = a;
    } else if ((aEnded || bEnded) && /\s/.test((aEnded ? b : a)[i])) {
        // One string is a prefix of the other, and the longer one has whitespace here
        togo = a.slice(0, i);
    } else {
        // Diverged mid-match, or the shorter string is a truncated word - walk back to the last whitespace
        let j = i;
        while (j > 0 && !/\s/.test(a[j - 1])) {
            j--;
        }
        togo = j > 0 ? a.slice(0, j - 1) : "";
    }
    return togo;
};

// Bits of the score of a name match - see common.nameMatchScore
common.scoreBits = Object.freeze({
    exactName: 1024,
    exactMatchedTerm: 512,
    prefix: 256,
    rank: 128,
    phylum: 2048
});

/**
 * Score a result of iNaturalist's autocomplete API against a name query, apart from its phylum. Highest iNat rank is
 * 100 for Life - we want the most specific taxon of those selected.
 * @param {Object} result - The result, holding `name`, `matched_term`, `rank` and `rank_level`
 * @param {Object} query - The query, holding `name` and optionally `rank`
 * @return {Number} The score, without the phylum bit
 */
common.nameMatchScore = function (result, query) {
    const bits = common.scoreBits;
    // Extra branch in result.name copes with Pentagramma triangularis -> Pentagramma triangularis triangularis
    // Extra top branch copes with Halictus with null rank
    let score = (query.name === result.name ? bits.exactName : 0) +
        (query.name === result.matched_term ? bits.exactMatchedTerm : 0) +
        ((result.name.startsWith(query.name) || query.name.startsWith(result.name)) ? bits.prefix : 0) +
        (128 - result.rank_level);
    // An exact name match is more important than a rank match
    if (query.rank && query.rank === result.rank) {
        score |= bits.rank;
    }
    return score;
};

/**
 * Whether a result scored by `common.nameMatchScore` is close enough to the query for its phylum to be checked
 * @param {Number} score - The result's score
 * @param {Object} result - The result
 * @param {Object} query - The query
 * @return {Boolean} `true` if the query has a phylum and the result matches its name exactly or nearly
 */
common.shouldCheckPhylum = function (score, result, query) {
    const bits = common.scoreBits;
    return !!query.phylum && (!!(score & (bits.exactName | bits.exactMatchedTerm | bits.prefix)) ||
        !!common.genusMatch(query.name, result.name));
};

/**
 * Count the results sharing the top score, after the first
 * @param {Object[]} results - Results sorted into descending order of `$score`
 * @return {Number} The number of further results whose score equals the first's
 */
common.topScoreRun = function (results) {
    let highest = -Infinity,
        run = 0,
        ended = false;
    for (let i = 0; i < results.length && !ended; ++i) {
        const score = results[i].$score;
        if (score > highest) {
            highest = score;
        } else if (score === highest) {
            ++run;
        } else {
            ended = true;
        }
    }
    return run;
};

/**
 * Make the document cached for a name query from its best scored result
 * @param {Object} record - The best result, with its `$score` and any `$ambiguous` rival
 * @param {Object} query - The query, holding `name`
 * @return {Object} The document, holding `name`, `matched_term`, `rank`, `id`, `ambiguousNameMatch`, `phylumMatch`
 * and `nameStatus` - "accepted" if the query is the taxon's name, "unaccepted" if it is another name of the taxon,
 * otherwise "invalid", for a partial or fuzzy match
 */
common.nameQueryDoc = function (record, query) {
    const doc = {
        name: record.name,
        matched_term: record.matched_term,
        rank: record.rank,
        id: record.id,
        ambiguousNameMatch: !!record.$ambiguous,
        phylumMatch: !!(record.$score & common.scoreBits.phylum)
    };
    doc.nameStatus = doc.matched_term === query.name ? (doc.name === query.name ? "accepted" : "unaccepted") : "invalid";
    return doc;
};

/**
 * The key under which a name query is cached in the table iNatTaxaName
 * @param {Object} query - The query, holding `name` and optionally `phylum` and `rank`
 * @return {String} The key, e.g. "Crataegus laevigata|phylum=Tracheophyta|rank=species"
 */
common.nameQueryKey = function (query) {
    let key = query.name;
    if (query.phylum) {
        key += "|phylum=" + query.phylum;
    }
    if (query.rank) {
        key += "|rank=" + query.rank;
    }
    return key;
};

/**
 * Assign the ranks of a taxon's lineage into a structure. A rank of "complex" is considered to be "species".
 * @param {Object[]} lineage - Documents of the taxon and its ancestors, each holding `name` and `rank`, the taxon first
 * @param {Object} rankTarget - The structure to receive the ranks. If `fields` is not set, any existing rank fields
 * (either capitalised or uncapitalised) in this structure will be overwritten - otherwise those listed in `fields` will
 * be, as well as any uncapitalised rank fields already present
 * @param {String[]} [fields] - [optional] Uncapitalised ranks to be assigned
 * @param {String} [scientificName] - [optional] The taxon's primary name, for logging
 * @return {Object} The structure `rankTarget` with ranks filled in
 */
common.assignRanks = function (lineage, rankTarget, fields, scientificName) {
    const indexed = {};
    const taxonIsComplex = lineage[0].rank === "complex";
    lineage.forEach(function (doc) {
        // Prevent issue of 17/10/23 where name of complex got assigned as name of species
        const rank = common.capitalize(taxonIsComplex && doc.rank === "complex" ? "species" : doc.rank);
        indexed[rank] = rank === "Species" ? common.extractSpeciesName(doc.name) : doc.name;
    });
    common.ranks.forEach(function (lowRank) {
        const rank = common.capitalize(lowRank);
        const targetRank = lowRank in rankTarget ? lowRank : (fields ? lowRank : rank);
        if (fields && fields.includes(targetRank) || targetRank in rankTarget) {
            const thisRank = indexed[rank];
            const oldTarget = rankTarget[targetRank];
            if (thisRank && oldTarget && oldTarget !== thisRank) {
                console.log("Replacing " + targetRank + " " + oldTarget + " with " + thisRank + " for taxon " + scientificName);
            }
            rankTarget[targetRank] = thisRank || "";
        }
    });
    return rankTarget;
};

module.exports = common;
