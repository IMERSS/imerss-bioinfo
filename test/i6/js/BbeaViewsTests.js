/* global QUnit, hortis */

"use strict";

fluid.registerNamespace("hortis.tests");

QUnit.module("BBEA visualisation on Infusion 6 - shell and views", {before: hortis.tests.loadAllImports});

QUnit.config.reorder = false;

fluid.def("hortis.tests.viewsLoader", {
    $layers: "hortis.beaVizLoader",
    // The test's data, as a columnar data package made in memory - see hortis.viz.fromRows
    pkg: "$compute:hortis.tests.makePackage()",
    taxaRows: hortis.tests.taxaRows,
    regionIndirectionRows: hortis.tests.regionIndirectionRows || [],
    collectorFacet: {
        $component: {
            body: {
                $component: {
                    collectorReportLinker: {
                        $component: {
                            reportIndex: {
                                "Charles Babbage": [{state: "OR", year: 2024, report: "babbage-2024.html"}]
                            }
                        }
                    }
                }
            }
        }
    }
});

const qs = (sel, parent) => (parent || document).querySelector(sel);
const qsa = (sel, parent) => [...(parent || document).querySelectorAll(sel)];

hortis.tests.dispatch = function (element, type, init) {
    element.dispatchEvent(new MouseEvent(type, {bubbles: true, ...init}));
    fluid.cell.stabilize();
};

hortis.tests.selectTab = function (tabId) {
    hortis.tests.dispatch(qs(`.mf-tab[data-tab="${tabId}"]`), "click");
};

hortis.tests.panel = tabId => qs(`[data-panel="${tabId}"]`);

QUnit.test("Filter concertina", function (assert) {
    const that = hortis.tests.viewsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const head = qs(".imerss-facet[data-facet=\"bees\"] .imerss-facet-head");
    const body = qs("#imerss-facet-bees");
    assert.ok(body.hidden, "Section initially closed");
    hortis.tests.dispatch(head, "click");
    assert.notOk(body.hidden, "Clicking its head opens a section");
    assert.equal(head.getAttribute("aria-expanded"), "true", "Head reports the section open");
    hortis.tests.dispatch(qs(".imerss-collapse-facets"), "click");
    assert.ok(body.hidden, "Collapse all closes every section");

    const badge = qs(".imerss-facet[data-facet=\"bees\"] [data-state]");
    assert.ok(badge.hidden, "No badge whilst no bee filter is active");
    that.beeFacet.body.pollChecklist.extraFilter.filterState.female = true;
    that.beeFacet.body.pollChecklist.check("10", true);
    fluid.cell.stabilize();
    assert.notOk(badge.hidden, "Badge shown once filters within the section are active");
    assert.equal(badge.textContent, "2", "Badge sums the sex filter and the bee checklist's selections");
    const elevationBadge = qs(".imerss-facet[data-facet=\"elevation\"] [data-state]");
    that.elevationFacet.body.elevationFilter.dualRangeInput.range.max = 500;
    fluid.cell.stabilize();
    assert.ok(elevationBadge.classList.contains("imerss-facet-state-dot"), "The elevation filter's badge is a plain marker");
    that.destroy();
});

QUnit.test("View tabs and download", function (assert) {
    const that = hortis.tests.viewsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    assert.notOk(hortis.tests.panel("net").hidden, "Network panel shown initially");
    assert.ok(hortis.tests.panel("mtx").hidden, "Matrix panel hidden initially");
    hortis.tests.selectTab("mtx");
    assert.equal(that.bbeaViewTabs.selectedTab, "mtx", "Tab selected");
    assert.ok(hortis.tests.panel("net").hidden, "Network panel hidden");
    assert.notOk(hortis.tests.panel("mtx").hidden, "Matrix panel shown");
    assert.equal(qs(".imerss-view-download").getAttribute("title"), "Download the interaction counts as CSV", "Download button retitled");

    const downloads = [];
    const original = hortis.downloadCSV;
    hortis.downloadCSV = (headers, rows, filename) => downloads.push({headers, rows, filename});
    hortis.tests.selectTab("bees");
    hortis.tests.dispatch(qs(".imerss-view-download"), "click");
    hortis.downloadCSV = original;
    assert.equal(downloads.length, 1, "Download button downloads the selected view");
    assert.equal(downloads[0].filename, "bees.csv", "The bee list is downloaded");
    assert.deepEqual(downloads[0].rows.map(row => row[0]).sort(), ["Andrena nigrihirta", "Bombus mixtus", "Bombus vosnesenskii"],
        "The download lists each bee species");
    that.destroy();
});

