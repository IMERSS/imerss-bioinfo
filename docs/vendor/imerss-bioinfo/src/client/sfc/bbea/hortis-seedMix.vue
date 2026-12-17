<fluid-import src="../core/hortis-icons.vue"></fluid-import>
<fluid-import src="../core/hortis-taxonListView.vue"></fluid-import>
<script src="%@popperjs/core/dist/umd/popper-lite.min.js" fluid-client data-fl-scope="global"></script>
<script src="../../js/colour.js" data-fl-scope="global"></script>
<script src="../../js/i6/imerss-core.js"></script>
<script src="../../js/i6/tooltip.js"></script>
<script src="../../js/i6/bbea/mfShell.js"></script>
<script src="../../js/i6/libreMap.js"></script>
<script src="../../js/i6/bbea/imerss-bbea.js"></script>
<script src="../../js/i6/filters.js"></script>
<script src="../../js/i6/bbea/ecoregions.js"></script>
<script>
"use strict";

// Evaluates the habitat for bees provided by a seed mix of plants, starting from those established on a site
fluid.def("hortis.seedMix", {
    $layers: ["hortis.icons", "hortis.bbeaView"],
    tabId: "seed",
    // Number of candidate plants listed before the user asks to see them all
    shortListLength: 60,
    pkg: "{vizLoader}.pkg",
    // Observations passing every filter but not the bee and plant selections - those passing the filters which select a
    // place, e.g. a region, define the site, on which the plants recorded are established
    siteObs: "{vizLoader}.filteredObs",
    // The filters which select a place, and all the filters of the observations
    siteFilters: "{vizLoader hortis.siteFilter}",
    obsFilters: "{vizLoader hortis.obsFilter}",
    siteDefined: "$compute:hortis.seedMix.siteDefined({self}.siteFilters)",
    // The region fields holding the ecoregion of each record - a record of the US by its Level III ecoregion, one of
    // British Columbia by its ecoprovince
    ecoregionFields: ["US Ecoregions Level III", "BC Ecoprovinces"],
    // The tiling of the data's extent by its ecoregions, if its package holds one, and the ecoregions touched by each
    // region - see ecoregions.js
    ecoregionTiling: "$compute:hortis.seedMix.ecoregionTiling({self}.pkg)",
    regionEcoregions: "$compute:hortis.ecoregions.regionEcoregions({vizLoader}.regionIndirectionRows)",
    // The ecoregions of the site, or null if no site is defined, or one is of a whole state, or none can be found - see
    // hortis.seedMix.siteEcoregions
    siteEcoregions: "$compute:hortis.seedMix.siteEcoregions({self}.siteFilters, {self}.regionEcoregions, {self}.ecoregionTiling)",
    ecoregionPredicates: {
        $compute: {
            func: "hortis.ecoregions.predicates",
            args: ["{self}.siteEcoregions", "{vizLoader}.regionIndirectionRows", "{self}.ecoregionFields"],
            equiv: "hortis.obsFilters.samePredicates"
        }
    },
    // Observations passing every filter other than those selecting a place, e.g. of phenology or elevation, and lying
    // within the ecoregions of the site, if it has any - the data over which the network of plants and their bees is
    // drawn, which so answers to all the filters but the site, and to the site only through its ecoregions
    contextPredicates: {
        $compute: {
            func: "hortis.seedMix.contextPredicates",
            args: ["{self}.obsFilters", "{self}.ecoregionPredicates"],
            equiv: "hortis.obsFilters.samePredicates"
        }
    },
    contextObs: "$compute:hortis.obsFilters.select({self}.pkg, {self}.contextPredicates)",
    rowById: "{vizLoader}.taxa.rowById",
    // The plants identified only above species which are hidden, since species within them are recorded - see
    // hortis.seedMix.hiddenHigherTaxa
    hiddenPlants: "$compute:hortis.seedMix.hiddenHigherTaxa({self}.rowById)",
    network: "$compute:hortis.seedMix.computeNetwork({self}.pkg, {self}.contextObs, {self}.rowById, {self}.hiddenPlants)",
    established: "$compute:hortis.seedMix.computeEstablished({self}.pkg, {self}.siteObs, {self}.rowById, {self}.siteDefined, {self}.hiddenPlants)",
    // The plants introduced in the states of the site, or of the observations if no site is defined - listed apart
    introduced: "$compute:hortis.seedMix.computeIntroduced({self}.pkg, {self}.network, {self}.siteDefined, {self}.siteObs, {self}.contextObs)",
    // `true` if only native plants are listed and counted in the mix - the default - or `false` if introduced plants
    // are too, listed in a section of their own. Chosen by the radio buttons above the list
    nativeOnly: true,
    allPlants: "$compute:hortis.seedMix.not({self}.nativeOnly)",
    // The plants left out of the mix - the introduced plants, whilst only native plants are chosen
    excluded: "$compute:hortis.seedMix.excluded({self}.nativeOnly, {self}.introduced)",
    note: "$compute:hortis.seedMix.note({self}.established, {self}.siteEcoregions)",
    // Hashes to true of the ids of established plants which the user has unticked, and of further plants they have ticked
    removed: {
        $reactiveRoot: {}
    },
    added: {
        $reactiveRoot: {}
    },
    // Markup to be shown beside plants in the list, as a hash of plant species id to its markup - none by default. A
    // layer laid over the evaluator may supply it, e.g. hortis.oregonNursery.seedMix, which marks the plants available
    // from Oregon's native plant nurseries
    plantAnnotations: {},
    // Bound two-way to the search box
    query: "",
    showAll: false,
    // Bumped to rerender the plant list when the selection is reset
    listVersion: 0,
    output: "$compute:hortis.seedMix.output({self}.active, {self}.network, {self}.established, {self}.removed, {self}.added, {self}.excluded)",
    listSlot: {
        $component: {
            $layers: "hortis.verbatimSlot",
            markup: `$compute:hortis.seedMix.listMarkup({seedMix}, {seedMix}.active, {seedMix}.network, {seedMix}.established,
                {seedMix}.introduced, {seedMix}.nativeOnly, {seedMix}.plantAnnotations, {seedMix}.query, {seedMix}.showAll, {seedMix}.listVersion)`
        }
    },
    readSlot: {
        $component: {
            $layers: "hortis.verbatimSlot",
            markup: "{seedMix}.output.readMarkup"
        }
    },
    chartSlot: {
        $component: {
            $layers: "hortis.verbatimSlot",
            markup: "{seedMix}.output.chartMarkup"
        }
    },
    // The bees the mix supports, as rows of a taxon list - see hortis.taxonListView.computeRows
    supportedRows: "$compute:hortis.seedMix.supportedRows({self}.active, {self}.network, {self}.established, {self}.removed, {self}.added, {self}.excluded)",
    // The bees the mix supports, beneath the chart of support by family, as the Bee list shows them, always by family
    beeList: {
        $component: {
            $layers: "hortis.taxonListView",
            // Shown with the evaluator, rather than as a tab of its own, and so never chosen by the download button
            tabId: "seed-bees",
            active: "{seedMix}.active",
            inactive: false,
            noun: "bee",
            colourByFamily: true,
            arrange: "family",
            countScope: "on plants in the mix, under the current filters",
            emptyText: "No bees are supported by the plants in the mix.",
            listRows: "{seedMix}.supportedRows",
            view: {
                $component: {
                    template: `<div class="mf-seed-bees" @onmouseover="hortis.taxonListView.hover({0}, {self})"
                        @onmouseleave="hortis.taxonListView.hover({0}, {self})">
                        <p class="mf-seedhead">Bees supported</p>
                        <div class="imerss-listbody" @id="bodySlot"></div>
                    </div>`
                }
            }
        }
    },
    download: "$method:hortis.seedMix.download({self}.network, {self}.established, {self}.introduced, {self}.removed, {self}.added, {self}.excluded)"
});

