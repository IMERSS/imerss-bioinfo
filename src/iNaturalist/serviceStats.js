/* eslint-env node */

"use strict";

// Renders the statistics page of the taxon service (taxonService.js) as a self-contained HTML page with inline SVG
// charts and no scripts:
//   - the requests made to iNaturalist on each of the last days
//   - histograms of the age of the documents held in the cache, against its expiry
//   - the service's current queue: each open job, the client which submitted it, its progress, and when the queue is
//     expected to drain
// Colours are those of the reference palette of the dataviz guidance: one blue series per chart, so no legend, with
// light and dark variants. Each bar carries its figures as a tooltip, and every figure is also given in a table.

const serviceStats = {};

/**
 * Escape text for inclusion in HTML
 * @param {any} value - The value, converted to a string
 * @return {String} The text with HTML's special characters escaped
 */
serviceStats.escape = function (value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"})[char]);
};

/**
 * Choose a round upper bound and tick interval for an axis
 * @param {Number} max - The largest value to be shown
 * @return {Object} Members `top`, the axis's upper bound, and `step`, the interval between its ticks
 */
serviceStats.niceScale = function (max) {
    const target = Math.max(max, 1) / 4;
    const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
    const step = [1, 2, 5, 10].map(m => m * magnitude).find(candidate => candidate >= target);
    return {top: Math.ceil(Math.max(max, 1) / step) * step, step};
};

/**
 * Render a bar chart as inline SVG
 * @param {Object[]} bars - The bars, each holding `label`, the category shown under it (or "" for none), `value` and
 * `tooltip`
 * @param {Object} options - Holding `title`, the accessible name of the chart, and optionally `marker`, holding `after`,
 * the index of the bar after which a dashed vertical marker is drawn, and `label`, its label, and `showValues`, `true`
 * if each bar's value is written above it
 * @return {String} The SVG markup
 */
serviceStats.barChart = function (bars, options) {
    const width = 720, height = 220;
    const margin = {top: 24, right: 12, bottom: 34, left: 48};
    const plotWidth = width - margin.left - margin.right, plotHeight = height - margin.top - margin.bottom;
    const scale = serviceStats.niceScale(Math.max(0, ...bars.map(bar => bar.value)));
    const slot = plotWidth / Math.max(bars.length, 1);
    // A 2px surface gap between adjacent bars, and bars no wider than 48px
    const barWidth = Math.min(48, Math.max(1, slot - 2));
    const y = value => margin.top + plotHeight - value / scale.top * plotHeight;
    const parts = [];
    for (let tick = 0; tick <= scale.top; tick += scale.step) {
        parts.push(`<line class="grid" x1="${margin.left}" x2="${width - margin.right}" y1="${y(tick)}" y2="${y(tick)}"/>`);
        parts.push(`<text class="tick" x="${margin.left - 6}" y="${y(tick) + 4}" text-anchor="end">${tick.toLocaleString("en")}</text>`);
    }
    bars.forEach(function (bar, i) {
        const x = margin.left + i * slot + (slot - barWidth) / 2;
        // A bar of any value above zero is drawn at least 2px high, so that a small count beside large ones is seen
        const barHeight = bar.value > 0 ? Math.max(2, margin.top + plotHeight - y(bar.value)) : 0;
        const top = margin.top + plotHeight - barHeight;
        // Rounded at the data end only, anchored square to the baseline
        const radius = Math.min(4, barWidth / 2, barHeight);
        const path = barHeight > 0 ? `M${x},${top + barHeight} V${top + radius} Q${x},${top} ${x + radius},${top} ` +
            `H${x + barWidth - radius} Q${x + barWidth},${top} ${x + barWidth},${top + radius} V${top + barHeight} Z` : "";
        parts.push(`<g class="bar"><title>${serviceStats.escape(bar.tooltip)}</title>` +
            // The hit target spans the whole slot and height, larger than the mark
            `<rect class="hit" x="${margin.left + i * slot}" y="${margin.top}" width="${slot}" height="${plotHeight}"/>` +
            (path ? `<path class="mark" d="${path}"/>` : "") + "</g>");
        if (options.showValues) {
            parts.push(`<text class="value" x="${x + barWidth / 2}" y="${top - 5}" text-anchor="middle">${bar.value.toLocaleString("en")}</text>`);
        }
        if (bar.label) {
            parts.push(`<text class="tick" x="${x + barWidth / 2}" y="${height - margin.bottom + 16}" text-anchor="middle">${serviceStats.escape(bar.label)}</text>`);
        }
    });
    parts.push(`<line class="axis" x1="${margin.left}" x2="${width - margin.right}" y1="${margin.top + plotHeight}" y2="${margin.top + plotHeight}"/>`);
    if (options.marker) {
        const x = margin.left + (options.marker.after + 1) * slot;
        parts.push(`<line class="marker" x1="${x}" x2="${x}" y1="${margin.top - 8}" y2="${margin.top + plotHeight}"/>`);
        parts.push(`<text class="marker-label" x="${x + 6}" y="${margin.top - 10}">${serviceStats.escape(options.marker.label)}</text>`);
    }
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${serviceStats.escape(options.title)}">${parts.join("")}</svg>`;
};