QUnit.test("Interaction matrix and its tooltips", function (assert) {
    const that = hortis.tests.viewsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    hortis.tests.selectTab("mtx");
    const labels = qsa(".imerss-plant-names .imerss-int-label").map(node => node.textContent);
    // With nothing selected, observations are counted against the displayed rows, beneath which the species are folded away
    assert.deepEqual(labels, ["Rosales", "Asterales"], "Plant orders labelled in order of their counts");
    assert.deepEqual(qsa(".imerss-poll-names .imerss-int-label").map(node => node.textContent), ["Apidae", "Andrenidae"], "Bee families labelled");
    assert.equal(that.drawInteractions.bipartiteRows.length, 4, "One bipartite row per plant-pollinator pair");

    hortis.tests.dispatch(qs(".imerss-plant-names .imerss-int-label"), "mouseover", {clientX: 10, clientY: 10});
    const tooltip = qsa(".imerss-tooltip-holder").find(node => !node.hidden);
    assert.ok(tooltip, "A tooltip is shown when hovering a taxon's label");
    assert.ok(tooltip.textContent.includes("Rosales"), "Tooltip names the taxon");
    hortis.tests.dispatch(qs(".imerss-plant-counts .imerss-int-count"), "mouseover", {clientX: 10, clientY: 10});
    assert.ok(tooltip.textContent.includes("Observation count: 3"), "Hovering a count bar shows its count");
    hortis.tests.dispatch(qs(".imerss-interactions-holder"), "mouseleave");
    assert.ok(tooltip.hidden, "Tooltip hidden when the pointer leaves the matrix");

    that.beeFacet.body.pollChecklist.check("10", true);
    fluid.cell.stabilize();
    assert.equal(qsa(".imerss-poll-names .imerss-int-label").length, 1, "Selecting Apidae counts its interactions against the family");
    that.destroy();
});

QUnit.test("Taxon lists", function (assert) {
    const that = hortis.tests.viewsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    hortis.tests.selectTab("bees");
    const bees = qs(".imerss-bee-list");
    assert.deepEqual(qsa(".imerss-famhead span", bees).map(node => node.textContent), ["Apidae", "Andrenidae"],
        "Families ordered by their numbers of observations");
    assert.equal(qsa(".imerss-taxon-name", bees).length, 3, "Each bee species listed");
    assert.ok(qs(".imerss-listbar-count", bees).textContent.includes("5 observations"), "Totals rendered");
    hortis.tests.dispatch(qs(".imerss-seg-btn[data-arrange=\"flat\"]", bees), "click");
    assert.equal(that.beeList.arrange, "flat", "Arrangement switched");
    assert.equal(qsa(".imerss-famhead", bees).length, 0, "No family headings in the flat arrangement");
    assert.deepEqual(qsa(".imerss-taxon-name", bees).map(node => node.textContent), ["Andrena nigrihirta", "Bombus mixtus", "Bombus vosnesenskii"],
        "Species listed alphabetically");

    that.beeFacet.body.pollChecklist.extraFilter.filterState.male = true;
    fluid.cell.stabilize();
    assert.equal(qsa(".imerss-taxon-name", bees).length, 2, "List follows the filters");
    assert.equal(qs(".imerss-plant-list .imerss-listbody").textContent, "", "The plant list, not showing, has not rendered");
    that.destroy();
});

QUnit.test("Bee abundance", function (assert) {
    const that = hortis.tests.viewsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    hortis.tests.selectTab("abund");
    assert.equal(qsa(".imerss-bee-abundance svg.imerss-chart").length, 3, "Charts drawn for families, genera and species");
    assert.deepEqual(qsa(".imerss-bee-abundance .mf-key > span > span").map(node => node.textContent), ["Apidae", "Andrenidae"],
        "Family key drawn");
    that.destroy();
});

