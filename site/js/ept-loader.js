/**
 * EPT (Entwine Point Tiles) Loader using loaders.gl for LAZ decoding
 */
var EPTLoader = (function () {
    'use strict';

    var metaCache = {};
    var hierarchyCache = {};

    function fetchJSON(url) {
        return fetch(url).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
            return r.json();
        });
    }

    function loadMetadata(eptUrl) {
        if (metaCache[eptUrl]) return Promise.resolve(metaCache[eptUrl]);
        return fetchJSON(eptUrl).then(function (meta) {
            metaCache[eptUrl] = meta;
            return meta;
        });
    }

    function loadHierarchy(baseUrl) {
        if (hierarchyCache[baseUrl]) return Promise.resolve(hierarchyCache[baseUrl]);
        var url = baseUrl + '/ept-hierarchy/0-0-0-0.json';
        return fetchJSON(url).then(function (hier) {
            hierarchyCache[baseUrl] = hier;
            return hier;
        });
    }

    function getBaseUrl(eptJsonUrl) {
        return eptJsonUrl.replace(/\/ept\.json$/, '');
    }

    /**
     * Select octree nodes that intersect the viewport
     */
    function selectNodes(meta, hierarchy, viewBounds, maxDepth, maxPoints) {
        var bounds = meta.bounds;
        var nodes = [];
        var totalPoints = 0;

        function traverse(depth, x, y, z) {
            if (totalPoints >= maxPoints || depth > maxDepth) return;

            var key = depth + '-' + x + '-' + y + '-' + z;
            var count = hierarchy[key];
            if (!count || count <= 0) return;

            // Check if node intersects view
            var scale = Math.pow(2, depth);
            var dx = (bounds[3] - bounds[0]) / scale;
            var dy = (bounds[4] - bounds[1]) / scale;
            var nx0 = bounds[0] + x * dx;
            var ny0 = bounds[1] + y * dy;

            if (nx0 + dx < viewBounds[0] || nx0 > viewBounds[2] ||
                ny0 + dy < viewBounds[1] || ny0 > viewBounds[3]) return;

            nodes.push({ key: key, count: count, depth: depth });
            totalPoints += count;

            // Recurse into children
            for (var cz = 0; cz < 2; cz++)
                for (var cy = 0; cy < 2; cy++)
                    for (var cx = 0; cx < 2; cx++)
                        traverse(depth + 1, x * 2 + cx, y * 2 + cy, z * 2 + cz);
        }

        traverse(0, 0, 0, 0);
        return nodes;
    }

    /**
     * Load and decode a LAZ node using loaders.gl
     */
    function loadAndDecodeLAZ(url, meta) {
        return loaders.load(url, loaders.LASLoader, {
            las: { fp64: false, skip: 1 }
        }).then(function (data) {
            // loaders.gl returns mesh with attributes
            var positions = data.attributes.POSITION ? data.attributes.POSITION.value : null;
            var colors = data.attributes.COLOR_0 ? data.attributes.COLOR_0.value : null;

            if (!positions) return null;

            var count = positions.length / 3;
            var zValues = new Float32Array(count);

            // Extract Z values and apply EPT offsets/scales
            var schema = meta.schema;
            var xOffset = 0, yOffset = 0, zOffset = 0;
            schema.forEach(function (s) {
                if (s.name === 'X') xOffset = s.offset || 0;
                if (s.name === 'Y') yOffset = s.offset || 0;
                if (s.name === 'Z') zOffset = s.offset || 0;
            });

            // loaders.gl already applies transforms, but positions may be relative
            // The header contains offset info
            var header = data.loaderData ? data.loaderData.header : null;
            var ox = header ? header.offset[0] : 0;
            var oy = header ? header.offset[1] : 0;
            var oz = header ? header.offset[2] : 0;

            for (var i = 0; i < count; i++) {
                zValues[i] = positions[i * 3 + 2]; // Z is already in the positions
            }

            return {
                positions: positions,
                zValues: zValues,
                count: count,
                header: header
            };
        });
    }

    /**
     * Load points for a project within a viewport
     */
    function loadPoints(eptJsonUrl, viewBounds3857, maxDepth, maxPoints) {
        var baseUrl = getBaseUrl(eptJsonUrl);

        return loadMetadata(eptJsonUrl).then(function (meta) {
            return loadHierarchy(baseUrl).then(function (hierarchy) {
                var nodes = selectNodes(meta, hierarchy, viewBounds3857, maxDepth, maxPoints);
                if (nodes.length === 0) {
                    return { positions: new Float32Array(0), zValues: new Float32Array(0), count: 0, meta: meta };
                }

                // Sort by depth (load coarsest first) and limit
                nodes.sort(function (a, b) { return a.depth - b.depth; });

                var promises = nodes.map(function (node) {
                    var url = baseUrl + '/ept-data/' + node.key + '.laz';
                    return loadAndDecodeLAZ(url, meta).catch(function () { return null; });
                });

                return Promise.all(promises).then(function (results) {
                    var valid = results.filter(function (r) { return r !== null; });
                    if (valid.length === 0) {
                        return { positions: new Float32Array(0), zValues: new Float32Array(0), count: 0, meta: meta };
                    }

                    var totalCount = valid.reduce(function (s, r) { return s + r.count; }, 0);
                    var mergedPos = new Float32Array(totalCount * 3);
                    var mergedZ = new Float32Array(totalCount);
                    var offset = 0;

                    valid.forEach(function (r) {
                        mergedPos.set(r.positions, offset * 3);
                        mergedZ.set(r.zValues, offset);
                        offset += r.count;
                    });

                    return {
                        positions: mergedPos,
                        zValues: mergedZ,
                        count: totalCount,
                        meta: meta
                    };
                });
            });
        });
    }

    return {
        loadMetadata: loadMetadata,
        loadPoints: loadPoints,
        getBaseUrl: getBaseUrl
    };
})();
