/*
Copyright 2026 Antranig Basman
Licensed under the Educational Community License (ECL), Version 2.0 or the New
BSD license. You may not use this file except in compliance with one these
Licenses.
You may obtain a copy of the ECL 2.0 License and BSD License at
https://github.com/fluid-project/infusion/raw/master/Infusion-LICENSE.txt
*/

"use strict";

// The ecoregions of the site chosen by the filters which select a place, by which the seed mix evaluator constrains
// the plants and bees it draws on - see hortis.seedMix. A data package supporting this holds, as written by
// obp-private's R/assign-region-ecoregions.R:
//   - in its region indirection table, a column `ecoregions`, the labels of the ecoregions each region touches,
//     separated by "|" - empty for the states themselves
//   - a table `ecoregionTiling`, with columns `label` and `wkt`, a much simplified tiling of the data's extent by its
//     ecoregions, as WKT POLYGONs or MULTIPOLYGONs of longitude and latitude
// Its ecoregions are labelled as the region indirection table labels the regions of the fields holding each record's
// ecoregion, e.g. "US Ecoregions Level III" and "BC Ecoprovinces", so that the records of an ecoregion are found by
// those fields.

// noinspection ES6ConvertVarToLetConst // otherwise this is a duplicate on minifying
var hortis = fluid.registerNamespace("hortis");

fluid.registerNamespace("hortis.ecoregions");

/**
 * Compute the bounding box of some rings.
 * @param {Number[][][]} rings - The rings, each an array of [longitude, latitude] points
 * @return {Number[]} The box, as [minLong, minLat, maxLong, maxLat]
 */
hortis.ecoregions.bbox = function (rings) {
    const togo = [Infinity, Infinity, -Infinity, -Infinity];
    rings.forEach(ring => ring.forEach(([x, y]) => {
        togo[0] = Math.min(togo[0], x);
        togo[1] = Math.min(togo[1], y);
        togo[2] = Math.max(togo[2], x);
        togo[3] = Math.max(togo[3], y);
    }));
    return togo;
};

/**
 * Parse the WKT of a POLYGON or MULTIPOLYGON into its polygons.
 * @param {String} wkt - The WKT
 * @return {Number[][][][]} The polygons, each an array of rings, each an array of [longitude, latitude] points
 */
hortis.ecoregions.parseWKT = function (wkt) {
    // Each polygon is enclosed in "((" and "))", and each of its rings in "(" and ")"
    const body = wkt.substring(wkt.indexOf("("));
    const polygonTexts = body.split(/\)\s*\)\s*,\s*\(\s*\(/);
    return polygonTexts.map(polygonText => polygonText.split(/\)\s*,\s*\(/).map(ringText =>
        ringText.replace(/[()]/g, "").split(",").map(point => point.trim().split(/\s+/).map(Number))));
};

/**
 * Parse an ecoregion tiling from the rows of its table.
 * @param {Object[]} rows - The rows of the table `ecoregionTiling`, each with members `label` and `wkt`
 * @return {Object[]} The tiles, each with members `label` and `polygons`, each of those with members `rings`, as
 * parsed by hortis.ecoregions.parseWKT, and `bbox`
 */
hortis.ecoregions.parseTiling = function (rows) {
    return rows.map(row => ({
        label: row.label,
        polygons: hortis.ecoregions.parseWKT(row.wkt).map(rings => ({rings, bbox: hortis.ecoregions.bbox(rings)}))
    }));
};

/**
 * Determine whether two bounding boxes overlap.
 * @param {Number[]} a - One box, as [minLong, minLat, maxLong, maxLat]
 * @param {Number[]} b - The other box
 * @return {Boolean} `true` if they overlap
 */
hortis.ecoregions.boxesOverlap = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/**
 * Determine whether a point lies within a polygon, by the even-odd rule over all its rings, so that a hole is outside.
 * @param {Number[]} point - The point, as [longitude, latitude]
 * @param {Number[][][]} rings - The polygon's rings
 * @return {Boolean} `true` if the point lies within it
 */
hortis.ecoregions.pointInRings = function (point, rings) {
    const [x, y] = point;
    let inside = false;
    rings.forEach(ring => {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const [xi, yi] = ring[i], [xj, yj] = ring[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) {
                inside = !inside;
            }
        }
    });
    return inside;
};