QUnit.test("Seed mix evaluator", function (assert) {
    const that = hortis.tests.viewsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    hortis.tests.selectTab("seed");
    const seed = qs(".imerss-seed-mix");
    assert.ok(qs(".mf-seednote", seed).textContent.startsWith("No site is defined"), "With no filters there is no site");
    assert.equal(qsa("input[data-seed]", seed).length, 2, "Both plants are candidates");
    const rosa = qs("input[data-seed=\"103\"]", seed);
    rosa.checked = true;
    rosa.dispatchEvent(new Event("change", {bubbles: true}));
    fluid.cell.stabilize();
    assert.deepEqual({...that.seedMix.added}, {"103": true}, "Ticking a plant adds it to the mix");
    assert.ok(qs(".mf-seedread", seed).textContent.startsWith("3 of 3 bee species supported"), "Rosa nutkana supports every bee");
    const beeList = qs(".mf-seed-bees", seed);
    assert.deepEqual(qsa(".imerss-famhead span", beeList).map(node => node.textContent), ["Apidae", "Andrenidae"],
        "The bees supported are listed by family, the family with most observations on the mix first");
    assert.deepEqual(qsa(".imerss-taxon-name", beeList).map(node => node.textContent),
        ["Bombus mixtus", "Bombus vosnesenskii", "Andrena nigrihirta"], "Each bee supported is listed, alphabetically within its family");
    assert.equal(qsa(".imerss-listbar", beeList).length, 0, "The list is not offered for rearrangement");

    that.regionFacet.body.regionFilter.filterState = {"ecoregion:Cascades": true};
    fluid.cell.stabilize();
    assert.ok(qs(".mf-seednote", seed).textContent.startsWith("Plants sampled by volunteers under your current filters"), "A region defines a site");
    assert.ok(qs("input[data-seed=\"203\"]", seed).hasAttribute("checked"), "The plant recorded there is established and ticked");
    hortis.tests.dispatch(qs(".imerss-seed-reset", seed), "click");
    assert.deepEqual({...that.seedMix.added}, {}, "Reset clears the added plants");

    // Clearing the mix unticks every plant, even one established on the site
    rosa.checked = true;
    rosa.dispatchEvent(new Event("change", {bubbles: true}));
    fluid.cell.stabilize();
    hortis.tests.dispatch(qs(".imerss-seed-clear", seed), "click");
    fluid.cell.stabilize();
    assert.deepEqual([{...that.seedMix.removed}, {...that.seedMix.added}], [{"203": true}, {}], "Clearing removes the established plant and the added one");
    assert.deepEqual(qsa("input[data-seed]", seed).filter(input => input.checked), [], "No plant is ticked once the mix is cleared");
    assert.ok(qs(".mf-seedread", seed).textContent.startsWith("0 of 3 bee species supported"), "A cleared mix supports no bee");
    assert.equal(qs(".mf-seed-bees .imerss-empty", seed).textContent, "No bees are supported by the plants in the mix.", "The list of bees is emptied");
    hortis.tests.dispatch(qs(".imerss-seed-reset", seed), "click");
    fluid.cell.stabilize();
    assert.ok(qs("input[data-seed=\"203\"]", seed).checked, "Resetting restores the established plant");
    that.destroy();
});

QUnit.test("Seed mix evaluator hides plants identified only above species, unless no species within them is recorded", function (assert) {
    const rows = [
        {id: "100", rank: "family", iNaturalistTaxonName: "Rosaceae"},
        {id: "102", parentId: "100", rank: "genus", iNaturalistTaxonName: "Rosa"},
        {id: "103", parentId: "102", rank: "species", iNaturalistTaxonName: "Rosa nutkana"},
        {id: "104", parentId: "103", rank: "variety", iNaturalistTaxonName: "Rosa nutkana hispida"},
        {id: "105", parentId: "100", rank: "genus", iNaturalistTaxonName: "Fragaria"},
        {id: "106", parentId: "102", rank: "section", iNaturalistTaxonName: "Rosa"},
        {id: "107", parentId: "105", rank: "section", iNaturalistTaxonName: "Fragaria"},
        {id: "108", parentId: "102", rank: "variety", iNaturalistTaxonName: "Rosa gymnocarpa pubescens"},
        {id: "109", parentId: "102", rank: "hybrid", iNaturalistTaxonName: "Rosa × harisonii"}
    ];
    const rowById = Object.fromEntries(rows.map(row => [row.id, row]));
    rows.forEach(row => {
        row.parent = rowById[row.parentId];
    });
    assert.deepEqual([...hortis.seedMix.hiddenHigherTaxa(rowById)].sort(), ["100", "102", "106"],
        "The genus and family above a recorded species are hidden, and a section of that genus, but neither a genus " +
        "with no species recorded nor its section, nor a variety or hybrid given the genus as its parent");
});