/**
 * Determine whether a site is chosen - whether any filter selecting a place selects one. A filter selecting every
 * observation has no predicates, though it takes part - see hortis.obsFilters.predicates.
 * @param {Component[]} siteFilters - The filters selecting a place
 * @return {Boolean} `true` if any selects a place
 */
hortis.seedMix.siteDefined = function (siteFilters) {
    return hortis.obsFilters.predicates(siteFilters).length > 0;
};

/**
 * Gather the predicates of every active filter of the observations other than those selecting a place - see
 * hortis.obsFilters.predicates - together with those selecting the records of the site's ecoregions.
 * @param {Component[]} obsFilters - All the filters of the observations
 * @param {Object[]} ecoregionPredicates - The predicates selecting the records of the site's ecoregions, if any
 * @return {Object[]} The predicates, bare
 */
hortis.seedMix.contextPredicates = function (obsFilters, ecoregionPredicates) {
    return [...hortis.obsFilters.predicates(obsFilters.filter(filterComp => !fluid.hasLayer(filterComp, "hortis.siteFilter"))),
        ...fluid.unwrapProxy(ecoregionPredicates)];
};

/**
 * Parse the tiling of a data package's extent by its ecoregions, if it holds one.
 * @param {VizPackage} pkg - The data package
 * @return {Object[]|null} The tiles, as parsed by hortis.ecoregions.parseTiling, or null if it holds no tiling
 */
hortis.seedMix.ecoregionTiling = function (pkg) {
    const table = fluid.unwrapProxy(pkg).tables.ecoregionTiling;
    return table ? hortis.ecoregions.parseTiling(hortis.viz.toRows(table)) : null;
};

/**
 * Compute the ecoregions of the site chosen by the filters which select a place - see hortis.ecoregions.ofPredicates.
 * A site touching no ecoregion, e.g. a polygon drawn at sea, is not constrained to any.
 * @param {Component[]} siteFilters - The filters selecting a place
 * @param {Map<String, Map<String, String[]>>} regionEcoregions - The ecoregions touched by each region - see
 * hortis.ecoregions.regionEcoregions
 * @param {Object[]|null} tiling - The tiling of the data's extent by its ecoregions, or null if it has none
 * @return {Set<String>|null} The labels of the site's ecoregions, or null if nothing constrains it to any
 */
