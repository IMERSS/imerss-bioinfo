/* global QUnit, hortis */

"use strict";

fluid.registerNamespace("hortis.tests");

QUnit.module("BBEA visualisation on Infusion 6 - core dataflow", {before: hortis.tests.loadAllImports});

QUnit.config.reorder = false;

// Counts evaluations of the interactions table, to verify that the dataflow diamond is evaluated once per change
hortis.tests.interactionCounts = 0;

hortis.tests.countingCount = function (...args) {
    ++hortis.tests.interactionCounts;
    return hortis.interactions.count(...args);
};

fluid.def("hortis.tests.bbeaLoader", {
    $layers: "hortis.beaVizLoader",
    // The test's data, as a columnar data package made in memory - see hortis.viz.fromRows
    pkg: "$compute:hortis.tests.makePackage()",
    taxaRows: hortis.tests.taxaRows,
    regionIndirectionRows: hortis.tests.regionIndirectionRows || [],
    // Don't fetch the index of volunteers' reports
    collectorFacet: {
        $component: {
            body: {
                $component: {
                    collectorReportLinker: {
                        $component: {
                            reportIndex: {}
                        }
                    }
                }
            }
        }
    },
    regionLeadingFields: ["ecoregion"],
    interactions: {
        $component: {
            result: "$compute:hortis.tests.countingCount({self}.pkg, {self}.selection, {self}.pairs, {self}.plantSelection, {self}.pollSelection, {self}.rowById)"
        }
    }
});

const qs = (sel, parent) => (parent || document).querySelector(sel);
const qsa = (sel, parent) => [...(parent || document).querySelectorAll(sel)];

/**
 * Find the names of the rows displayed by a checklist.
 * @param {String} holderSelector - The selector of the checklist's holder
 * @return {String[]} The scientific names of the displayed rows, in document order
 */
hortis.tests.displayedNames = function (holderSelector) {
    return qsa(holderSelector + " .checklist-scientific-name").map(node => node.textContent);
};

hortis.tests.checkboxFor = function (holderSelector, id) {
    return qs(`${holderSelector} input.checklist-check[data-row-id="${id}"]`);
};

hortis.tests.click = function (element) {
    element.dispatchEvent(new Event("click", {bubbles: true}));
    fluid.cell.stabilize();
};

hortis.tests.change = function (element) {
    element.dispatchEvent(new Event("change", {bubbles: true}));
    fluid.cell.stabilize();
};

hortis.tests.reporterText = () => qs(".imerss-record-reporter").textContent.replace(/\s+/g, " ").trim();

QUnit.test("Initial dataflow and rendering", function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();

    assert.equal(that.filteredObs.count, 5, "All observations pass the filters initially");
    assert.equal(that.finalFilteredObs.count, 5, "All observations pass the empty taxon selections");
    assert.equal(Object.keys(that.interactions.crossTable).length, 4, "Four distinct plant-pollinator pairs are counted");
    assert.equal(hortis.tests.reporterText(), "Displaying 5 of 5 records", "Record reporter rendered");

    assert.deepEqual(hortis.tests.displayedNames(".imerss-pollinators"), ["Anthophila", "Andrenidae", "Apidae"],
        "Bee checklist shows its root and families, with genera folded away");
    assert.deepEqual(hortis.tests.displayedNames(".imerss-plants"), ["Plantae", "Asterales", "Rosales"],
        "Plant checklist shows its root and orders");
    // Its "Expand all to" and "Collapse all to" controls each offer a prompt and the bee checklist's ranks beneath its
    // first, down to subspecies
    assert.equal(qsa(".imerss-pollinators .imerss-rank-fold option").length, 14, "Rank fold controls rendered");
    that.destroy();
});

QUnit.test("Checking a family selects its descendants and filters the interactions", function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();

    const apidae = hortis.tests.checkboxFor(".imerss-pollinators", "10");
    apidae.checked = true;
    hortis.tests.click(apidae);

    assert.deepEqual(Object.keys(that.beeFacet.body.pollChecklist.rowSelection).sort(), ["10"],
        "Selection holds the checked family - its descendants are hidden by folding");
    assert.equal(that.beeFacet.body.pollChecklist.idToState["12"].selected, "selected", "A species within the family is selected");
    assert.equal(that.beeFacet.body.pollChecklist.idToState["1"].selected, "indeterminate", "The root is indeterminate");
    assert.equal(that.finalFilteredObs.count, 3, "Only observations of Apidae survive");
    assert.equal(hortis.tests.reporterText(), "Displaying 3 of 5 records", "Record reporter updated");

    const root = hortis.tests.checkboxFor(".imerss-pollinators", "1");
    assert.ok(root.hasAttribute("indeterminate"), "Root checkbox is rendered indeterminate");
    assert.notOk(root.hasAttribute("checked"), "Root checkbox is not rendered checked");
    assert.ok(hortis.tests.checkboxFor(".imerss-pollinators", "10").checked, "Family checkbox is checked");
    that.destroy();
});

QUnit.test("Folding", function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();

    hortis.tests.click(qs(".imerss-pollinators .checklist-fold-control.active[data-row-id=\"10\"]"));
    assert.deepEqual(hortis.tests.displayedNames(".imerss-pollinators"), ["Anthophila", "Andrenidae", "Apidae", "Bombus"],
        "Unfolding Apidae reveals its genus");
    hortis.tests.click(qs(".imerss-pollinators .checklist-fold-control.active[data-row-id=\"11\"]"));
    assert.deepEqual(hortis.tests.displayedNames(".imerss-pollinators"),
        ["Anthophila", "Andrenidae", "Apidae", "Bombus", "Bombus mixtus", "Bombus vosnesenskii"], "Unfolding Bombus reveals its species");
    assert.equal(Object.keys(that.beeFacet.body.pollChecklist.rowSelection).length, 7, "With nothing selected, every displayed row and NO_TAXON is selected");

    that.beeFacet.body.pollChecklist.foldToRank("family", false);
    fluid.cell.stabilize();
    assert.deepEqual(hortis.tests.displayedNames(".imerss-pollinators"), ["Anthophila", "Andrenidae", "Apidae"],
        "Collapsing to family hides the genera");
    that.destroy();
});