QUnit.test("Seed mix evaluator answers to every filter, though only those of place define its site", function (assert) {
    const that = hortis.tests.viewsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    hortis.tests.selectTab("seed");
    const seed = qs(".imerss-seed-mix");
    // Only one observation is in July - of bee 12 on plant 203, in the Cascades
    const july = qsa(".imerss-phenology-filter input")[6];
    july.checked = true;
    july.dispatchEvent(new Event("change", {bubbles: true}));
    fluid.cell.stabilize();
    assert.ok(qs(".mf-seednote", seed).textContent.startsWith("No site is defined"), "A filter of phenology alone defines no site");
    assert.deepEqual(qsa("input[data-seed]", seed).map(input => input.dataset.seed), ["203"],
        "Only the plant recorded in July is a candidate");
    assert.ok(qs(".mf-seedread", seed).textContent.includes("of 1 bee species supported"), "Only the bee recorded in July is counted");

    that.regionFacet.body.regionFilter.filterState = {"ecoregion:Cascades": true};
    fluid.cell.stabilize();
    assert.ok(qs(".mf-seednote", seed).textContent.startsWith("Plants sampled by volunteers under your current filters"), "A region defines a site");
    assert.ok(qs("input[data-seed=\"203\"]", seed).hasAttribute("checked"), "The plant recorded there in July is established and ticked");
    assert.ok(qs(".mf-seedread", seed).textContent.startsWith("1 of 1 bee species supported"), "It supports the bee recorded in July");
    that.destroy();
});

QUnit.test("Collector reports and grips", function (assert) {
    const that = hortis.tests.viewsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const report = qs(".imerss-collector-report");
    assert.ok(report.classList.contains("fl-hidden"), "Reports hidden whilst no collector is chosen");
    that.collectorFacet.body.collectorFilter.confirmAutocomplete("Charles Babbage");
    fluid.cell.stabilize();
    assert.notOk(report.classList.contains("fl-hidden"), "Reports shown for a collector who has them");
    assert.equal(qs("a", report).getAttribute("href"), "https://oregon-bee-project.github.io/melittoflora/reports/babbage-2024.html",
        "Report linked");
    assert.equal(qs("a", report).textContent, "Charles Babbage OR Summary (2024)", "Report link labelled");

    const grip = qs("#mf-grip-filters");
    grip.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
    assert.ok(qs(".mf-shell").classList.contains("mf-f-closed"), "Enter on a grip collapses its pane");
    assert.equal(qs(".mf-grip-tab", grip).getAttribute("aria-label"), "Expand filters", "Grip's tab relabelled");
    that.destroy();
    fluid.cell.stabilize();
    grip.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
    assert.ok(qs(".mf-shell").classList.contains("mf-f-closed"), "Grip unbound on destruction");
});