hortis.seedMix.siteEcoregions = function (siteFilters, regionEcoregions, tiling) {
    const ecoregions = hortis.ecoregions.ofPredicates(hortis.obsFilters.predicates(siteFilters), fluid.unwrapProxy(regionEcoregions),
        fluid.unwrapProxy(tiling));
    return ecoregions && ecoregions.size > 0 ? ecoregions : null;
};

// The ranks lying between genus and species, whose taxa are judged by their genus - see hortis.seedMix.hiddenHigherTaxa
hortis.seedMix.subgenericRanks = new Set(["subgenus", "section", "subsection", "complex"]);

/**
 * Find the taxa identified only above species, e.g. a genus, which the evaluator does not list, since some species
 * within them is recorded in the dataset - as told by the taxa table, which holds the taxa recorded and their
 * ancestors. A higher taxon is listed only if no observation in the dataset is identified to a species within it. A
 * taxon between genus and species, e.g. a section or subgenus, is judged by its genus, since the taxa table gives each
 * species its genus as its parent, and so cannot tell which of the genus's subdivisions holds it. Taxa below species,
 * and hybrids, are never hidden - the taxa table gives these too their genus as their parent.
 * @param {Object<String, TaxonRow>} rowById - Map of taxon id to taxon row
 * @return {Set<String>} The ids of the higher taxa hidden
 */
hortis.seedMix.hiddenHigherTaxa = function (rowById) {
    const rows = Object.values(fluid.unwrapProxy(rowById));
    const togo = new Set();
    rows.forEach(row => {
        const species = hortis.ancestorAtRank(row, "species");
        let move = species?.parent;
        while (move && !togo.has(move.id)) {
            togo.add(move.id);
            move = move.parent;
        }
    });
    rows.forEach(row => {
        const genus = hortis.seedMix.subgenericRanks.has(row.rank) ? hortis.ancestorAtRank(row.parent, "genus") : null;
        if (genus && togo.has(genus.id)) {
            togo.add(row.id);
        }
    });
    return togo;
};

/**
 * Compute the network of plants and the bees observed on them, over the observations passing every filter other than
 * those selecting a place.
 * @param {VizPackage} pkg - The data package
 * @param {Selection} allObs - The observations over which the network is drawn
 * @param {Object<String, TaxonRow>} rowById - Map of taxon id to taxon row
 * @param {Set<String>} hiddenPlants - The ids of higher taxa of plants not listed - see hortis.seedMix.hiddenHigherTaxa
 * @return {Object} Members `plants`, a Map of plant species id to its entry, with members `id`, `row`, `label`,
 * `bees`, a Set of the ids of the bee species observed on it, and `beeCounts`, a Map of each of those ids to the number of
 * observations of the bee on it, `beeFamily`, a Map of bee species id to its family, and `beeRows`, a Map of bee species
 * id to its taxon row
 */
hortis.seedMix.computeNetwork = function (pkg, allObs, rowById, hiddenPlants) {
    const bareRowById = fluid.unwrapProxy(rowById);
    const hidden = fluid.unwrapProxy(hiddenPlants);
    const plants = new Map();
    const beeFamily = new Map();
    const beeRows = new Map();
    hortis.countObsByPair(pkg, allObs, "plantINatId", "pollinatorINatId").forEach(([plantId, pollId, count]) => {
        const plantRow = bareRowById[plantId];
        const beeRow = bareRowById[pollId];
        if (plantRow && beeRow && !hidden.has(hortis.speciesRowOf(plantRow).id)) {
            const plant = hortis.speciesRowOf(plantRow);
            const bee = hortis.speciesRowOf(beeRow);
            let entry = plants.get(plant.id);
            if (!entry) {
                entry = {id: plant.id, row: plant, label: hortis.taxonLabel(plant), bees: new Set(), beeCounts: new Map()};
                plants.set(plant.id, entry);
            }
            entry.bees.add(bee.id);
            entry.beeCounts.set(bee.id, (entry.beeCounts.get(bee.id) || 0) + count);
            if (!beeFamily.has(bee.id)) {
                beeFamily.set(bee.id, hortis.familyNameOf(bee));
                beeRows.set(bee.id, bee);
            }
        }
    });
    return {plants, beeFamily, beeRows};
};

/**
 * Compute the bees supported by the seed mix, as rows of a taxon list - each with the number of its observations on
 * plants in the mix, under the filters over which the network is drawn.
 * @param {Boolean} active - `true` if the evaluator's tab is selected - otherwise none is computed
 * @param {Object} network - The plant-pollinator network, as computed by `hortis.seedMix.computeNetwork`
 * @param {Set<String>} established - The ids of the plants established on the site
 * @param {Object<String, Boolean>} removedHash - The established plants which the user has unticked
 * @param {Object<String, Boolean>} addedHash - The further plants which the user has ticked
 * @param {Set<String>} excluded - The plants left out of the mix, whether ticked or not
 * @return {Object[]} The rows, as for `hortis.taxonListView.computeRows`
 */