QUnit.test("Filters narrow the checklists, which keep their selections", function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();

    const apidae = hortis.tests.checkboxFor(".imerss-pollinators", "10");
    apidae.checked = true;
    hortis.tests.click(apidae);

    // The sex filter's checkboxes are bound two-way to its filterState - female is the first
    const female = qsa(".imerss-sex-filter input")[0];
    female.checked = true;
    hortis.tests.change(female);
    assert.deepEqual(that.beeFacet.body.pollChecklist.extraFilter.filterState, {male: false, female: true}, "Sex filter state written back from the DOM");
    assert.equal(that.filteredObs.count, 3, "Three observations are of females");
    assert.equal(that.finalFilteredObs.count, 2, "Two of them are of Apidae");

    // Each month's checkbox is bound two-way to its record in the phenology filter's state, through its $for
    const june = qsa(".imerss-phenology-filter input")[5];
    june.checked = true;
    hortis.tests.change(june);
    assert.equal(that.phenologyFacet.body.phenologyFilter.filterState.months[5].checked, true, "June written through to the phenology filter's state");
    assert.equal(that.filteredObs.count, 1, "One female observation in June");
    assert.deepEqual(hortis.tests.displayedNames(".imerss-pollinators"), ["Anthophila", "Apidae"], "Andrenidae has left the bee checklist");
    assert.equal(that.finalFilteredObs.count, 1, "The June observation is of Apidae");

    hortis.tests.interactionCounts = 0;
    june.checked = false;
    hortis.tests.change(june);
    assert.equal(hortis.tests.interactionCounts, 1, "The interactions table, reached by several paths, is evaluated once for the change");
    assert.deepEqual(hortis.tests.displayedNames(".imerss-pollinators"), ["Anthophila", "Andrenidae", "Apidae"], "Andrenidae has returned");
    assert.equal(that.beeFacet.body.pollChecklist.idToState["10"].selected, "selected", "Apidae is still selected");
    assert.equal(that.finalFilteredObs.count, 2, "Selection of Apidae still applies");
    assert.equal(that.beeFacet.body.pollChecklist.extraFilter.filterSummary.count, 1, "Sex filter summarises one selected sex");
    that.destroy();
});

QUnit.test("Reset control", function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();

    const apidae = hortis.tests.checkboxFor(".imerss-pollinators", "10");
    apidae.checked = true;
    hortis.tests.click(apidae);
    that.beeFacet.body.pollChecklist.extraFilter.filterState.male = true;
    fluid.cell.stabilize();
    assert.equal(that.finalFilteredObs.count, 1, "One observation of a male of Apidae");

    hortis.tests.click(qs(".imerss-reset-filter"));
    assert.equal(that.finalFilteredObs.count, 5, "Every observation survives after reset");
    assert.notOk(hortis.tests.checkboxFor(".imerss-pollinators", "10").checked, "Family checkbox is unchecked");
    assert.notOk(qsa(".imerss-sex-filter input")[1].checked, "Male checkbox is unchecked");
    that.destroy();
});

// Enters a value into an input and commits it, as by typing into a text input and leaving it
hortis.tests.input = function (element, value) {
    element.value = value;
    element.dispatchEvent(new Event("input", {bubbles: true}));
    element.dispatchEvent(new Event("change", {bubbles: true}));
    fluid.cell.stabilize();
};

// Slides a range input to a value without releasing it, as each of the many input events of a drag does
hortis.tests.slide = function (element, value) {
    element.value = value;
    element.dispatchEvent(new Event("input", {bubbles: true}));
    fluid.cell.stabilize();
};

// Waits for the thumbs of a dual range input to have rested for long enough that the values slid to are written to its
// range - see hortis.dualRangeInput.commitDelay
hortis.tests.rest = async function () {
    await new Promise(resolve => setTimeout(resolve, hortis.dualRangeInput.commitDelay + 20));
    fluid.cell.stabilize();
};

// Slides a range input to a value and lets it rest, whereupon the value is written to its range
hortis.tests.slideAndRest = async function (element, value) {
    hortis.tests.slide(element, value);
    await hortis.tests.rest();
};

/**
 * Tick or untick a region's checkbox, and wait for the filter to apply it - which it does only in a later task, by
 * fluid.invokeLater, so that the browser may paint the tick first - see hortis.groupedRegionFilter.change.
 * @param {Element} check - The checkbox, already ticked or unticked
 * @return {Promise} A promise which resolves once the change is applied
 */
hortis.tests.changeRegion = async function (check) {
    check.dispatchEvent(new Event("change", {bubbles: true}));
    await new Promise(resolve => setTimeout(resolve, 0));
    fluid.cell.stabilize();
};