QUnit.test("Seed mix evaluator lists apart the plants introduced in the states of the site", function (assert) {
    const pkg = hortis.viz.fromRows({
        obs: [
            {stateProvince: "OR", plantINatId: "103", pollinatorINatId: "12"},
            {stateProvince: "BC", plantINatId: "203", pollinatorINatId: "12"}
        ],
        taxa: [{id: "1"}]
    });
    const orObs = hortis.selectObs(pkg, [{field: "stateProvince", op: "in", value: ["OR"]}]);
    const allObs = hortis.selectObs(pkg, []);
    const plant = (id, name, bees, means) => ({id, label: name, bees: new Set(bees),
        row: {id, rank: "species", iNaturalistTaxonName: name, ...means}});
    const network = {plants: new Map([
        ["103", plant("103", "Rosa nutkana", ["12", "13"], {establishmentOR: "native", establishmentBC: "native"})],
        ["203", plant("203", "Solidago lepida", ["12"], {establishmentOR: "introduced", establishmentBC: ""})],
        ["303", plant("303", "Taraxacum officinale", ["12", "13", "22"], {establishmentOR: "", establishmentBC: "introduced"})]
    ])};
    const ids = set => [...set].sort();
    assert.deepEqual(ids(hortis.seedMix.computeIntroduced(pkg, network, true, orObs, allObs)), ["203"],
        "On an Oregon site, a plant is introduced if Oregon's checklist says so - one it does not list is native");
    assert.deepEqual(ids(hortis.seedMix.computeIntroduced(pkg, network, false, orObs, allObs)), ["203", "303"],
        "With no site, a plant is introduced if it is so in any state of the observations");
    const singleState = hortis.viz.fromRows({obs: [{plantINatId: "103", pollinatorINatId: "12"}], taxa: [{id: "1"}]});
    assert.deepEqual(ids(hortis.seedMix.computeIntroduced(singleState, network, false, null, hortis.selectObs(singleState, []))), [],
        "A data set whose observations do not name their state has no plant introduced");

    const that = {removed: {}, added: {"303": true}, shortListLength: 60};
    const render = nativeOnly => {
        const holder = document.createElement("div");
        holder.innerHTML = hortis.seedMix.listMarkup(that, true, network, new Set(["203"]), new Set(["203", "303"]), nativeOnly, {}, "", false);
        return holder;
    };
    const holder = render(false);
    assert.deepEqual(qsa(".mf-seedgroup", holder).map(node => node.textContent),
        ["Available for seed mixes (1)", "Introduced plants (2)"], "With all plants chosen, the introduced plants are listed last, in a section of their own");
    assert.deepEqual(qsa(".mf-seed-introduced input[data-seed]", holder).map(input => [input.dataset.seed, input.hasAttribute("checked")]),
        [["303", true], ["203", true]], "Introduced plants keep their ticks - one added, one established on the site");
    assert.deepEqual(qsa(".mf-seedgroup", render(true)).map(node => node.textContent), ["Available for seed mixes (1)"],
        "With native plants only chosen, the introduced plants are not listed");
    const excluded = hortis.seedMix.excluded(true, new Set(["203", "303"]));
    assert.deepEqual(ids(hortis.seedMix.mix(new Set(["103", "203"]), new Set(), new Set(["303"]), excluded)), ["103"],
        "nor counted in the mix, though ticked");
    assert.deepEqual(ids(hortis.seedMix.mix(new Set(["103", "203"]), new Set(), new Set(["303"]), hortis.seedMix.excluded(false, new Set(["203", "303"])))),
        ["103", "203", "303"], "With all plants chosen, they are counted");
});

QUnit.test("Seed mix evaluator lists only native plants until all plants are chosen", function (assert) {
    const that = hortis.tests.nurseryLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    hortis.tests.selectTab("seed");
    const seed = qs(".imerss-seed-mix");
    const [native, all] = qsa(".mf-seed-scope", seed);
    assert.ok(that.seedMix.nativeOnly && native.hasAttribute("checked") && !all.hasAttribute("checked"), "Native plants only is chosen by default");
    all.checked = true;
    all.dispatchEvent(new Event("change", {bubbles: true}));
    fluid.cell.stabilize();
    assert.equal(that.seedMix.nativeOnly, false, "Choosing all plants is heard");
    assert.ok(all.hasAttribute("checked") && !native.hasAttribute("checked"), "and shown");
    that.destroy();
});

// A loader of a data set of two states, of which the plant Rosa nutkana is available from Oregon's nurseries, with
// hortis.oregonNursery laid over it, as by the page of the combined atlas
fluid.def("hortis.tests.nurseryLoader", {
    $layers: ["hortis.tests.viewsLoader", "hortis.oregonNursery"],
    pkg: "$compute:hortis.tests.makeNurseryPackage()",
    taxaRows: "$compute:hortis.tests.nurseryTaxaRows()",
    regionIndirectionRows: "$compute:hortis.tests.nurseryRegionRows()"
});