/**
 * Determine whether two segments cross or touch.
 * @param {Number[]} p1 - One end of the first segment
 * @param {Number[]} p2 - The other end of the first segment
 * @param {Number[]} q1 - One end of the second segment
 * @param {Number[]} q2 - The other end of the second segment
 * @return {Boolean} `true` if they cross or touch
 */
hortis.ecoregions.segmentsCross = function (p1, p2, q1, q2) {
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    return cross(p1, p2, q1) * cross(p1, p2, q2) <= 0 && cross(q1, q2, p1) * cross(q1, q2, p2) <= 0;
};

/**
 * Determine whether a polygon of a tile and a ring drawn overlap - if either holds a point of the other, or their
 * edges cross. Only the edges of the tile within the drawn ring's bounding box are tested against its edges.
 * @param {Object} polygon - The tile's polygon, with members `rings` and `bbox`
 * @param {Number[][]} ring - The ring drawn, closed, as an array of [longitude, latitude] points
 * @param {Number[]} ringBox - The bounding box of the ring drawn
 * @return {Boolean} `true` if they overlap
 */
hortis.ecoregions.polygonTouchesRing = function (polygon, ring, ringBox) {
    let togo = hortis.ecoregions.pointInRings(ring[0], polygon.rings) ||
        polygon.rings.some(tileRing => hortis.ecoregions.pointInRings(tileRing[0], [ring]));
    polygon.rings.forEach(tileRing => {
        for (let i = 0; !togo && i < tileRing.length - 1; ++i) {
            const a = tileRing[i], b = tileRing[i + 1];
            if (Math.max(a[0], b[0]) >= ringBox[0] && Math.min(a[0], b[0]) <= ringBox[2] &&
                Math.max(a[1], b[1]) >= ringBox[1] && Math.min(a[1], b[1]) <= ringBox[3]) {
                for (let j = 0; !togo && j < ring.length - 1; ++j) {
                    togo = hortis.ecoregions.segmentsCross(a, b, ring[j], ring[j + 1]);
                }
            }
        }
    });
    return togo;
};

/**
 * Find the ecoregions of a tiling touched by a ring.
 * @param {Object[]} tiling - The tiles, as parsed by hortis.ecoregions.parseTiling
 * @param {Number[][]} ring - The ring, as an array of [longitude, latitude] points - closed or not
 * @return {String[]} The labels of the ecoregions touched
 */
hortis.ecoregions.touchedBy = function (tiling, ring) {
    const first = ring[0], last = ring[ring.length - 1];
    const closed = first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first];
    const ringBox = hortis.ecoregions.bbox([closed]);
    return tiling.filter(tile => tile.polygons.some(polygon => hortis.ecoregions.boxesOverlap(polygon.bbox, ringBox) &&
        hortis.ecoregions.polygonTouchesRing(polygon, closed, ringBox))).map(tile => tile.label);
};

/**
 * Find the outer rings of the polygons of some GeoJSON features.
 * @param {Object[]} features - The features, whose geometries are Polygons or MultiPolygons
 * @return {Number[][][]} The outer ring of each polygon
 */
hortis.ecoregions.featureRings = function (features) {
    return features.flatMap(feature => {
        const geometry = feature.geometry || {};
        return geometry.type === "Polygon" ? [geometry.coordinates[0]] :
            geometry.type === "MultiPolygon" ? geometry.coordinates.map(polygon => polygon[0]) : [];
    });
};

/**
 * Find the ring bounding a cell of the map's grid.
 * @param {Object} cellExpr - The grid's `snapToGrid` expression, with members `metres` and `baseLatitude`
 * @param {Number} cell - The cell's number - see hortis.qdl.cellNumber
 * @return {Number[][]} The cell's ring, closed
 */
hortis.ecoregions.cellRing = function (cellExpr, cell) {
    const {latRes, longRes} = hortis.qdl.gridResolution(cellExpr);
    const [latIndex, longIndex] = hortis.qdl.cellIndices(cell);
    const x0 = longIndex * longRes, y0 = latIndex * latRes, x1 = x0 + longRes, y1 = y0 + latRes;
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
};