QUnit.test("Grouped region filter", async function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const groupNames = () => qsa(".imerss-region-filter .imerss-group-name").map(node => node.textContent);
    assert.deepEqual(groupNames(), ["ecoregion", "county"], "Leading field's group listed first");
    const groupBody = index => qs(`.imerss-region-filter .imerss-group[data-group="${index}"] .imerss-group-body`);
    assert.ok(groupBody(0).hidden, "Groups are initially folded");

    hortis.tests.click(qs(".imerss-region-filter .imerss-group-head[data-group=\"0\"]"));
    assert.notOk(groupBody(0).hidden, "Clicking a group's head unfolds it");

    const cascades = qs(".imerss-region-filter .imerss-region-check[data-region-key=\"ecoregion:Cascades\"]");
    cascades.checked = true;
    cascades.dispatchEvent(new Event("change", {bubbles: true}));
    fluid.cell.stabilize();
    assert.equal(that.filteredObs.count, 5, "The filter is not applied within the event, so that the tick is painted at once");
    assert.ok(cascades.checked, "whilst the checkbox shows its tick");
    await new Promise(resolve => setTimeout(resolve, 0));
    fluid.cell.stabilize();
    assert.equal(that.filteredObs.count, 2, "Two observations in the Cascades");
    const benton = qs(".imerss-region-filter .imerss-region-check[data-region-key=\"county:Benton\"]");
    benton.checked = true;
    await hortis.tests.changeRegion(benton);
    assert.equal(that.filteredObs.count, 1, "Selections in different groups are ANDed");
    assert.equal(qs(".imerss-region-filter .imerss-group[data-group=\"1\"] .imerss-group-state").textContent, "1", "Group badge counts its selections");
    assert.equal(that.regionFacet.body.regionFilter.filterSummary.count, 2, "Filter summarises two selected regions");
    assert.deepEqual({...that.regionFacet.body.regionFilter.filterState}, {"ecoregion:Cascades": true, "county:Benton": true},
        "Regions are selected by their names");

    hortis.tests.input(qs(".imerss-region-filter .imerss-region-search"), "lin");
    assert.equal(that.regionFacet.body.regionFilter.query, "lin", "Search box written back to the query");
    assert.ok(qs(".imerss-region-filter .imerss-group[data-group=\"0\"]").hidden, "A group without matches is hidden whilst searching");
    assert.notOk(groupBody(1).hidden, "A group with matches is unfolded whilst searching");
    const visibleRows = qsa(".imerss-region-filter .imerss-group[data-group=\"1\"] .imerss-check:not(.imerss-check-hidden)").map(node => node.textContent);
    assert.deepEqual(visibleRows, ["Linn"], "Only matching regions are shown");

    that.regionFacet.body.regionFilter.reset();
    fluid.cell.stabilize();
    assert.equal(that.filteredObs.count, 5, "Reset restores every observation");
    assert.equal(qs(".imerss-region-filter .imerss-region-search").value, "", "Reset clears the search box");
    that.destroy();
});

QUnit.test("Collector filter", function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const collector = that.collectorFacet.body.collectorFilter;
    let suggestions;
    collector.queryAutocomplete("bab", results => suggestions = results);
    assert.deepEqual(suggestions, ["Charles Babbage"], "Collectors split from multiple recorders are suggested");
    collector.queryAutocomplete("ba", results => suggestions = results);
    assert.deepEqual(suggestions, [], "No suggestions for fewer than three characters");

    const clear = qs(".imerss-collector-filter .imerss-filter-clear");
    assert.ok(clear.classList.contains("fl-hidden"), "Clear control hidden whilst no collector is chosen");
    collector.confirmAutocomplete("Charles Babbage");
    fluid.cell.stabilize();
    assert.equal(that.filteredObs.count, 2, "Observations filtered to the chosen collector");
    assert.notOk(clear.classList.contains("fl-hidden"), "Clear control shown");
    hortis.tests.click(clear);
    assert.equal(that.filteredObs.count, 5, "Clear control resets the filter");
    that.destroy();
});

QUnit.test("Elevation filter", async function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const elevation = that.elevationFacet.body.elevationFilter;
    assert.deepEqual({...elevation.dualRangeInput.range}, {min: 100, max: 1500}, "Range tracks the elevations in the data");
    assert.deepEqual(qsa(".imerss-elevation-filter .dual-range-values span").map(node => node.textContent), ["100 m", "100 - 1500 m", "1500 m"],
        "Range rendered");
    assert.equal(elevation.filterSummary.count, 0, "Filter is inactive over the full range");

    await hortis.tests.slideAndRest(qs(".imerss-elevation-filter .dual-range-max"), "950");
    assert.equal(elevation.dualRangeInput.range.max, 950, "Moving the upper input narrows the range");
    assert.equal(that.filteredObs.count, 4, "Observations above 950 m are excluded");
    assert.equal(elevation.filterSummary.count, 1, "Filter summarises its narrowed range");

    elevation.reset();
    fluid.cell.stabilize();
    assert.equal(that.filteredObs.count, 5, "Reset restores the full range");
    that.destroy();
});

QUnit.test("Checklist search selects the chosen taxon", function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const search = that.beeFacet.body.pollChecklist.search;
    let suggestions;
    search.queryAutocomplete("bombus", results => suggestions = results);
    assert.deepEqual(suggestions.map(row => row.id), ["11", "12", "13"], "Displayed taxa matching the query are suggested");
    search.confirmAutocomplete(suggestions[1]);
    fluid.cell.stabilize();
    assert.equal(that.beeFacet.body.pollChecklist.idToState["12"].selected, "selected", "Chosen taxon is selected");
    assert.notEqual(that.beeFacet.body.pollChecklist.idToState["11"].folded, "folded", "Its genus is unfolded to show it");
    assert.equal(that.finalFilteredObs.count, 2, "Observations filtered to the chosen taxon");
    that.destroy();
});