/**
 * Render a table
 * @param {String[]} headers - The column headings
 * @param {any[][]} rows - The rows, each an array of cell values
 * @return {String} The table's HTML
 */
serviceStats.table = function (headers, rows) {
    return "<table><thead><tr>" + headers.map(header => `<th>${serviceStats.escape(header)}</th>`).join("") +
        "</tr></thead><tbody>" + rows.map(row => "<tr>" + row.map(cell => `<td>${serviceStats.escape(cell)}</td>`).join("") + "</tr>").join("") +
        "</tbody></table>";
};

/**
 * Group the request counts into one bar per day, with every day of the period present
 * @param {Object[]} counts - Rows of `iNatClient.requestCounts`
 * @param {Number} days - The number of days, ending today
 * @param {Date} now - The current time
 * @return {Object[]} One record for each day, oldest first, holding `day`, `byKind`, `total` and `failed`
 */
serviceStats.requestDays = function (counts, days, now) {
    const togo = [];
    for (let i = days - 1; i >= 0; --i) {
        togo.push({day: new Date(now.getTime() - i * 86400000).toISOString().substring(0, 10), byKind: {}, total: 0, failed: 0});
    }
    const byDay = new Map(togo.map(record => [record.day, record]));
    counts.forEach(function (row) {
        const record = byDay.get(row.day);
        if (record) {
            record.byKind[row.kind] = row.count;
            // Wikipedia requests are reported in the table but not charted, as they are not made to iNaturalist
            if (row.kind !== "wikipedia") {
                record.total += row.count;
                record.failed += row.failed;
            }
        }
    });
    return togo;
};

/**
 * The bands into which documents are counted by age, in days - weekly up to four weeks, then doubling
 * @param {Number} refreshInDays - The cache's expiry
 * @return {Object[]} The bands, each holding `from` and `to` (exclusive, or Infinity), and `label`
 */
serviceStats.ageBands = function (refreshInDays) {
    const edges = [...new Set([0, 7, 14, 21, 28, 56, 112, 365, refreshInDays])].sort((a, b) => a - b);
    return edges.map((from, i) => {
        const to = edges[i + 1] ?? Infinity;
        return {from, to, label: to === Infinity ? `${from}+ d` : `${from}–${to - 1} d`};
    });
};

/**
 * Count documents into age bands
 * @param {Object[]} ages - Rows of `iNatClient.cacheAges` for one table, holding `age` and `count`
 * @param {Object[]} bands - The bands, as made by `serviceStats.ageBands`
 * @return {Number[]} The number of documents in each band
 */
serviceStats.bandCounts = function (ages, bands) {
    return bands.map(band => ages.filter(row => row.age >= band.from && row.age < band.to).reduce((sum, row) => sum + row.count, 0));
};

/**
 * Format a duration in seconds for display
 * @param {Number} seconds - The duration
 * @return {String} The duration, e.g. "3 min 20 s"
 */
serviceStats.duration = function (seconds) {
    const rounded = Math.ceil(seconds);
    const minutes = Math.floor(rounded / 60);
    return minutes > 0 ? `${minutes} min ${rounded % 60} s` : `${rounded} s`;
};