/**
 * Compute the ecoregions of the site selected by some predicates - those of the filters which select a place, all of
 * which must hold. Each predicate selecting a place contributes the ecoregions it touches:
 *   - one selecting regions by their ids in a field of the region indirection table, those of the regions' rows
 *   - one selecting the points within polygons, those the polygons touch in the tiling
 *   - one selecting a cell of the map's grid, those the cell touches in the tiling
 * A choice between alternative terms, e.g. regions of several states, contributes the union of those of its terms,
 * unless any of them selects a whole state - one selecting the records of a state alone - or nothing, whereupon it
 * contributes nothing, so that the site is not constrained to any ecoregion by it. The site's ecoregions are those
 * contributed by all the predicates together.
 * @param {Object[]} predicates - The predicates, bare
 * @param {Map<String, Map<String, String[]>>} regionEcoregions - Map of each region field to a map of the id of each of
 * its regions to the labels of the ecoregions it touches - see hortis.ecoregions.regionEcoregions
 * @param {Object[]|null} tiling - The tiling, as parsed by hortis.ecoregions.parseTiling, or null if there is none
 * @return {Set<String>|null} The labels of the site's ecoregions, or null if nothing constrains it to any
 */
hortis.ecoregions.ofPredicates = function (predicates, regionEcoregions, tiling) {
    let togo = null;
    const add = labels => {
        togo = togo || new Set();
        labels.forEach(label => togo.add(label));
    };
    predicates.forEach(pred => {
        if (pred.any) {
            const alternatives = pred.any.map(term => hortis.ecoregions.ofPredicates(term.all || [term], regionEcoregions, tiling));
            if (alternatives.every(alternative => alternative !== null)) {
                alternatives.forEach(alternative => add(alternative));
            }
        } else if (pred.all) {
            const inner = hortis.ecoregions.ofPredicates(pred.all, regionEcoregions, tiling);
            if (inner !== null) {
                add(inner);
            }
        } else if (typeof(pred.field) === "string" && pred.op === "in" && regionEcoregions.has(pred.field)) {
            const byId = regionEcoregions.get(pred.field);
            add(pred.value.flatMap(id => byId.get(String(id)) || []));
        } else if (tiling && pred.op === "inPolygons") {
            add(hortis.ecoregions.featureRings(pred.value.features || []).flatMap(ring => hortis.ecoregions.touchedBy(tiling, ring)));
        } else if (tiling && pred.op === "=" && pred.field && pred.field.snapToGrid) {
            add(hortis.ecoregions.touchedBy(tiling, hortis.ecoregions.cellRing(pred.field, pred.value)));
        }
    });
    return togo;
};

/**
 * Index the ecoregions touched by each region of the region indirection table - none, if it has no column
 * `ecoregions`. The states, whose rows name none, are left out, so that selecting a state constrains nothing.
 * @param {Object[]} indirectionRows - The rows of the region indirection table
 * @return {Map<String, Map<String, String[]>>} Map of each region field to a map of the id of each of its regions to
 * the labels of the ecoregions it touches
 */
hortis.ecoregions.regionEcoregions = function (indirectionRows) {
    const togo = new Map();
    indirectionRows.forEach(row => {
        if (row.ecoregions) {
            if (!togo.has(row.regionField)) {
                togo.set(row.regionField, new Map());
            }
            togo.get(row.regionField).set(String(row.id), row.ecoregions.split("|"));
        }
    });
    return togo;
};

/**
 * Compute the predicates selecting the records of some ecoregions - those whose region in any of the fields holding
 * records' ecoregions is labelled as one of them.
 * @param {Set<String>|null} ecoregions - The labels of the ecoregions, or null if none constrain the records
 * @param {Object[]} indirectionRows - The rows of the region indirection table
 * @param {String[]} ecoregionFields - The region fields holding records' ecoregions, e.g. "US Ecoregions Level III"
 * @return {Object[]} The predicates - none if `ecoregions` is null
 */
hortis.ecoregions.predicates = function (ecoregions, indirectionRows, ecoregionFields) {
    let togo = [];
    if (ecoregions) {
        const terms = ecoregionFields.map(field => ({
            field, op: "in",
            value: indirectionRows.filter(row => row.regionField === field && ecoregions.has(row.label)).map(row => row.id)
        })).filter(term => term.value.length > 0);
        // An ecoregion of which no record is held selects nothing - as does a set of none
        const selecting = terms.length > 0 ? terms : [{field: ecoregionFields[0], op: "in", value: []}];
        togo = selecting.length === 1 ? selecting : [{any: selecting.map(term => ({all: [term]}))}];
    }
    return togo;
};