QUnit.test("Filter states are held in the URL", async function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const hashManager = fluid.hashManager.instance;
    const hash = () => ({...hashManager.hash});
    assert.deepEqual(hash(), {}, "Nothing is held in the URL whilst no filter is active");

    const checklist = that.beeFacet.body.pollChecklist;
    checklist.check("10", true);
    fluid.cell.stabilize();
    assert.deepEqual(hash(), {bees: "10"}, "Selecting a family holds its id alone, and not those of its descendants");
    checklist.check("13", false);
    fluid.cell.stabilize();
    assert.equal(hash().bees, "12", "Deselecting a species within the family holds its selected sibling in place of the family");
    checklist.reset();

    const elevation = that.elevationFacet.body.elevationFilter;
    await hortis.tests.slideAndRest(qs(".imerss-elevation-filter .dual-range-max"), "950");
    assert.equal(hash().elevation, "100,950", "Moving the dual range input writes the elevation range through its lens to the URL");
    assert.deepEqual(elevation.filterState, {lower: 100, upper: 950}, "The filter's state is a view of its entry in the URL");
    elevation.reset();
    fluid.cell.stabilize();
    assert.equal(hash().elevation, undefined, "Resetting the filter removes its entry from the URL");
    assert.deepEqual({...elevation.dualRangeInput.range}, {min: 100, max: 1500}, "Input returns to the full range");

    const june = qsa(".imerss-phenology-filter input")[5];
    june.checked = true;
    hortis.tests.change(june);
    assert.equal(hash().phenology, "6", "Checking a month holds its number in the URL");
    checklist.extraFilter.filterState.female = true;
    fluid.cell.stabilize();
    assert.equal(hash().sex, "female", "Checking a sex holds its name in the URL");
    that.collectorFacet.body.collectorFilter.confirmAutocomplete("Charles Babbage");
    fluid.cell.stabilize();
    assert.equal(hash().collector, "Charles Babbage", "Choosing a collector holds the name in the URL");

    // As when the user navigates the URL's history
    hashManager.hash = {region: "ecoregion:Cascades", elevation: "200,800", plants: "103"};
    fluid.cell.stabilize();
    assert.deepEqual({...that.regionFacet.body.regionFilter.filterState}, {"ecoregion:Cascades": true}, "Region filter follows the URL, by region name");
    assert.deepEqual({...elevation.dualRangeInput.range}, {min: 200, max: 800}, "Elevation filter's input follows the URL through both lenses");
    assert.deepEqual({...that.plantFacet.body.plantChecklist.filterState}, {103: true}, "Plant checklist follows the URL");
    assert.equal(that.collectorFacet.body.collectorFilter.filterState, null, "Filter absent from the URL reverts to its empty state");
    assert.equal(that.phenologyFacet.body.phenologyFilter.filterState.months[5].checked, false, "Month absent from the URL is unchecked");
    that.destroy();
});

QUnit.test("Phenology filter chooses months or a period of the year, exclusively", async function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const hashManager = fluid.hashManager.instance;
    const hash = () => ({...hashManager.hash});
    const phenology = that.phenologyFacet.body.phenologyFilter;
    // The number in the year of a day, from its month from 1 to 12 and its day of the month
    const day = (month, date) => hortis.phenologyFilter.dayOfYear(month - 1, date);
    const months = () => qsa(".imerss-phenology-months input");
    const minInput = qs(".imerss-phenology-period .dual-range-min"),
        maxInput = qs(".imerss-phenology-period .dual-range-max");

    assert.deepEqual({...phenology.dualRangeInput.range}, {min: 0, max: day(12, 31)},
        "The period spans the whole year, whatever the observations' days");
    const values = () => qsa(".imerss-phenology-period .dual-range-values span").map(node => node.textContent);
    assert.deepEqual(values(), ["1 Jan", "1 Jan - 31 Dec", "31 Dec"],
        "The ends of the year, and between them the period, are shown as days of the year");
    assert.ok(qs(".imerss-phenology-period .dual-range-holder").classList.contains("dual-range-split"),
        "The period's thumbs lie on opposite sides of the track");
    assert.deepEqual(phenology.dualRangeInput.ticks, [...fluid.iota(12, 1).map(month => day(month, 1)), day(12, 31)],
        "A detent is marked at the first day of each month, and at the end of the year");
    assert.equal(qsa(".imerss-phenology-period .dual-range-tick").length, 13, "Each detent is rendered");
    assert.deepEqual([...qsa(".imerss-phenology-period .dual-range-tick-label-long")].map(label => label.textContent),
        hortis.shortMonths, "The space between each detent and the next is labelled with its month");
    assert.equal(hortis.phenologyFilter.toDay("2019-03-01"), day(3, 1), "A day falls on the same day of the year in any year");
    assert.ok(!minInput.disabled && !months()[5].disabled, "Neither mode is disabled before either is operated");

    await hortis.tests.slideAndRest(maxInput, String(day(6, 15)));
    assert.deepEqual(phenology.filterState.days, {lower: 0, upper: day(6, 15)},
        "Moving the input chooses a period, written through its lens to the filter's state");
    assert.equal(hash().phenology, "01-01~06-15", "The period is held in the URL as the months and days of its ends");
    assert.equal(that.filteredObs.count, 4, "Four observations fall within the period");
    assert.equal(values()[1], "1 Jan - 15 Jun", "The period shows the day slid to");
    assert.ok(months().every(input => input.disabled), "Choosing a period disables the months");
    assert.ok(!minInput.disabled, "The period's input is not disabled");
    assert.equal(phenology.filterSummary.count, 1, "The filter summarises its period");

    phenology.reset();
    fluid.cell.stabilize();
    assert.equal(hash().phenology, undefined, "Resetting the filter removes its period from the URL");
    assert.ok(months().every(input => !input.disabled), "Resetting the filter enables the months");

    const june = months()[5];
    june.checked = true;
    hortis.tests.change(june);
    assert.ok(minInput.disabled && maxInput.disabled, "Checking a month disables the period's input");
    assert.equal(hash().phenology, "6", "The month is held in the URL");

    // As when the user navigates the URL's history
    hashManager.hash = {phenology: "05-01~06-30"};
    fluid.cell.stabilize();
    assert.deepEqual({...phenology.dualRangeInput.range}, {min: day(5, 1), max: day(6, 30)},
        "The period's input follows the URL through both lenses");
    assert.ok(!june.checked && june.disabled, "The month is cleared and disabled by a period in the URL");
    assert.equal(that.filteredObs.count, 2, "Two observations fall within the period from the URL");

    // A period held in the URL by an earlier version of the filter, as full dates, is read by their months and days
    hashManager.hash = {phenology: "2023-05-01~2023-06-30"};
    fluid.cell.stabilize();
    assert.deepEqual({...phenology.filterState.days}, {lower: day(5, 1), upper: day(6, 30)},
        "A period of full dates is read as a period of the year");
    that.destroy();
});