hortis.tests.nurseryTaxaRows = () => hortis.tests.taxaRows.map(row => row.id === "103" ? {...row, oregonNurseries: "Echo Valley Natives"} : row);

hortis.tests.nurseryRegionRows = () => [
    {regionField: "stateProvince", id: "OR", label: "Oregon", stateProvince: "OR"},
    {regionField: "stateProvince", id: "WA", label: "Washington", stateProvince: "WA"}
];

hortis.tests.makeNurseryPackage = () => hortis.viz.fromRows({
    obs: hortis.tests.obsRows.map((row, i) => ({...row, project: i < 3 ? "OR" : "WA", stateProvince: i < 3 ? "OR" : "WA"})),
    taxa: hortis.tests.nurseryTaxaRows(),
    regionIndirection: hortis.tests.nurseryRegionRows()
});

QUnit.test("A plant's mark links to its garden page, else its taxon page, else a search of OregonFlora", function (assert) {
    const links = {
        garden: "https://oregonflora.org/taxa/garden.php?taxon=",
        taxon: "https://oregonflora.org/taxa/index.php?taxon=",
        search: "https://oregonflora.org/taxa/search.php?search=",
        idField: "oregonFloraTaxonId",
        growNativeField: "oregonGrowNative"
    };
    const link = row => hortis.oregonNursery.link({iNaturalistTaxonName: "Rosa nutkana", ...row}, links);
    assert.equal(link({oregonFloraTaxonId: "4890", oregonGrowNative: "1"}), "https://oregonflora.org/taxa/garden.php?taxon=4890",
        "A Grow Native links to its garden page");
    assert.equal(link({oregonFloraTaxonId: "4890", oregonGrowNative: ""}), "https://oregonflora.org/taxa/index.php?taxon=4890",
        "Another plant known to OregonFlora links to its taxon page");
    assert.equal(link({}), "https://oregonflora.org/taxa/search.php?search=Rosa%20nutkana", "A plant unknown to it links to a search");
});

QUnit.test("Plants available from Oregon's nurseries are marked whilst Oregon is selected", function (assert) {
    const that = hortis.tests.nurseryLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    hortis.tests.selectTab("seed");
    const seed = qs(".imerss-seed-mix");
    assert.equal(qsa(".mf-oregon-nursery", seed).length, 0, "No plant is marked whilst Oregon is not selected");

    that.regionFacet.body.regionFilter.filterState = {"Oregon": true};
    fluid.cell.stabilize();
    const marks = qsa(".mf-oregon-nursery", seed);
    assert.equal(marks.length, 1, "Once Oregon is selected, the one plant available is marked");
    assert.equal(marks[0].closest("label").querySelector("input").dataset.seed, "103", "The mark is beside Rosa nutkana");
    assert.equal(marks[0].getAttribute("href"), "https://oregonflora.org/taxa/search.php?search=Rosa%20nutkana", "It links to OregonFlora's search for the plant");
    assert.equal(marks[0].getAttribute("title"), "Commercially available from Oregon native plant vendors", "It bears its tooltip");

    that.regionFacet.body.regionFilter.filterState = {"Washington": true};
    fluid.cell.stabilize();
    assert.equal(qsa(".mf-oregon-nursery", seed).length, 0, "Selecting another state removes the marks");
    that.destroy();
});

// A loader with hortis.umamiAnalytics laid over it, as by a published page, reporting at once
fluid.def("hortis.tests.umamiLoader", {
    $layers: ["hortis.tests.viewsLoader", "hortis.umamiAnalytics"],
    umamiDelay: 0
});

