<script src="../../js/i6/imerss-core.js"></script>
<script>
"use strict";

// One project credited by hortis.datasetCredits - its badge, which copies its data citation to the clipboard as it is
// clicked, and its name
fluid.def("hortis.datasetCredits.row", {
    $layers: "fluid.component",
    // dataset: DatasetRecord
    credits: "{datasetCredits}",
    // true for a moment after the citation has been copied, which shows that it has
    copied: false,
    notCopied: "$compute:hortis.negate({self}.copied)",
    copy: "$method:hortis.datasetCredits.copy({self}, {self}.dataset.citation, {global})"
});

// The time in milliseconds for which the acknowledgement of a copied citation is shown
hortis.datasetCredits.copiedDuration = 2000;

/**
 * Copy a project's data citation to the clipboard, acknowledging it for a moment once it is copied.
 * @param {hortis.datasetCredits.row} that - The row of the project
 * @param {String} citation - Its data citation
 * @param {Window} global - The window
 * @return {Promise} A promise which resolves once the citation is copied
 */
hortis.datasetCredits.copy = function (that, citation, global) {
    return global.navigator.clipboard.writeText(citation).then(() => {
        that.copied = true;
        global.setTimeout(() => {
            that.copied = false;
        }, hortis.datasetCredits.copiedDuration);
    }, error => fluid.log("Could not copy citation: ", error));
};

/**
 * Show the tooltip of a project's badge as the pointer moves over it
 * @param {hortis.datasetCredits.row} that - The row of the project
 * @param {PointerEvent} event - The pointer event
 */
hortis.datasetCredits.hover = function (that, event) {
    that.credits.hoverAt(that.dataset.key, event);
};

/**
 * Hide the tooltip of a project's badge as the pointer leaves it
 * @param {hortis.datasetCredits.row} that - The row of the project
 */
hortis.datasetCredits.unhover = function (that) {
    that.credits.hoverAt(null);
};
</script>

<template>
    <li class="imerss-dataset">
        <button class="imerss-dataset-badge imerss-dataset-logo-@{dataset.code}" type="button"
            aria-label="Copy the data citation of @{dataset.name}" @onclick="{self}.copy()"
            @onpointerenter="hortis.datasetCredits.hover({self}, {0})" @onpointermove="hortis.datasetCredits.hover({self}, {0})"
            @onpointerleave="hortis.datasetCredits.unhover({self})"><span class="imerss-dataset-code">@{dataset.code}</span></button>
        <span class="imerss-dataset-name">@{dataset.name}</span>
        <span class="imerss-dataset-copied" role="status" hidden="@{notCopied}">Citation copied</span>
    </li>
</template>