QUnit.test("Split thumbs may choose a single day, may not pass each other, and move together as the fill is dragged", async function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const phenology = that.phenologyFacet.body.phenologyFilter;
    const day = (month, date) => hortis.phenologyFilter.dayOfYear(month - 1, date);
    const minInput = qs(".imerss-phenology-period .dual-range-min"),
        maxInput = qs(".imerss-phenology-period .dual-range-max");
    const span = () => qs(".imerss-phenology-period .dual-range-values span:nth-child(2)").textContent;
    assert.ok(!qs(".imerss-elevation-filter .dual-range-holder").classList.contains("dual-range-split"),
        "The elevation filter's thumbs lie on the track, as configured");

    await hortis.tests.slideAndRest(minInput, String(day(6, 10)));
    await hortis.tests.slideAndRest(maxInput, String(day(6, 10)));
    assert.deepEqual(phenology.filterState.days, {lower: day(6, 10), upper: day(6, 10)}, "Both thumbs may rest on one day");
    assert.equal(span(), "10 Jun", "A period of one day is shown as that day");

    await hortis.tests.slideAndRest(maxInput, String(day(6, 1)));
    assert.equal(+maxInput.value, day(6, 10), "The upper thumb is held at the lower thumb's value");
    assert.deepEqual(phenology.filterState.days, {lower: day(6, 10), upper: day(6, 10)}, "The period is not inverted");

    await hortis.tests.slideAndRest(maxInput, String(day(6, 20)));
    const fill = qs(".imerss-phenology-period .dual-range-fill");
    // The document is not laid out under node - each pixel the pointer moves is taken as a day
    phenology.dualRangeInput.control.stepsPerPixel = () => 1;
    const pointer = (type, x) => Object.assign(new Event(type, {bubbles: true}), {button: 0, clientX: x});
    fill.dispatchEvent(pointer("pointerdown", 100));
    document.dispatchEvent(pointer("pointermove", 130));
    document.dispatchEvent(pointer("pointerup", 130));
    await hortis.tests.rest();
    assert.deepEqual(phenology.filterState.days, {lower: day(7, 10), upper: day(7, 20)},
        "Dragging the fill moves the whole period, keeping its extent");
    assert.deepEqual([+minInput.value, +maxInput.value], [day(7, 10), day(7, 20)], "Both thumbs follow the fill");

    fill.dispatchEvent(pointer("pointerdown", 100));
    document.dispatchEvent(pointer("pointermove", 500));
    document.dispatchEvent(pointer("pointerup", 100));
    await hortis.tests.rest();
    assert.deepEqual(phenology.filterState.days, {lower: day(12, 31) - 10, upper: day(12, 31)},
        "A drag past the end of the year stops there");
    that.destroy();
});

QUnit.test("Sliding a range input filters once the thumbs come to rest, coalescing the input events", async function (assert) {
    const that = hortis.tests.bbeaLoader({container: hortis.tests.root()});
    fluid.cell.stabilize();
    const elevation = that.elevationFacet.body.elevationFilter;
    const maxInput = qs(".imerss-elevation-filter .dual-range-max");
    // Each write of the range passes back through its lens to the filter's state
    const toState = hortis.elevationFilter.toState;
    let writes = 0;
    hortis.elevationFilter.toState = (...args) => {
        writes++;
        return toState(...args);
    };
    [1400, 1200, 1000, 950].forEach(value => hortis.tests.slide(maxInput, String(value)));
    assert.equal(elevation.dualRangeInput.range.max, 1500, "The range is not written as each input event arrives");
    assert.equal(qs(".imerss-elevation-filter .dual-range-values span:nth-child(2)").textContent, "100 - 950 m", "The label follows the thumb at once");
    await hortis.tests.rest();
    assert.equal(elevation.dualRangeInput.range.max, 950, "The range is written once the thumbs have rested");
    assert.equal(writes, 1, "Four input events are coalesced into a single write");
    hortis.elevationFilter.toState = toState;
    assert.equal(elevation.filterState.upper, 950, "The filter's state follows the range");
    hortis.tests.slide(maxInput, "900");
    maxInput.dispatchEvent(new Event("change", {bubbles: true}));
    fluid.cell.stabilize();
    assert.equal(elevation.dualRangeInput.range.max, 950, "Releasing the thumb does not write its value at once");
    await hortis.tests.rest();
    assert.equal(elevation.dualRangeInput.range.max, 900, "The value is written once the released thumb has rested");
    that.destroy();
});