hortis.seedMix.supportedRows = function (active, network, established, removedHash, addedHash, excluded) {
    const counts = new Map();
    if (active) {
        const mix = hortis.seedMix.mix(established, hortis.seedMix.keySet(removedHash), hortis.seedMix.keySet(addedHash), excluded);
        mix.forEach(id => network.plants.get(id)?.beeCounts.forEach((count, beeId) => counts.set(beeId, (counts.get(beeId) || 0) + count)));
    }
    return [...counts].map(([beeId, count]) => {
        const row = network.beeRows.get(beeId);
        return {id: row.id, row, label: hortis.taxonLabel(row), family: network.beeFamily.get(beeId), count, listed: true};
    });
};

/**
 * Compute the plant species established at the site chosen by the filters - those observed there with a bee, under
 * every filter. If no filter selecting a place is active, no site is chosen, and none is established.
 * @param {VizPackage} pkg - The data package
 * @param {Selection} siteObs - Observations passing the current filters
 * @param {Object<String, TaxonRow>} rowById - Map of taxon id to taxon row
 * @param {Boolean} siteDefined - `true` if any filter selecting a place is active
 * @param {Set<String>} hiddenPlants - The ids of higher taxa of plants not listed - see hortis.seedMix.hiddenHigherTaxa
 * @return {Set<String>} The ids of the established plant species
 */
hortis.seedMix.computeEstablished = function (pkg, siteObs, rowById, siteDefined, hiddenPlants) {
    const bareRowById = fluid.unwrapProxy(rowById);
    const hidden = fluid.unwrapProxy(hiddenPlants);
    const togo = new Set();
    if (siteDefined) {
        hortis.countObsByPair(pkg, siteObs, "plantINatId", "pollinatorINatId").forEach(([plantId, pollId]) => {
            const plantRow = bareRowById[plantId];
            if (plantRow && bareRowById[pollId] && !hidden.has(hortis.speciesRowOf(plantRow).id)) {
                togo.add(hortis.speciesRowOf(plantRow).id);
            }
        });
    }
    return togo;
};

// The field of the observations naming the state or province in which each was collected, and the prefix of the fields
// of the taxa holding each plant's establishment means in a state, e.g. establishmentOR - see
// notes/establishment-means-experiments.md. Establishment is a matter of where a plant grows, as iNaturalist judges it,
// and so is read by where the observations were made rather than by the project they are drawn from, whose records may
// lie beyond its state. A state for which the taxa hold no means, e.g. California, marks no plant introduced
hortis.seedMix.stateField = "stateProvince";
hortis.seedMix.establishmentPrefix = "establishment";

/**
 * Compute the plants of the network which are introduced - those whose establishment means is "introduced" in any of
 * the states of the observations. Every other plant is treated as native, including any whose means is unknown, e.g.
 * since the state's checklist does not list it. A data set whose observations do not name their state, without the field
 * "stateProvince", has no plant introduced.
 * @param {VizPackage} pkg - The data package
 * @param {Object} network - The plant-pollinator network, as computed by `hortis.seedMix.computeNetwork`
 * @param {Boolean} siteDefined - `true` if any filter selecting a place is active
 * @param {Selection} siteObs - The observations of the site, whose states are considered if a site is defined
 * @param {Selection} contextObs - The observations over which the network is drawn, whose states are considered otherwise
 * @return {Set<String>} The ids of the introduced plant species
 */
hortis.seedMix.computeIntroduced = function (pkg, network, siteDefined, siteObs, contextObs) {
    const togo = new Set();
    const scopeObs = siteDefined ? siteObs : contextObs;
    const obsFields = fluid.unwrapProxy(pkg).tables.obs.fields;
    if (obsFields.includes(hortis.seedMix.stateField)) {
        const states = hortis.distinctObs(pkg, scopeObs, hortis.seedMix.stateField).filter(state => state !== "");
        network.plants.forEach(plant => {
            if (states.some(state => plant.row[hortis.seedMix.establishmentPrefix + state] === "introduced")) {
                togo.add(plant.id);
            }
        });
    }
    return togo;
};

/**
 * Compute the plants currently making up the seed mix.
 * @param {Set<String>} established - Ids of plants established on the site
 * @param {Set<String>} removed - Ids of established plants the user has unticked
 * @param {Set<String>} added - Ids of further plants the user has ticked
 * @param {Set<String>} [excluded] - Ids of plants left out of the mix, whether ticked or not - see hortis.seedMix.excluded
 * @return {Set<String>} Ids of the plants in the mix
 */
hortis.seedMix.mix = function (established, removed, added, excluded = new Set()) {
    const mix = new Set([...established].filter(id => !removed.has(id)));
    added.forEach(id => mix.add(id));
    excluded.forEach(id => mix.delete(id));
    return mix;
};