QUnit.test("Changes of filters are reported to Umami, once stable, without the values of those of the map", async function (assert) {
    const tracked = [];
    window.umami = {track: (name, data) => tracked.push([name, data])};
    const settle = async () => {
        fluid.cell.stabilize();
        await new Promise(resolve => setTimeout(resolve, 10));
    };
    const that = hortis.tests.umamiLoader({container: hortis.tests.root()});
    await settle();
    assert.deepEqual(tracked, [], "Nothing is reported whilst every filter is empty");

    that.regionFacet.body.regionFilter.filterState = {"county:Benton": true};
    that.regionFacet.body.regionFilter.filterState = {"county:Benton": true, "county:Linn": true};
    await settle();
    assert.deepEqual(tracked, [["filter", {filter: "region", value: "county:Benton,county:Linn"}]],
        "A run of changes is reported once, with the state it ends in");

    that.regionFacet.body.regionFilter.filterState = {"county:Benton": true, "county:Linn": true};
    that.collectorFacet.body.collectorFilter.confirmAutocomplete("Charles Babbage");
    await settle();
    assert.deepEqual(tracked.slice(1), [["filter", {filter: "collector", value: "Charles Babbage"}]],
        "An unchanged state is not reported again, and the collector is reported by name");

    delete window.umami;
    that.destroy();
});

// A loader whose regions name the ecoregions they touch, as obp-private's R/assign-region-ecoregions.R writes them -
// Benton lies wholly within the Willamette Valley, Linn across it and the Cascades
fluid.def("hortis.tests.ecoregionLoader", {
    $layers: "hortis.tests.viewsLoader",
    regionIndirectionRows: [
        {regionField: "county", id: "Benton", label: "Benton", ecoregions: "Willamette Valley"},
        {regionField: "county", id: "Linn", label: "Linn", ecoregions: "Cascades|Willamette Valley"},
        {regionField: "ecoregion", id: "Cascades", label: "Cascades", ecoregions: "Cascades"},
        {regionField: "ecoregion", id: "Willamette Valley", label: "Willamette Valley", ecoregions: "Willamette Valley"}
    ],
    seedMix: {
        $component: {
            ecoregionFields: ["ecoregion"]
        }
    }
});

QUnit.test("The seed mix evaluator draws only on the plants and bees of the ecoregions of the site", function (assert) {
    const that = hortis.tests.ecoregionLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    hortis.tests.selectTab("seed");
    const seed = qs(".imerss-seed-mix");
    const candidates = () => qsa("input[data-seed]", seed).map(input => input.dataset.seed).sort();
    assert.deepEqual(candidates(), ["103", "203"], "With no site, every plant is a candidate");

    that.regionFacet.body.regionFilter.filterState = {"county:Benton": true};
    fluid.cell.stabilize();
    assert.deepEqual([...that.seedMix.siteEcoregions], ["Willamette Valley"], "A county within one ecoregion constrains the site to it");
    assert.deepEqual(candidates(), ["103"], "Only the plant recorded in the Willamette Valley is a candidate");
    assert.deepEqual([...that.seedMix.network.beeRows.keys()].sort(), ["12", "13", "22"], "and only the bees recorded there on it");
    assert.ok(qs(".mf-seednote", seed).textContent.includes("Level-3 ecoregion (Willamette Valley);"), "The note names the ecoregion");

    that.regionFacet.body.regionFilter.filterState = {"county:Linn": true};
    fluid.cell.stabilize();
    assert.deepEqual(candidates(), ["103", "203"], "A county across two ecoregions draws on both");
    that.destroy();
});

// A loader of the data set of two states of hortis.tests.nurseryLoader, whose package holds when each project's data
// was last updated
fluid.def("hortis.tests.projectsLoader", {
    $layers: "hortis.tests.nurseryLoader",
    pkg: "$compute:hortis.tests.makeProjectsPackage()"
});

hortis.tests.makeProjectsPackage = () => hortis.viz.fromRows({
    obs: hortis.tests.obsRows.map((row, i) => ({...row, project: i < 3 ? "OR" : "WA", stateProvince: i < 3 ? "OR" : "WA"})),
    taxa: hortis.tests.nurseryTaxaRows(),
    regionIndirection: hortis.tests.nurseryRegionRows(),
    projects: [
        {project: "OR", updated: "2026-02-09", updatedPrecision: "day"},
        {project: "WA", updated: "2025-11-01", updatedPrecision: "month"}
    ]
});