QUnit.test("Codecs of filter states", function (assert) {
    const codecs = hortis.urlCodecs;
    assert.deepEqual(codecs.keys.decode(codecs.keys.encode({a: true, b: false, c: true})), {a: true, c: true}, "Keys round trip");
    assert.equal(codecs.keys.encode({}), undefined, "Empty hash of keys is held as nothing");
    const names = {"Oregon:USA Counties:Benton County": true, "Odd, 100% & name": true};
    const encodedNames = codecs.names.encode(names);
    assert.equal(encodedNames, "Oregon:USA Counties:Benton County,Odd%2C 100%25 & name", "Commas and % within names are escaped");
    assert.deepEqual(codecs.names.decode(encodedNames), names, "Names round trip through their codec");
    const rendered = fluid.hashManager.render({region: encodedNames, pane: "net"});
    assert.deepEqual(codecs.names.decode(fluid.hashManager.parse(rendered).region), names, "and through the URL's hash");
    assert.equal(fluid.hashManager.parse(rendered).pane, "net", "A & within a name does not split the hash");
    assert.deepEqual(hortis.sexFilter.urlCodec.decode(undefined), {male: false, female: false}, "Flags decode to every flag");
    assert.deepEqual(codecs.range.decode("1,2"), {lower: 1, upper: 2}, "Range decodes");
    assert.equal(codecs.range.decode("junk"), null, "Malformed range decodes to none");
    const features = [{geometry: {type: "Polygon", coordinates: [[[-123.1234567, 49.1], [-123.2, 49.3], [-123, 49.2], [-123.1234567, 49.1]]]}},
        {geometry: {type: "Polygon", coordinates: [[[1, 2], [3, 4], [5, 6], [1, 2]]]}}];
    const wkt = codecs.polygons.encode(features);
    assert.equal(wkt, "MULTIPOLYGON(((-123.12346 49.1,-123.2 49.3,-123 49.2,-123.12346 49.1)),((1 2,3 4,5 6,1 2)))", "Polygons encoded as WKT");
    assert.deepEqual(codecs.polygons.decode(wkt).map(feature => feature.geometry.coordinates),
        [[[[-123.12346, 49.1], [-123.2, 49.3], [-123, 49.2], [-123.12346, 49.1]]], [[[1, 2], [3, 4], [5, 6], [1, 2]]]], "WKT decoded to polygons");
    assert.equal(codecs.polygons.encode([features[1]]), "POLYGON((1 2,3 4,5 6,1 2))", "A single polygon is a POLYGON");
    assert.deepEqual(hortis.phenologyFilter.urlCodec.decode("1,12").months.filter(range => range.checked).map(range => range.month),
        ["January", "December"], "Months decoded by number");
    const period = hortis.phenologyFilter.urlCodec.decode("04-01~06-15");
    assert.equal(hortis.phenologyFilter.urlCodec.encode(period), "04-01~06-15", "Period round trips");
    assert.equal(hortis.phenologyFilter.urlCodec.encode(hortis.phenologyFilter.urlCodec.decode("02-29~12-31")), "02-29~12-31",
        "A period from 29 February to 31 December round trips");
    assert.ok(period.months.every(range => !range.checked), "A period checks no month");
    assert.equal(hortis.phenologyFilter.urlCodec.decode("junk~").days, null, "Malformed period decodes to none");
    assert.equal(hortis.phenologyFilter.urlCodec.decode("06-31~07-01").days, null, "A period with an invalid day decodes to none");
    assert.equal(hortis.phenologyFilter.urlCodec.decode("07-01~06-01").days, null, "A period ending before it starts decodes to none");
    assert.equal(hortis.phenologyFilter.formatDay(hortis.phenologyFilter.toDay("2024-04-01")), "1 Apr", "Days formatted as 1 Apr");
});

QUnit.test("Taxa are named by their authoritative names, or by iNaturalist names normalised to community standards", function (assert) {
    const subspecies = {id: "361496", rank: "subspecies", iNaturalistTaxonName: "Anthidiellum notatum robertsoni"};
    assert.equal(hortis.rowToScientific(subspecies), "Anthidiellum notatum ssp. robertsoni",
        "A subspecies without an authoritative name is named by its iNaturalist name, annotated with ssp.");
    assert.equal(hortis.rowToScientific({rank: "variety", iNaturalistTaxonName: "Ceanothus velutinus laevigatus"}),
        "Ceanothus velutinus var. laevigatus", "A variety's iNaturalist name is annotated with var.");
    assert.equal(hortis.rowToScientific({rank: "species", iNaturalistTaxonName: "Anthidiellum notatum"}), "Anthidiellum notatum",
        "A species' iNaturalist name is unchanged");
    assert.equal(hortis.rowToScientific({rank: "hybrid", iNaturalistTaxonName: "Salix × fragilis"}), "Salix × fragilis",
        "A hybrid's iNaturalist name is unchanged");
    assert.equal(hortis.normaliseINatName("Anthidiellum notatum ssp. robertsoni", "subspecies"), "Anthidiellum notatum ssp. robertsoni",
        "A name already annotated is unchanged");
    assert.equal(hortis.rowToScientific({...subspecies, scientificName: "Anthidiellum notatum ssp. robertsoni"}),
        "Anthidiellum notatum ssp. robertsoni", "An authoritative scientificName is preferred");
    assert.equal(hortis.rowToScientific({rank: "species", iNaturalistTaxonName: "Cerastium holosteoides",
        scientificName: "Cerastium fontanum ssp. vulgare"}), "Cerastium fontanum ssp. vulgare",
    "The checklist's scientificName is preferred where it differs from iNaturalist's name");
    assert.equal(hortis.rowToScientific({rank: "species", iNaturalistTaxonName: "Life", scientificName: ""}), "Life",
        "An empty scientificName falls back to the iNaturalist name");
    assert.equal(hortis.rowToScientific({...subspecies, taxonName: "Anthidiellum notatum robertsoni", scientificName: "Other"}),
        "Anthidiellum notatum robertsoni", "A curated taxonName is preferred above all");

    const node = hortis.checklist.entryNode({row: subspecies, children: []}, {}, {[subspecies.id]: {folded: "folded"}});
    assert.equal(node.attrs["class"], "checklist-row checklist-rank-subspecies", "The subspecies is rendered at its rank");
    const nameNode = node.children.find(child => child.attrs?.["class"] === "checklist-scientific-name");
    const text = nameNode.children.map(child => child.text ?? child.children[0].text).join("");
    assert.equal(text, "Anthidiellum notatum ssp. robertsoni", "The checklist renders the subspecies by its normalised name");
    const annote = nameNode.children.find(child => child.tag === "span");
    assert.deepEqual([annote?.attrs["class"], annote?.children[0].text], ["checklist-annote", "ssp."],
        "Its annotation is held in a span, so that it is set in Roman type");
});

