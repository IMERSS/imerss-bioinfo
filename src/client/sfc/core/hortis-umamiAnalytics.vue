<script src="../../js/i6/filters.js"></script>
<script>
"use strict";

// Reports to Umami (https://umami.is) each change of a filter whose state is held in the URL, as a custom event
// "filter" with properties `filter`, the filter's key in the URL, e.g. "region", and `value`, its state as the URL
// holds it, e.g. "Oregon:USA Counties:Benton County". The visualisation knows nothing of it: a page lays this layer
// over its visualisation, e.g.
//     $layers: ["hortis.beaVizLoader", "hortis.umamiAnalytics"]
// and loads Umami's tracker itself, by the script tag copied from the Umami dashboard - without data-exclude-hash, so
// that each view records the filter state held in the URL's hash. Its linkage
// lays hortis.umamiAnalytics.filter over every hortis.urlMappedFilter beneath the visualisation.
//
// A change is reported only once a filter's state has been stable for `umamiDelay` milliseconds, so that a run of
// quick changes, e.g. ticking several regions, is reported once, with the state it ends in. A state is not reported
// again until it changes, nor is a filter's empty state. The values of the filters named in `umamiValuelessFilters` are
// not reported, only that they were used - those of the map, whose values are coordinates or record ids, too long
// and specific to be useful in reports. The hash of the URL, holding every filter's value, is recorded with each view
// too, since the page does not exclude it. Nothing is reported where there is no window, e.g. when a page is
// rendered statically, nor until Umami's tracker has loaded.
fluid.def("hortis.umamiAnalytics", {
    umamiEventName: "filter",
    umamiDelay: 2000,
    umamiValuelessFilters: ["polygon", "cell", "record"],
    umamiLinkage: {
        $linkage: {
            scope: "{self}",
            inputLayers: "hortis.urlMappedFilter",
            outputLayers: "hortis.umamiAnalytics.filter"
        }
    }
});

// Laid over each filter whose state is held in the URL
fluid.def("hortis.umamiAnalytics.filter", {
    umamiReport: `$effect:hortis.umamiAnalytics.schedule({self}.urlKey, {self}.filterState, {self}.urlCodec,
        {umamiAnalytics}.umamiEventName, {umamiAnalytics}.umamiValuelessFilters, {umamiAnalytics}.umamiDelay)`
});

// For each filter's key, the timer of its pending report and the value last reported
hortis.umamiAnalytics.pending = new Map();
hortis.umamiAnalytics.reported = new Map();

/**
 * Schedule the report of a filter's state, replacing any report of it still pending.
 * @param {String} urlKey - The filter's key in the URL, e.g. "region"
 * @param {any} filterState - The filter's state
 * @param {String} urlCodec - The global name of the codec translating the state to its text in the URL
 * @param {String} eventName - The name of Umami's custom event
 * @param {String[]} valueless - The keys of the filters whose values are not reported
 * @param {Number} delay - The time in milliseconds for which the state must be stable before it is reported
 */
hortis.umamiAnalytics.schedule = function (urlKey, filterState, urlCodec, eventName, valueless, delay) {
    if (typeof(window) !== "undefined") {
        const encoded = fluid.getGlobalValue(urlCodec).encode(fluid.unwrapProxy(filterState));
        clearTimeout(hortis.umamiAnalytics.pending.get(urlKey));
        hortis.umamiAnalytics.pending.set(urlKey, setTimeout(() => {
            hortis.umamiAnalytics.pending.delete(urlKey);
            hortis.umamiAnalytics.report(urlKey, encoded, eventName, valueless);
        }, delay));
    }
};

/**
 * Report a filter's state to Umami, if it is not empty, differs from the state last reported, and Umami's tracker has
 * loaded.
 * @param {String} urlKey - The filter's key in the URL
 * @param {String|undefined} encoded - The filter's state as the URL holds it, or `undefined` if it is empty
 * @param {String} eventName - The name of Umami's custom event
 * @param {String[]} valueless - The keys of the filters whose values are not reported
 */
hortis.umamiAnalytics.report = function (urlKey, encoded, eventName, valueless) {
    const previous = hortis.umamiAnalytics.reported.get(urlKey);
    hortis.umamiAnalytics.reported.set(urlKey, encoded);
    if (encoded !== undefined && encoded !== previous && window.umami && typeof(window.umami.track) === "function") {
        // Umami holds strings of at most 500 characters
        const value = valueless.includes(urlKey) ? "(used)" : String(encoded).substring(0, 500);
        window.umami.track(eventName, {filter: urlKey, value});
    }
};
</script>