QUnit.test("Projects having observations shown are credited over the map", function (assert) {
    const that = hortis.tests.projectsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const credits = qs(".imerss-dataset-credits");
    const badges = () => qsa(".imerss-dataset-badge", credits).map(badge => badge.textContent.trim());
    assert.notOk(credits.hidden, "The credits are shown");
    assert.equal(qs(".imerss-dataset-credits-list", credits).getAttribute("aria-label"), "Projects whose data is shown",
        "In a list labelled for screen readers");
    assert.deepEqual(badges(), ["OBA", "WABA"], "Both projects having observations are credited, in the order configured");
    assert.deepEqual(qsa(".imerss-dataset-name", credits).map(name => name.textContent), ["Oregon Bee Atlas", "Washington Bee Atlas"],
        "Each by its name");

    that.regionFacet.body.regionFilter.filterState = {"Washington": true};
    fluid.cell.stabilize();
    assert.deepEqual(badges(), ["WABA"], "Once the observations are filtered to one project's, only it is credited");

    const tooltip = that.datasetCredits.renderTooltip("WA");
    assert.ok(tooltip.includes("Click to copy data citation: Author, A., B. Author (2026). Washington Bee Atlas Collection"),
        "The badge's tooltip offers its citation");
    assert.ok(tooltip.includes("(Last updated November 2025)"), "and says when its data was last updated, to the month if only that is known");
    that.destroy();
});

QUnit.test("A project's badge copies its citation to the clipboard, and acknowledges it", async function (assert) {
    const copied = [], timers = [];
    const global = {
        navigator: {clipboard: {writeText: text => {
            copied.push(text);
            return Promise.resolve();
        }}},
        setTimeout: fn => timers.push(fn)
    };
    const row = {copied: false};
    await hortis.datasetCredits.copy(row, "Zand, B., L. Best (2026). Native Bee Society of BC Bee Atlas Collection", global);
    assert.deepEqual(copied, ["Zand, B., L. Best (2026). Native Bee Society of BC Bee Atlas Collection"], "The citation is copied");
    assert.ok(row.copied, "The copy is acknowledged");
    timers.forEach(fn => fn());
    assert.notOk(row.copied, "until a moment later");
});

QUnit.test("The dates of the projects' data are written in full", function (assert) {
    const format = hortis.datasetCredits.formatDate;
    assert.equal(format("2026-05-10", "day"), "May 10th, 2026", "A day");
    assert.deepEqual(["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-21", "2026-03-22"]
        .map(date => format(date, "day")),
    ["March 1st, 2026", "March 2nd, 2026", "March 3rd, 2026", "March 11th, 2026", "March 12th, 2026", "March 13th, 2026",
        "March 21st, 2026", "March 22nd, 2026"], "Each with its ordinal suffix");
    assert.equal(format("2025-11-01", "month"), "November 2025", "A month alone");
});

QUnit.test("The labels of the bipartite network unfold the filter sections of their taxa", function (assert) {
    const that = hortis.tests.viewsLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    that.shell.filtersClosed = true;
    fluid.cell.stabilize();
    const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
    label.textContent = "Plants";
    hortis.bipartite.makeFacetButton(label, "plants", that.bipartite);
    assert.equal(label.getAttribute("role"), "button", "The label is a button");
    assert.equal(label.getAttribute("tabindex"), "0", "which may be focused");
    assert.notOk(that.plantFacet.open, "The plants' section is closed");

    label.dispatchEvent(new window.Event("click"));
    assert.ok(that.plantFacet.open, "Clicking the label unfolds the plants' section");
    assert.notOk(that.shell.filtersClosed, "and opens the filter pane");
    assert.notOk(that.beeFacet.open, "The bees' section is left closed");

    const bees = document.createElementNS("http://www.w3.org/2000/svg", "text");
    bees.textContent = "Bees";
    hortis.bipartite.makeFacetButton(bees, "bees", that.bipartite);
    const enter = new window.Event("keydown");
    enter.key = "Enter";
    bees.dispatchEvent(enter);
    assert.ok(that.beeFacet.open, "Enter on the label of the bees unfolds theirs");
    that.destroy();
});