/**
 * Negate a boolean.
 * @param {Boolean} value - The boolean
 * @return {Boolean} Its negation
 */
hortis.seedMix.not = value => !value;

/**
 * Compute the plants left out of the mix - the introduced plants, if only native plants are chosen.
 * @param {Boolean} nativeOnly - `true` if only native plants are chosen
 * @param {Set<String>} introduced - The ids of the introduced plants - see hortis.seedMix.computeIntroduced
 * @return {Set<String>} The ids of the plants left out
 */
hortis.seedMix.excluded = function (nativeOnly, introduced) {
    return nativeOnly ? fluid.unwrapProxy(introduced) : new Set();
};

/**
 * Render one plant of the list of plants which may be ticked into the seed mix.
 * @param {Object} plant - The plant, an entry of the network - see hortis.seedMix.computeNetwork
 * @param {Boolean} checked - `true` if the plant is ticked into the mix
 * @param {String} [annotation] - Further markup to be shown beside the plant's name, if any
 * @return {String} The markup of the plant
 */
hortis.seedMix.plantMarkup = function (plant, checked, annotation) {
    const beeCount = plant.bees.size;
    return `<label class="imerss-taxon"><input type="checkbox" data-seed="${plant.id}"${checked ? " checked" : ""}>` +
        `<span>${hortis.taxonNameMarkup(plant.row)}</span>${annotation || ""}` +
        `<i title="Visited by ${hortis.plural(beeCount, "bee species", "bee species")} recorded under the current filters, anywhere in the dataset">${beeCount}</i></label>`;
};

/**
 * Render the chart of the share of each bee family's species supported by the seed mix, as SVG markup.
 * @param {String[]} families - The bee families, in display order
 * @param {Map<String, Number>} totals - Number of species of each family recorded on plants under the current filters
 * @param {Map<String, Number>} reached - Number of species of each family supported by the mix
 * @return {String} The chart's SVG markup
 */
hortis.seedMix.familyChart = function (families, totals, reached) {
    const width = 340, height = 230, left = 44, right = width - 8, top = 22, base = 150;
    const band = (right - left) / Math.max(families.length, 1);
    const barWidth = band * 0.6;
    const parts = [];
    [0, 50, 100].forEach(percent => {
        const y = base - percent / 100 * (base - top);
        parts.push(`<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" class="imerss-chart-grid"/>`);
        parts.push(`<text x="${left - 6}" y="${y + 4}" text-anchor="end" class="imerss-chart-tick">${percent}%<title>${percent}% of the family's species supported</title></text>`);
    });
    families.forEach((family, i) => {
        const total = totals.get(family);
        const count = reached.get(family) || 0;
        const x = left + band * i + (band - barWidth) / 2;
        const full = base - top;
        const h = count / total * full;
        const tip = `${family}: ${count} of ${hortis.plural(total, "species", "species")} supported by the mix`;
        parts.push(`<rect x="${x}" y="${top}" width="${barWidth}" height="${full}" class="mf-chart-track"><title>${tip}</title></rect>`);
        parts.push(`<rect x="${x}" y="${base - h}" width="${barWidth}" height="${h}" fill="${hortis.pollColours.family[family] || "#999"}"><title>${tip}</title></rect>`);
        parts.push(`<text x="${x + barWidth / 2}" y="${top - 5}" text-anchor="middle" class="imerss-chart-tick">${count}/${total}<title>${tip}</title></text>`);
        parts.push(`<text x="0" y="0" text-anchor="end" class="imerss-chart-label" transform="translate(${x + barWidth / 2 + 3} ${base + 9}) rotate(-40)">${hortis.encodeHTML(family)}<title>${tip}</title></text>`);
    });
    parts.push(`<line x1="${left}" y1="${base}" x2="${right}" y2="${base}" class="imerss-chart-axis-line"/>`);
    parts.push(`<text x="0" y="0" text-anchor="middle" class="imerss-chart-axis" transform="translate(12 ${(top + base) / 2}) rotate(-90)">Species supported<title>Share of each family's species recorded visiting a plant in the mix</title></text>`);
    parts.push(`<text x="${(left + right) / 2}" y="${height - 4}" text-anchor="middle" class="imerss-chart-axis">Bee family<title>Bee families recorded on plants under the current filters</title></text>`);
    return `<svg class="mf-seedchart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Share of each bee family supported">${parts.join("")}</svg>`;
};

hortis.seedMix.keySet = hash => new Set(Object.keys(hash));

/**
 * Add or remove a key of a hash held in a reactive root, writing a fresh hash.
 * @param {Object<String, Boolean>} hash - The current hash
 * @param {String} id - The key to be added or removed
 * @param {Boolean} present - `true` to add the key, `false` to remove it
 * @return {Object<String, Boolean>} The updated hash
 */
