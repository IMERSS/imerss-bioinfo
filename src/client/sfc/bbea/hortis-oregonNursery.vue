<script src="../../js/i6/imerss-core.js"></script>
<style src="../../css/hortis-oregonNursery.css"></style>
<script>
"use strict";

// Marks the plants of the seed mix evaluator which are available from the nurseries of Oregon Nursery Native Plants,
// whilst the Region filter selects Oregon, or any region of Oregon. A page of an atlas whose taxa bear the column
// oregonNurseries - see obp-private's R/merge-nursery.R - lays this layer over its visualisation, e.g.
//     $layers: ["hortis.beaVizLoader", "hortis.oregonNursery"]
// It is held apart from the visualisation, which knows nothing of it: whilst Oregon is selected, its linkage lays
// hortis.oregonNursery.seedMix over the evaluator, supplying the evaluator's plantAnnotations
fluid.def("hortis.oregonNursery", {
    // The label of the state whose selection shows the nurseries, as it names the state's regions in the Region filter -
    // see hortis.groupedRegionFilter.regionKeys
    nurseryState: "Oregon",
    nurseryStateSelected: "$compute:hortis.oregonNursery.stateSelected({self}.regionFacet.body.regionFilter.filterState, {self}.nurseryState)",
    nurseryLinkage: {
        $linkage: {
            $if: "{self}.nurseryStateSelected",
            scope: "{self}",
            inputLayers: "hortis.seedMix",
            outputLayers: "hortis.oregonNursery.seedMix"
        }
    }
});

/**
 * Determine whether the Region filter selects a state, or any of its regions.
 * @param {Object<String, Boolean>} filterState - The Region filter's state, a hash of the names of selected regions
 * @param {String} state - The label of the state
 * @return {Boolean} `true` if the state, or any region of it, is selected
 */
hortis.oregonNursery.stateSelected = function (filterState, state) {
    return Object.keys(filterState || {}).some(key => filterState[key] && (key === state || key.startsWith(state + ":")));
};

// Laid over the seed mix evaluator whilst the state is selected
fluid.def("hortis.oregonNursery.seedMix", {
    // The field of the taxa naming the nurseries from which each is available
    nurseryField: "oregonNurseries",
    // The pages of OregonFlora to which a plant's mark links - its garden page if it is of the Grow Natives
    // collection, else its taxon page if OregonFlora's id of it is known, else a search for it by its name - and the
    // fields of the taxa holding these - see src/oregonFloraLookup.js
    nurseryLinks: {
        garden: "https://oregonflora.org/taxa/garden.php?taxon=",
        taxon: "https://oregonflora.org/taxa/index.php?taxon=",
        search: "https://oregonflora.org/taxa/search.php?search=",
        idField: "oregonFloraTaxonId",
        growNativeField: "oregonGrowNative"
    },
    nurseryTitle: "Commercially available from Oregon native plant vendors",
    plantAnnotations: "$compute:hortis.oregonNursery.annotations({self}.network, {self}.nurseryField, {self}.nurseryLinks, {self}.nurseryTitle)"
});

/**
 * Compute the URL of the page of OregonFlora to which a plant's mark links.
 * @param {Object} row - The plant's row of the taxa
 * @param {Object} links - The pages of OregonFlora and the fields of the taxa holding their ids - see nurseryLinks
 * @return {String} The URL
 */
hortis.oregonNursery.link = function (row, links) {
    const id = row[links.idField];
    let togo;
    if (id) {
        togo = (String(row[links.growNativeField]) === "1" ? links.garden : links.taxon) + encodeURIComponent(id);
    } else {
        togo = links.search + encodeURIComponent(row.iNaturalistTaxonName);
    }
    return togo;
};

/**
 * Compute the mark of each plant of the evaluator's network which is available from a nursery - OregonFlora's icon,
 * linking to OregonFlora's page for the plant - see hortis.oregonNursery.link.
 * @param {Object} network - The plant-pollinator network, as computed by `hortis.seedMix.computeNetwork`
 * @param {String} nurseryField - The field of the taxa naming the nurseries from which each is available
 * @param {Object} nurseryLinks - The pages of OregonFlora and the fields of the taxa holding their ids
 * @param {String} nurseryTitle - The tooltip of the mark
 * @return {Object<String, String>} The markup of the mark of each plant available, by plant species id
 */
hortis.oregonNursery.annotations = function (network, nurseryField, nurseryLinks, nurseryTitle) {
    const togo = {};
    const title = hortis.encodeHTML(nurseryTitle);
    network.plants.forEach(plant => {
        if (plant.row[nurseryField]) {
            const link = hortis.encodeHTML(hortis.oregonNursery.link(plant.row, nurseryLinks));
            togo[plant.id] = `<a class="mf-oregon-nursery" href="${link}" target="_blank" rel="noopener" title="${title}" ` +
                `aria-label="${title}"></a>`;
        }
    });
    return togo;
};
</script>