serviceStats.style = `
.taxon-stats { --surface: #ffffff; --plane: #f9f9f9; --ink: #191919; --ink-2: #666666; --grid: #e7e7e7; --axis: #c2c2c2;
  --series: #257de0; --critical: #dc3c3d;
  background: var(--plane); color: var(--ink); font: 15px/1.45 system-ui, sans-serif; padding: 24px; max-width: 800px; margin: 0 auto; }
@media (prefers-color-scheme: dark) {
  .taxon-stats { --surface: #191919; --plane: #0b0b0b; --ink: #efefef; --ink-2: #9c9c9c; --grid: #303030; --axis: #474747;
    --series: #338ced; }
}
.taxon-stats h1 { font-size: 22px; margin: 0 0 4px; }
.taxon-stats h2 { font-size: 17px; margin: 0 0 2px; }
.taxon-stats .subtitle, .taxon-stats .note { color: var(--ink-2); margin: 0 0 12px; }
.taxon-stats section { background: var(--surface); border-radius: 8px; padding: 16px 16px 8px; margin: 0 0 16px; }
.taxon-stats svg { width: 100%; height: auto; display: block; }
.taxon-stats svg .grid { stroke: var(--grid); stroke-width: 1; }
.taxon-stats svg .axis { stroke: var(--axis); stroke-width: 1; }
.taxon-stats svg .tick { fill: var(--ink-2); font-size: 11px; }
.taxon-stats svg .value { fill: var(--ink); font-size: 11px; }
.taxon-stats svg .mark { fill: var(--series); }
.taxon-stats svg .hit { fill: transparent; }
.taxon-stats svg .bar:hover .mark { opacity: 0.8; }
.taxon-stats svg .marker { stroke: var(--ink-2); stroke-width: 1.5; stroke-dasharray: 4 3; }
.taxon-stats svg .marker-label { fill: var(--ink-2); font-size: 11px; }
.taxon-stats .figures { display: flex; gap: 24px; flex-wrap: wrap; margin: 4px 0 12px; }
.taxon-stats .figure .value { font-size: 26px; font-weight: 600; }
.taxon-stats .figure .label { color: var(--ink-2); font-size: 13px; }
.taxon-stats table { border-collapse: collapse; width: 100%; font-size: 13px; margin: 8px 0; }
.taxon-stats th, .taxon-stats td { text-align: left; padding: 4px 8px 4px 0; border-bottom: 1px solid var(--grid); vertical-align: top; }
.taxon-stats th { color: var(--ink-2); font-weight: 500; }
.taxon-stats details { margin: 4px 0 8px; }
.taxon-stats summary { color: var(--ink-2); cursor: pointer; font-size: 13px; }
.taxon-stats .failed { color: var(--critical); }
.taxon-stats a { color: var(--series); }
`;

/**
 * Render the statistics page
 * @param {Object} data - The statistics, as gathered by taxonService.js's `stats`, holding `generatedAt`,
 * `refreshInDays`, `days`, `requestCounts`, `cacheAges`, `queue` and `dumps`
 * @return {String} The page's HTML
 */