QUnit.test("The region filter of a data set of several states nests each state's regions beneath it", function (assert) {
    const rows = [
        {regionField: "stateProvince", id: "OR", label: "Oregon", stateProvince: "OR"},
        {regionField: "stateProvince", id: "BC", label: "British Columbia", stateProvince: "BC"},
        {regionField: "USA Counties", id: "1", label: "Benton County", stateProvince: "OR"},
        {regionField: "USA Counties", id: "2", label: "Baker County", stateProvince: "OR"},
        {regionField: "US Ecoregions Level III", id: "1", label: "1. Coast Range", stateProvince: "OR"},
        {regionField: "BC Ecoprovinces", id: "1", label: "COM - Coast and Mountains", stateProvince: "BC"},
        {regionField: "project", id: "OR", label: "Oregon Bee Atlas", stateProvince: ""}
    ];
    const states = hortis.groupedRegionFilter.computeStates(rows, ["US Ecoregions Level III", "BC Ecoprovinces"]);
    assert.deepEqual(states.map(state => state.row.label), ["Oregon", "British Columbia"], "One entry for each state, in order");
    assert.deepEqual(states[0].groups.map(group => group.regionField), ["US Ecoregions Level III", "USA Counties"],
        "Oregon holds its own region fields alone, its leading field first");
    assert.deepEqual(states[0].groups[1].rows.map(({key}) => key), ["Oregon:USA Counties:Baker County", "Oregon:USA Counties:Benton County"],
        "Its counties are sorted by label, each named by its state, region field and label");
    assert.deepEqual(states[1].groups.map(group => group.regionField), ["BC Ecoprovinces"], "British Columbia holds no US regions");
    assert.equal(hortis.groupedRegionFilter.computeStates(rows.slice(2).map(row => fluid.censorKeys(row, ["stateProvince"])), []), null,
        "A table without rows of states is not nested");

    const predicates = state => hortis.groupedRegionFilter.predicates(rows, state);
    assert.deepEqual(predicates({}), [], "Nothing selected filters nothing");
    assert.deepEqual(predicates({"Oregon": true}), [{field: "stateProvince", op: "in", value: ["OR"]}], "Selecting a state selects its records");
    assert.deepEqual(predicates({"Oregon:USA Counties:Benton County": true, "Oregon:US Ecoregions Level III:1. Coast Range": true}), [
        {field: "stateProvince", op: "in", value: ["OR"]},
        {field: "USA Counties", op: "in", value: ["1"]},
        {field: "US Ecoregions Level III", op: "in", value: ["1"]}
    ], "Regions of one state select records of that state alone, ANDed between their fields");
    assert.deepEqual(predicates({"British Columbia": true, "Oregon:USA Counties:Benton County": true}), [{any: [
        {all: [{field: "stateProvince", op: "in", value: ["BC"]}]},
        {all: [{field: "stateProvince", op: "in", value: ["OR"]}, {field: "USA Counties", op: "in", value: ["1"]}]}
    ]}], "Selections of different states are alternatives");
    assert.deepEqual(predicates({"Oregon:USA Counties:Lane County": true}), [], "A name of no region of the table, e.g. from a stale URL, is ignored");
    assert.deepEqual(predicates({"project:Oregon Bee Atlas": true}), [{field: "project", op: "in", value: ["OR"]}],
        "Selecting a project selects its records, wherever they lie");
    assert.deepEqual(predicates({"project:Oregon Bee Atlas": true, "Oregon": true, "British Columbia": true}), [
        {field: "project", op: "in", value: ["OR"]},
        {any: [{all: [{field: "stateProvince", op: "in", value: ["OR"]}]}, {all: [{field: "stateProvince", op: "in", value: ["BC"]}]}]}
    ], "A project is required alongside the states, which are alternatives");

    const groups = hortis.groupedRegionFilter.computeGroups(rows, []);
    const render = (filterState, openGroups, query) => hortis.groupedRegionFilter.renderTree(groups, states, filterState, openGroups, query, "Region", "control");
    // The states, as rendered within the group "State or Province"
    const statesOf = tree => tree.children[0].children[2].children[1].children[1].children;
    const tree = render({"Oregon:USA Counties:Benton County": true}, {}, "");
    const topNodes = tree.children[0].children[2].children;
    assert.deepEqual(topNodes.map(node => node.children[0].children[1].children[0].text), ["Project", "State or Province"],
        "Projects and the states are rendered at the top level, under the names of their fields");
    assert.equal(topNodes[1].children[1].attrs.hidden, undefined, "The states are unfolded until the user folds them");
    assert.equal(render({}, {"stateProvince:folded": true}, "").children[0].children[2].children[1].children[1].attrs.hidden, "",
        "and folded once the user folds them");
    const stateNodes = statesOf(tree);
    assert.deepEqual(stateNodes.map(node => node.attrs["data-state"]), ["OR", "BC"], "Each state is rendered within the states");
    const head = stateNodes[0].children[0];
    assert.equal(head.children[0].attrs["data-region-key"], "Oregon", "A state's checkbox selects the state by its name");
    assert.equal(head.children[1].children[2].children[0].text, "1", "A state counts its selected regions");
    assert.equal(stateNodes[0].children[1].children.length, 2, "A state's body holds the groups of its regions");

    const searched = statesOf(render({}, {}, "coast"));
    assert.deepEqual(searched.map(node => node.attrs.hidden === undefined), [true, true], "A search shows each state with a matching region");
    const bakerSearch = statesOf(render({}, {}, "baker"));
    assert.deepEqual(bakerSearch.map(node => node.attrs.hidden === undefined), [true, false], "and hides each state without one");
});

// Two ecoregions side by side - West from longitude -124 to -122, East from -122 to -120 with a hole, between
// latitudes 44 and 46 - and a third, Far, at a distance, leaving a gap between it and East
hortis.tests.ecoregionTiling = () => hortis.ecoregions.parseTiling([
    {label: "West", wkt: "POLYGON ((-124 44, -122 44, -122 46, -124 46, -124 44))"},
    {label: "East", wkt: "MULTIPOLYGON (((-122 44, -120 44, -120 46, -122 46, -122 44), (-121.5 44.5, -120.5 44.5, -120.5 45.5, -121.5 45.5, -121.5 44.5)))"},
    {label: "Far", wkt: "MULTIPOLYGON (((-118 44, -117 44, -117 45, -118 45, -118 44)), ((-116 44, -115 44, -115 45, -116 45, -116 44)))"}
]);