hortis.seedMix.updateHash = function (hash, id, present) {
    const togo = {...hash};
    if (present) {
        togo[id] = true;
    } else {
        delete togo[id];
    }
    return togo;
};

hortis.seedMix.download = function (network, established, introduced, removedHash, addedHash, excluded) {
    const mix = hortis.seedMix.mix(established, hortis.seedMix.keySet(removedHash), hortis.seedMix.keySet(addedHash), excluded);
    const ids = new Set([...established, ...mix].filter(id => !excluded.has(id)));
    const rows = [...ids].map(id => network.plants.get(id)).filter(plant => plant).map(plant => [
        plant.label,
        established.has(plant.id) ? "established" : "added",
        mix.has(plant.id) ? "yes" : "no",
        introduced.has(plant.id) ? "introduced" : "native",
        plant.bees.size
    ]);
    hortis.downloadCSV(["plant", "status", "inMix", "establishment", "beeSpeciesVisiting"], rows, "seed-mix.csv");
};

/** Markup of the seed mix evaluator **/

/**
 * Describe how the seed mix evaluator treats the site, and the ecoregions to which it constrains its plants and bees.
 * @param {Set<String>} established - The ids of the plants established on the site
 * @param {Set<String>|null} siteEcoregions - The labels of the site's ecoregions, or null if none constrain it
 * @return {String} The description
 */
hortis.seedMix.note = function (established, siteEcoregions) {
    const labels = siteEcoregions ? [...siteEcoregions].sort((a, b) => a.localeCompare(b, undefined, {numeric: true})) : [];
    const named = labels.length > 0 ? " (" + labels.join(", ") + ")" : "";
    let note;
    if (established.size > 0) {
        note = "Plants sampled by volunteers under your current filters appear under \"Already established on site\" and start " +
            "ticked\u2014untick any you plan to remove. \"Available for seed mixes\" lists additional plants associated with bees " +
            "in the same Level-3 ecoregion" + named + "; tick these to model your mix. Use this tool as a way to explore seed mix " +
            "combinations, and reach out to us for help with complex conservation projects.";
    } else {
        note = "No site is defined. Use the Region filter, draw a polygon on the map or click a map cell to define one, " +
            "and plants recorded there will be listed as already established. Meanwhile, tick plants to model a seed mix." +
            (labels.length > 0 ? " Plants and bees are those recorded in the " +
                hortis.plural(labels.length, "ecoregion", "ecoregions") + " of the site" + named + "." : "");
    }
    return note;
};

/**
 * Render the list of plants which may be ticked into the seed mix.
 * @param {hortis.seedMix} that - The evaluator
 * @param {Boolean} active - `true` if the view's tab is selected - otherwise nothing is rendered
 * @param {Object} network - The plant-pollinator network, as computed by `hortis.seedMix.computeNetwork`
 * @param {Set<String>} established - The ids of the plants established on the site
 * @param {Set<String>} introduced - The ids of the introduced plants, which are listed apart, below the others,
 * whether established or not - see hortis.seedMix.computeIntroduced
 * @param {Boolean} nativeOnly - `true` if only native plants are chosen, whereupon the introduced plants are not listed
 * @param {Object<String, String>} plantAnnotations - Markup to be shown beside plants, by plant species id
 * @param {String} query - The contents of the search box
 * @param {Boolean} showAll - `true` if every candidate plant is to be listed
 * @return {String} The markup of the list
 */