serviceStats.render = function (data) {
    const e = serviceStats.escape;
    const now = new Date(data.generatedAt);
    const days = serviceStats.requestDays(data.requestCounts, data.days, now);
    const totalRequests = days.reduce((sum, day) => sum + day.total, 0);
    const totalFailed = days.reduce((sum, day) => sum + day.failed, 0);
    const requestChart = serviceStats.barChart(days.map((day, i) => ({
        // Label every seventh day, counting back from today, so that today is labelled
        label: (days.length - 1 - i) % 7 === 0 ? day.day.substring(5) : "",
        value: day.total,
        tooltip: `${day.day}: ${day.total} requests to iNaturalist` +
            (Object.keys(day.byKind).length > 0 ? " (" + Object.entries(day.byKind).map(([kind, count]) => `${kind} ${count}`).join(", ") + ")" : "") +
            (day.failed > 0 ? `, ${day.failed} failed` : "")
    })), {title: `Requests to iNaturalist on each of the last ${data.days} days`});

    const bands = serviceStats.ageBands(data.refreshInDays);
    const expiryIndex = bands.findIndex(band => band.to === data.refreshInDays);
    const cacheSections = Object.entries({taxa: "Taxon documents", names: "Name queries"}).map(function ([key, title]) {
        const counts = serviceStats.bandCounts(data.cacheAges[key] ?? [], bands);
        const total = counts.reduce((sum, count) => sum + count, 0);
        const stale = counts.filter((count, i) => bands[i].from >= data.refreshInDays).reduce((sum, count) => sum + count, 0);
        const chart = serviceStats.barChart(bands.map((band, i) => ({
            label: band.label,
            value: counts[i],
            tooltip: `${title}, fetched ${band.label} ago: ${counts[i].toLocaleString("en")}` +
                (band.from >= data.refreshInDays ? " - expired, fetched again when next used" : "")
        })), {
            title: `${title} in the cache by age`,
            showValues: true,
            marker: expiryIndex === -1 ? undefined : {after: expiryIndex, label: `expiry ${data.refreshInDays} d`}
        });
        return `<section><h2>${e(title)} by age</h2>
<p class="subtitle">${total.toLocaleString("en")} held, ${stale.toLocaleString("en")} (${total > 0 ? Math.round(stale / total * 100) : 0}%) older than the
${e(data.refreshInDays)}-day expiry</p>
${chart}
<details><summary>Table</summary>${serviceStats.table(["Age", "Documents"], bands.map((band, i) => [band.label, counts[i].toLocaleString("en")]))}</details>
</section>`;
    });

    const queue = data.queue;
    const queueSummary = queue.jobs.length === 0 && queue.limiter.iNaturalist === 0 ? "<p class=\"subtitle\">The queue is empty.</p>" :
        `<div class="figures">
<div class="figure"><div class="value">${queue.jobs.length}</div><div class="label">open jobs</div></div>
<div class="figure"><div class="value">${queue.apiRemaining.toLocaleString("en")}</div><div class="label">distinct names awaiting the API, at most</div></div>
<div class="figure"><div class="value">${e(serviceStats.duration(queue.drainSeconds))}</div><div class="label">to drain, at most - by ${e(new Date(now.getTime() + queue.drainSeconds * 1000).toISOString().substring(11, 19))} UTC</div></div>
</div>`;
    const queueTable = queue.jobs.length === 0 ? "" : serviceStats.table(
        ["Job", "Client", "Submitted (UTC)", "Status", "Names done", "Awaiting API (this job)", "First names"],
        queue.jobs.map(job => [job.id, job.client, job.submittedAt.substring(11, 19), job.status, `${job.done} / ${job.total}`,
            job.apiRemaining, job.sample.join("; ") + (job.total > job.sample.length ? " …" : "")]));

    const dumps = data.dumps ? `iNaturalist taxa: ${data.dumps.inatTaxa}; COL: ${data.dumps.col}; loaded ${data.dumps.loadedAt}` : "dump files read directly";

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="30">
<title>Taxon service statistics</title><style>${serviceStats.style}</style></head>
<body><div class="taxon-stats">
<h1>Taxon service statistics</h1>
<p class="subtitle">As of ${e(data.generatedAt.substring(0, 19).replace("T", " "))} UTC - refreshed every 30 s. Also as <a href="stats.json">JSON</a>.</p>

<section><h2>Current workload</h2>
<p class="note">Requests to iNaturalist are made no more than once each ${e(queue.limiter.rateLimit / 1000)} s, shared by all
clients. The drain time assumes every name awaiting the API needs a request; names answered from the cache take none.</p>
${queueSummary}${queueTable}
</section>

<section><h2>Requests to iNaturalist</h2>
<p class="subtitle">${totalRequests.toLocaleString("en")} in the last ${e(data.days)} days${totalFailed > 0 ? `, <span class="failed">${totalFailed} failed</span>` : ""} - per UTC day</p>
${requestChart}
<details><summary>Table</summary>${serviceStats.table(["Day", "autocomplete", "taxa", "wikipedia", "Failed"],
        days.slice().reverse().map(day => [day.day, day.byKind.autocomplete ?? 0, day.byKind.taxa ?? 0, day.byKind.wikipedia ?? 0, day.failed]))}</details>
</section>

${cacheSections.join("\n")}

${data.dumps ? `<p class="note">Dumps: ${e(dumps)}</p>` : ""}
</div></body></html>
`;
};

module.exports = serviceStats;
