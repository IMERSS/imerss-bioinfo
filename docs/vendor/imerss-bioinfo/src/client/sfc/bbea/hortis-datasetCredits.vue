<fluid-import src="hortis-datasetCredits-row.vue"></fluid-import>
<script src="../../js/i6/imerss-core.js"></script>
<script src="../../js/i6/tooltip.js"></script>
<script>
"use strict";

// Credits, laid over the corner of the map, for each of the projects whose data sets make up the visualisation which
// has any observation shown under the current filters. Each project is shown by a badge - its logo, as styled by the
// class imerss-dataset-logo-<code>, e.g. imerss-dataset-logo-BCBA, in imerss-bbea-i6.css - whose tooltip offers its data
// citation, copied to the clipboard as the badge is clicked. The observations name their project by the value of the
// field `datasetField` - in a data set combining the atlases of several states, the field "project" - and the projects
// are configured by `datasets`, keyed by that value, e.g.
//     datasets: {
//         BC: {
//             code: "BCBA",
//             name: "Native Bee Society of BC Bee Atlas",
//             citation: "Zand, B., L. Best (2026). Native Bee Society of BC Bee Atlas Collection (...)"
//         }
//     }
// A data set whose observations do not hold the field shows no credits. Where the package holds a table "projects",
// with fields "project", the value of `datasetField` naming the project, "updated", the date of its data, and
// "updatedPrecision", "day", or "month" if only its month is known, each project's tooltip says when its data was last
// updated - see obp-private's R/build-atlas.R.
fluid.def("hortis.datasetCredits", {
    $layers: "hortis.withTooltip",
    datasetField: "project",
    // datasets: Object<String, DatasetRecord>
    pkg: "{vizLoader}.pkg",
    selection: "{vizLoader}.finalFilteredObs",
    updates: "$compute:hortis.datasetCredits.updates({self}.pkg)",
    shown: "$compute:hortis.datasetCredits.shown({self}.pkg, {self}.selection, {self}.datasetField, {self}.datasets, {self}.updates)",
    noneShown: "$compute:hortis.datasetCredits.noneShown({self}.shown)",
    rows: {
        $component: {
            $layers: "hortis.datasetCredits.row",
            $for: {
                source: "{datasetCredits}.shown",
                valueAs: "dataset",
                keyAs: "index"
            }
        }
    },
    renderTooltip: "$method:hortis.datasetCredits.renderTooltip({self}.shown, {0}:key)"
});

/**
 * @typedef {Object} DatasetRecord
 * @property {String} code - The short name of the project, e.g. "OBA", which selects the logo of its badge, and is
 * its badge's text for screen readers
 * @property {String} name - The name of the project
 * @property {String} citation - The citation of its data, copied to the clipboard as its badge is clicked
 * @property {String} [key] - The value of the field by which the observations name the project - supplied by
 * hortis.datasetCredits.shown
 * @property {String|null} [updated] - When its data was last updated, as shown, e.g. "May 10th, 2026" - supplied by
 * hortis.datasetCredits.shown, `null` if this is not known
 */

/**
 * Write a day of the month with its ordinal suffix, e.g. "1st", "22nd" or "13th".
 * @param {Number} day - The day of the month
 * @return {String} The day with its suffix
 */
hortis.datasetCredits.ordinal = function (day) {
    const tens = day % 100, units = day % 10;
    const suffix = tens >= 11 && tens <= 13 ? "th" : units === 1 ? "st" : units === 2 ? "nd" : units === 3 ? "rd" : "th";
    return day + suffix;
};

/**
 * Write a date as shown in a project's tooltip, e.g. "May 10th, 2026", or "November 2025" if only its month is known.
 * @param {String} date - The date, as YYYY-MM-DD
 * @param {String} precision - "day", or "month" if only its month is known
 * @return {String} The date as shown
 */
hortis.datasetCredits.formatDate = function (date, precision) {
    const [year, month, day] = date.split("-").map(Number);
    const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-US", {month: "long", timeZone: "UTC"});
    return precision === "month" ? `${monthName} ${year}` : `${monthName} ${hortis.datasetCredits.ordinal(day)}, ${year}`;
};

/**
 * Read when the data of each project was last updated, from the package's table "projects", if it has one.
 * @param {VizPackage} pkg - The data package
 * @return {Object<String, String>} The date each project's data was last updated, as shown, by the value naming it
 */
hortis.datasetCredits.updates = function (pkg) {
    const table = fluid.unwrapProxy(pkg).tables.projects;
    const rows = table ? hortis.viz.toRows(table) : [];
    return Object.fromEntries(rows.filter(row => row.updated).map(row =>
        [row.project, hortis.datasetCredits.formatDate(row.updated, row.updatedPrecision)]));
};

/**
 * Compute the projects having any observation within a selection, in the order in which they are configured.
 * @param {VizPackage} pkg - The data package
 * @param {Selection} selection - The observations shown
 * @param {String} datasetField - The field of the observations naming their project
 * @param {Object<String, DatasetRecord>} datasets - The projects, keyed by the value of the field naming them
 * @param {Object<String, String>} updates - When each project's data was last updated, by the value naming it
 * @return {DatasetRecord[]} The projects having any observation within the selection, each with its `key` and `updated`
 */
hortis.datasetCredits.shown = function (pkg, selection, datasetField, datasets, updates) {
    let togo = [];
    const obsFields = fluid.unwrapProxy(pkg).tables.obs.fields;
    if (obsFields.includes(datasetField)) {
        const present = new Set(hortis.distinctObs(pkg, selection, datasetField));
        togo = Object.entries(fluid.unwrapProxy(datasets) || {}).filter(([key]) => present.has(key))
            .map(([key, dataset]) => ({...dataset, key, updated: updates[key] || null}));
    }
    return togo;
};

hortis.datasetCredits.noneShown = shown => shown.length === 0;

/**
 * Render the tooltip of a project's badge, offering its data citation, and saying when its data was last updated.
 * @param {DatasetRecord[]} shown - The projects shown
 * @param {String} key - The key of the project whose badge is hovered
 * @return {String|null} The tooltip's markup, or `null` if there is no such project
 */
hortis.datasetCredits.renderTooltip = function (shown, key) {
    const dataset = shown.find(oneDataset => oneDataset.key === key);
    const updated = dataset?.updated ? ` (Last updated ${dataset.updated})` : "";
    return dataset ? `<div class="imerss-dataset-tooltip">Click to copy data citation: ${fluid.encodeHtmlText(dataset.citation)}` +
        `${fluid.encodeHtmlText(updated)}</div>` : null;
};
</script>

<template>
    <div class="imerss-dataset-credits" hidden="@{noneShown}">
        <div class="imerss-dataset-credits-banner">This view shows data from the following projects</div>
        <ul class="imerss-dataset-credits-list" @id="rows"></ul>
    </div>
</template>