hortis.seedMix.listMarkup = function (that, active, network, established, introduced, nativeOnly, plantAnnotations, query, showAll) {
    let markup = "";
    if (active) {
        // Read the user's ticks without depending on them, so that ticking a plant doesn't rerender the list beneath the
        // pointer - the list is rerendered with them when it is reset, since listVersion is one of our arguments
        const {removed, added} = fluid.cell.untracked(() => ({removed: hortis.seedMix.keySet(that.removed), added: hortis.seedMix.keySet(that.added)}));
        const words = hortis.queryWords(query);
        const matches = plant => words.every(word => plant.label.toLowerCase().includes(word));
        const byBees = (a, b) => b.bees.size - a.bees.size || a.label.localeCompare(b.label);
        const establishedPlants = [...established].map(id => network.plants.get(id))
            .filter(plant => plant && !introduced.has(plant.id) && matches(plant)).sort(byBees);
        const candidates = [...network.plants.values()]
            .filter(plant => !established.has(plant.id) && !introduced.has(plant.id) && matches(plant)).sort(byBees);
        const introducedPlants = [...network.plants.values()].filter(plant => introduced.has(plant.id) && matches(plant)).sort(byBees);
        const unlimited = showAll || words.length > 0;
        const limit = unlimited ? candidates.length : that.shortListLength;
        const introducedLimit = unlimited ? introducedPlants.length : that.shortListLength;
        // A site may hold over a thousand plants, which are listed in full only on request, as are the others, since
        // rendering and laying them all out delays the evaluator's appearing
        const establishedLimit = unlimited ? establishedPlants.length : that.shortListLength;
        const groupHead = (title, tip) => `<p class="mf-seedgroup" title="${tip}">${title}</p>`;
        const isTicked = plant => established.has(plant.id) ? !removed.has(plant.id) : added.has(plant.id);
        const annotations = fluid.unwrapProxy(plantAnnotations) || {};
        const plantMarkup = (plant, checked) => hortis.seedMix.plantMarkup(plant, checked, annotations[plant.id]);
        // Beneath a section listed in part, a button listing every plant of every section
        const more = (shown, all) => shown < all ?
            `<button type="button" class="imerss-linkbtn imerss-seed-more">Showing ${hortis.formatInt(shown)} of ${hortis.formatInt(all)} - show all plants</button>` : "";
        if (establishedPlants.length > 0) {
            markup += groupHead(`Already established on site (${establishedPlants.length})`,
                `${hortis.plural(establishedPlants.length, "plant species", "plant species")} recorded under the current filters`) +
                `<div class="imerss-taxon-list mf-taxa-cols">${establishedPlants.slice(0, establishedLimit).map(plant => plantMarkup(plant, !removed.has(plant.id))).join("")}</div>` +
                more(establishedLimit, establishedPlants.length);
        }
        markup += groupHead(`Available for seed mixes (${candidates.length})`,
            `${hortis.plural(candidates.length, "further plant species", "further plant species")} recorded under the current filters, ordered by the number of bee species visiting them`) +
            `<div class="imerss-taxon-list mf-taxa-cols">${candidates.slice(0, limit).map(plant => plantMarkup(plant, added.has(plant.id))).join("")}</div>` +
            more(limit, candidates.length);
        if (!nativeOnly && introducedPlants.length > 0) {
            const establishedCount = introducedPlants.filter(plant => established.has(plant.id)).length;
            markup += groupHead(`Introduced plants (${introducedPlants.length})`,
                `${hortis.plural(introducedPlants.length, "plant species", "plant species")} recorded under the current filters which ` +
                "iNaturalist lists as introduced. Whether a plant is native or introduced is determined by iNaturalist's checklists, " +
                "which are held at the level of the state or province - a plant is listed here if it is recorded as introduced in any " +
                "state of the site, or, if no site is defined, of the records shown. Plants which a state's checklist does not list are " +
                `treated as native${establishedCount > 0 ? `. ${establishedCount} of these plants are established on the site` : ""}`) +
                `<div class="imerss-taxon-list mf-taxa-cols mf-seed-introduced">${introducedPlants.slice(0, introducedLimit).map(plant =>
                    plantMarkup(plant, isTicked(plant))).join("")}</div>` + more(introducedLimit, introducedPlants.length);
        }
    }
    return markup;
};

/**
 * Evaluate the habitat provided by the seed mix.
 * @param {Boolean} active - `true` if the view's tab is selected - otherwise nothing is rendered
 * @param {Object} network - The plant-pollinator network, as computed by `hortis.seedMix.computeNetwork`
 * @param {Set<String>} established - The ids of the plants established on the site
 * @param {Object<String, Boolean>} removedHash - The established plants which the user has unticked
 * @param {Object<String, Boolean>} addedHash - The further plants which the user has ticked
 * @param {Set<String>} excluded - The plants left out of the mix, whether ticked or not
 * @return {Object} Members `share`, the percentage of the dataset's bee species supported, `meterTitle`, describing it,
 * and `readMarkup` and `chartMarkup`, the markup of the readout and the chart of support by bee family
 */
hortis.seedMix.output = function (active, network, established, removedHash, addedHash, excluded) {
    let togo = {share: 0, meterTitle: null, readMarkup: "", chartMarkup: ""};
    if (active) {
        const mix = hortis.seedMix.mix(established, hortis.seedMix.keySet(removedHash), hortis.seedMix.keySet(addedHash), excluded);
        const supported = new Set();
        mix.forEach(id => network.plants.get(id)?.bees.forEach(bee => supported.add(bee)));
        const all = network.beeFamily.size;
        const share = all > 0 ? Math.round(supported.size / all * 100) : 0;
        const totals = new Map();
        network.beeFamily.forEach(family => totals.set(family, (totals.get(family) || 0) + 1));
        const reached = new Map();
        supported.forEach(bee => {
            const family = network.beeFamily.get(bee);
            reached.set(family, (reached.get(family) || 0) + 1);
        });
        const families = [...totals.keys()].sort((a, b) => totals.get(b) - totals.get(a));
        togo = {
            share,
            meterTitle: `${share}% of the bee species recorded on plants under the current filters visit a plant in the mix`,
            readMarkup: `<b title="Bee species recorded visiting at least one plant in the mix">${hortis.formatInt(supported.size)}</b> of ` +
                `<span title="All bee species recorded visiting plants under the current filters, anywhere in the dataset">${hortis.formatInt(all)}</span> bee species supported` +
                ` &mdash; <span title="Share of those bee species supported by the mix">${share}%</span>` +
                `<br/><span title="Number of plant species currently ticked">${hortis.plural(mix.size, "plant species", "plant species")} in the mix</span>`,
            chartMarkup: hortis.seedMix.familyChart(families, totals, reached)
        };
    }
    return togo;
};