QUnit.test("The ecoregions touched by a polygon drawn on the map are found in a tiling of the data's extent", function (assert) {
    const tiling = hortis.tests.ecoregionTiling();
    assert.deepEqual(tiling.map(tile => tile.polygons.length), [1, 1, 2], "Polygons and multipolygons are parsed");
    assert.deepEqual(tiling[1].polygons[0].rings.length, 2, "with their holes");
    assert.deepEqual(tiling[0].polygons[0].bbox, [-124, 44, -122, 46], "Each polygon is boxed");
    const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    assert.deepEqual(hortis.ecoregions.touchedBy(tiling, box(-123.5, 44.5, -123, 45)), ["West"], "A polygon within one ecoregion touches it alone");
    assert.deepEqual(hortis.ecoregions.touchedBy(tiling, box(-122.5, 44.5, -121.8, 45)), ["West", "East"], "A polygon across a boundary touches both");
    assert.deepEqual(hortis.ecoregions.touchedBy(tiling, box(-121.2, 44.8, -120.8, 45.2)), [], "A polygon within a hole touches none");
    assert.deepEqual(hortis.ecoregions.touchedBy(tiling, box(-119.5, 44.2, -119, 44.8)), [], "Nor does one within a gap");
    assert.deepEqual(hortis.ecoregions.touchedBy(tiling, box(-125, 43, -114, 47)), ["West", "East", "Far"],
        "A polygon enclosing ecoregions touches them all");
    const cellExpr = {snapToGrid: ["decimalLongitude", "decimalLatitude"], metres: 1000, baseLatitude: 45};
    const {latRes, longRes} = hortis.qdl.gridResolution(cellExpr);
    const cell = hortis.qdl.cellNumber(Math.floor(45 / latRes), Math.floor(-121.9 / longRes));
    assert.deepEqual(hortis.ecoregions.touchedBy(tiling, hortis.ecoregions.cellRing(cellExpr, cell)), ["East"], "A cell of the grid touches the ecoregion holding it");
});

QUnit.test("The ecoregions of a site are found from the predicates of the filters selecting it", function (assert) {
    const tiling = hortis.tests.ecoregionTiling();
    const indirectionRows = [
        {regionField: "stateProvince", id: "OR", label: "Oregon", stateProvince: "OR", ecoregions: ""},
        {regionField: "stateProvince", id: "WA", label: "Washington", stateProvince: "WA", ecoregions: ""},
        {regionField: "county", id: 1, label: "Benton", stateProvince: "OR", ecoregions: "West"},
        {regionField: "county", id: 2, label: "Linn", stateProvince: "OR", ecoregions: "West|East"},
        {regionField: "county", id: 3, label: "Benton", stateProvince: "WA", ecoregions: "East"},
        {regionField: "ecoregion", id: 4, label: "West", stateProvince: "OR", ecoregions: "West"},
        {regionField: "ecoregion", id: 5, label: "East", stateProvince: "OR", ecoregions: "East"},
        {regionField: "ecoregion", id: 6, label: "East", stateProvince: "WA", ecoregions: "East"}
    ];
    const regionEcoregions = hortis.ecoregions.regionEcoregions(indirectionRows);
    const of = filterState => {
        const result = hortis.ecoregions.ofPredicates(hortis.groupedRegionFilter.predicates(indirectionRows, filterState), regionEcoregions, tiling);
        return result && [...result].sort();
    };
    assert.equal(of({}), null, "Nothing selected constrains nothing");
    assert.deepEqual(of({"Oregon:county:Benton": true}), ["West"], "A region constrains the site to the ecoregions it touches");
    assert.deepEqual(of({"Oregon:county:Benton": true, "Washington:county:Benton": true}), ["East", "West"],
        "Regions of several states constrain it to the ecoregions of all of them");
    assert.equal(of({"Oregon": true}), null, "A whole state constrains nothing");
    assert.equal(of({"Oregon:county:Benton": true, "Washington": true}), null, "Nor does a whole state alongside regions of another");
    const polygon = {field: ["decimalLongitude", "decimalLatitude"], op: "inPolygons", value: {type: "FeatureCollection", features: [{
        type: "Feature", geometry: {type: "Polygon", coordinates: [[[-122.5, 44.5], [-121.8, 44.5], [-121.8, 45], [-122.5, 45], [-122.5, 44.5]]]}
    }]}};
    assert.deepEqual([...hortis.ecoregions.ofPredicates([polygon], regionEcoregions, tiling)].sort(), ["East", "West"],
        "A polygon drawn constrains it to the ecoregions it touches");
    assert.deepEqual([...hortis.ecoregions.ofPredicates([...hortis.groupedRegionFilter.predicates(indirectionRows, {"Oregon": true}), polygon],
        regionEcoregions, tiling)].sort(), ["East", "West"], "A polygon drawn within a whole state constrains it to the polygon's ecoregions");

    const preds = hortis.ecoregions.predicates(new Set(["East"]), indirectionRows, ["ecoregion"]);
    assert.deepEqual(preds, [{field: "ecoregion", op: "in", value: [5, 6]}], "The records of an ecoregion are those of its regions in every state");
    assert.deepEqual(hortis.ecoregions.predicates(new Set(["East"]), indirectionRows, ["ecoregion", "county"]), preds,
        "Fields holding no region of the ecoregions are left out");
    assert.deepEqual(hortis.ecoregions.predicates(new Set(["East", "Linn"]), indirectionRows, ["ecoregion", "county"]),
        [{any: [{all: [{field: "ecoregion", op: "in", value: [5, 6]}]}, {all: [{field: "county", op: "in", value: [2]}]}]}],
        "The records of ecoregions held by several fields are those of any of them");
    assert.deepEqual(hortis.ecoregions.predicates(null, indirectionRows, ["ecoregion"]), [], "No ecoregions select every record");
    assert.deepEqual(hortis.ecoregions.predicates(new Set(["Nowhere"]), indirectionRows, ["ecoregion"]),
        [{field: "ecoregion", op: "in", value: []}], "Ecoregions of which no record is held select none");
});