/**
 * Respond to a change within the seed mix evaluator - a plant being ticked or unticked, or a choice of whether only
 * native plants are listed.
 * @param {Event} event - The change event
 * @param {hortis.seedMix} that - The evaluator
 */
hortis.seedMix.change = function (event, that) {
    const input = event.target.closest("input[data-seed]");
    if (event.target.matches(".mf-seed-scope")) {
        that.nativeOnly = event.target.value === "native";
    } else if (input) {
        const id = input.dataset.seed;
        if (that.established.has(id)) {
            that.removed = hortis.seedMix.updateHash(that.removed, id, !input.checked);
        } else {
            that.added = hortis.seedMix.updateHash(that.added, id, input.checked);
        }
    }
};

/**
 * Set the plants ticked into the mix, and the checkboxes showing them - the list's markup may be unchanged by the
 * change, and so not rerendered, so the ticks the user has changed are set directly.
 * @param {hortis.seedMix} that - The evaluator
 * @param {Object<String, Boolean>} removed - The established plants to be unticked
 * @param {Object<String, Boolean>} added - The further plants to be ticked
 * @param {Element} container - The element holding the list's checkboxes
 */
hortis.seedMix.setTicks = function (that, removed, added, container) {
    that.removed = removed;
    that.added = added;
    that.listVersion = that.listVersion + 1;
    container.querySelectorAll("input[data-seed]").forEach(input => {
        const id = input.dataset.seed;
        input.checked = that.established.has(id) ? !removed[id] : !!added[id];
    });
};

/**
 * Respond to a click within the seed mix evaluator - on the buttons showing every plant, clearing the mix or resetting it.
 * @param {Event} event - The click event
 * @param {hortis.seedMix} that - The evaluator
 */
hortis.seedMix.click = function (event, that) {
    if (event.target.closest(".imerss-seed-more")) {
        that.showAll = true;
    } else if (event.target.closest(".imerss-seed-clear")) {
        // Untick every plant, including those established on the site
        const removed = Object.fromEntries([...that.established].map(id => [id, true]));
        hortis.seedMix.setTicks(that, removed, {}, event.currentTarget);
    } else if (event.target.closest(".imerss-seed-reset")) {
        hortis.seedMix.setTicks(that, {}, {}, event.currentTarget);
    }
};
</script>

<template>
    <div class="imerss-mount imerss-mount-pad" role="tabpanel" hidden="@{inactive}"
        @onchange="hortis.seedMix.change({0}, {self})" @onclick="hortis.seedMix.click({0}, {self})">
        <div class="mf-seedwrap">
            <div class="mf-seedcol">
                <div class="mf-seedtop">
                    <p class="mf-seedhead">Plants in your seed mix</p>
                    <span class="mf-seedbuttons">
                        <button class="imerss-linkbtn imerss-seed-clear" type="button" title="Untick every plant, including those established on the site">
                            <svg width="13" height="13" aria-hidden="true"><use href="#imerss-i-clear"/></svg> Clear mix
                        </button>
                        <button class="imerss-linkbtn imerss-seed-reset" type="button" title="Restore the established plants and clear any added ones">
                            <svg width="16" height="16" aria-hidden="true"><use href="#imerss-i-filter-reset"/></svg> Reset mix
                        </button>
                    </span>
                </div>
                <p class="mf-seednote">@{note}</p>
                <div class="mf-seedscope" role="radiogroup" aria-label="Plants listed">
                    <label title="List only plants which iNaturalist does not list as introduced in the site's states">
                        <input type="radio" class="mf-seed-scope" name="mf-seed-scope" value="native" checked="@{nativeOnly}"/> Native plants only
                    </label>
                    <label title="List introduced plants too, in a section of their own below the others">
                        <input type="radio" class="mf-seed-scope" name="mf-seed-scope" value="all" checked="@{allPlants}"/> All plants
                    </label>
                </div>
                <div class="imerss-combo">
                    <svg class="imerss-combo-icon" width="14" height="14" aria-hidden="true"><use href="#imerss-i-search"/></svg>
                    <input type="search" class="imerss-combo-input mf-seed-search" placeholder="Search plants" aria-label="Search plants"
                        autocomplete="off" spellcheck="false" value="@{query}"/>
                </div>
                <div class="imerss-listbody mf-seed-list" @id="listSlot"></div>
            </div>
            <div class="mf-seedcol mf-seedcol-out">
                <p class="mf-seedhead">Habitat provided</p>
                <div class="mf-meter" title="@{output.meterTitle}"><div class="mf-meter-fill" style="width: @{output.share}%"></div></div>
                <p class="mf-seedread" @id="readSlot"></p>
                <div class="mf-seedchart-holder" @id="chartSlot"></div>
                <div @id="beeList"></div>
            </div>
        </div>
    </div>
</template>
