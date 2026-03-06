(function () {
    'use strict';

    // --- Map setup ---
    var map = new maplibregl.Map({
        container: 'map',
        style: {
            version: 8,
            sources: {
                'osm': {
                    type: 'raster',
                    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                    tileSize: 256,
                    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                }
            },
            layers: [{
                id: 'osm-layer',
                type: 'raster',
                source: 'osm'
            }]
        },
        center: [-98.5795, 39.8283],
        zoom: 4,
        minZoom: 3,
        maxZoom: 20
    });
    window.lidarMap = map;

    var satelliteStyle = {
        version: 8,
        sources: {
            'satellite': {
                type: 'raster',
                tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
                tileSize: 256,
                attribution: '&copy; Esri, Maxar, Earthstar Geographics'
            }
        },
        layers: [{ id: 'satellite-layer', type: 'raster', source: 'satellite' }]
    };

    var streetsStyle = {
        version: 8,
        sources: {
            'osm': {
                type: 'raster',
                tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                tileSize: 256,
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            }
        },
        layers: [{ id: 'osm-layer', type: 'raster', source: 'osm' }]
    };

    var currentBaseMap = 'streets';

    // --- State ---
    var projectIndex = [];
    var loadedPoints = [];       // Array of {positions, colors, count, projectId}
    var deckOverlay = null;
    var pointSize = 2;
    var pointOpacity = 0.8;
    var maxPointsPerProject = 2000000;
    var loadingProjects = new Set();
    var loadedProjectIds = new Set();
    var lastViewKey = '';

    // --- Color utilities ---
    // Elevation gradient: blue (low) -> cyan -> green -> yellow -> red (high)
    function elevationColor(z, zMin, zMax) {
        var t = (zMax === zMin) ? 0.5 : (z - zMin) / (zMax - zMin);
        t = Math.max(0, Math.min(1, t));
        var r, g, b;
        if (t < 0.25) {
            r = 0; g = Math.floor(t / 0.25 * 255); b = 255;
        } else if (t < 0.5) {
            r = 0; g = 255; b = Math.floor((1 - (t - 0.25) / 0.25) * 255);
        } else if (t < 0.75) {
            r = Math.floor((t - 0.5) / 0.25 * 255); g = 255; b = 0;
        } else {
            r = 255; g = Math.floor((1 - (t - 0.75) / 0.25) * 255); b = 0;
        }
        return [r, g, b];
    }

    // --- EPSG:3857 <-> lon/lat conversion ---
    function lonLatTo3857(lon, lat) {
        var x = lon * 20037508.34 / 180;
        var y = Math.log(Math.tan((90 + lat) * Math.PI / 360)) / (Math.PI / 180);
        y = y * 20037508.34 / 180;
        return [x, y];
    }

    function mercatorToLonLat(x, y) {
        var lon = x * 180 / 20037508.34;
        var lat = Math.atan(Math.exp(y * Math.PI / 20037508.34)) * 360 / Math.PI - 90;
        return [lon, lat];
    }

    // --- Get view bounds in EPSG:3857 ---
    function getViewBounds3857() {
        var bounds = map.getBounds();
        var sw = lonLatTo3857(bounds.getWest(), bounds.getSouth());
        var ne = lonLatTo3857(bounds.getEast(), bounds.getNorth());
        return [sw[0], sw[1], ne[0], ne[1]];
    }

    // --- Determine LOD depth from zoom level ---
    function getMaxDepth(zoom) {
        if (zoom <= 6) return 0;
        if (zoom <= 8) return 2;
        if (zoom <= 10) return 4;
        if (zoom <= 12) return 6;
        if (zoom <= 14) return 8;
        if (zoom <= 16) return 10;
        return 12;
    }

    // --- Find projects in current view ---
    function getVisibleProjects(viewBounds3857) {
        var vw = viewBounds3857[0], vs = viewBounds3857[1], ve = viewBounds3857[2], vn = viewBounds3857[3];
        // Convert project bboxes (lon/lat) to check overlap
        return projectIndex.filter(function (p) {
            var b = p.bbox; // [west, south, east, north] in lon/lat
            return !(b[2] < map.getBounds().getWest() || b[0] > map.getBounds().getEast() ||
                     b[3] < map.getBounds().getSouth() || b[1] > map.getBounds().getNorth());
        });
    }

    // --- Convert positions from EPSG:3857 to lon/lat for deck.gl ---
    function positionsToLonLat(positions, count) {
        var result = new Float32Array(count * 3);
        for (var i = 0; i < count; i++) {
            var ll = mercatorToLonLat(positions[i * 3], positions[i * 3 + 1]);
            result[i * 3] = ll[0];
            result[i * 3 + 1] = ll[1];
            result[i * 3 + 2] = positions[i * 3 + 2]; // keep Z as meters
        }
        return result;
    }

    // --- Build deck.gl layer ---
    function updateDeckLayer() {
        if (!deckOverlay) return;

        var isSatellite = currentBaseMap === 'satellite';
        var layers = loadedPoints.map(function (dataset, idx) {
            return new deck.ScatterplotLayer({
                id: 'points-' + dataset.projectId,
                data: {
                    length: dataset.count,
                    attributes: {
                        getPosition: { value: dataset.lonLatPositions, size: 3 },
                        getFillColor: { value: dataset.colors, size: 3 }
                    }
                },
                getRadius: pointSize,
                radiusUnits: 'pixels',
                radiusMinPixels: 1,
                radiusMaxPixels: pointSize,
                opacity: pointOpacity,
                pickable: true
            });
        });

        deckOverlay.setProps({ layers: layers });
    }

    // --- Load points for visible projects ---
    var loadDebounceTimer = null;
    function scheduleLoad() {
        clearTimeout(loadDebounceTimer);
        loadDebounceTimer = setTimeout(doLoad, 300);
    }

    function doLoad() {
        var zoom = map.getZoom();
        var viewBounds = getViewBounds3857();
        var maxDepth = getMaxDepth(zoom);

        // Create a view key to detect when view changes significantly
        var viewKey = Math.round(zoom) + ':' +
            Math.round(viewBounds[0] / 10000) + ',' +
            Math.round(viewBounds[1] / 10000) + ',' +
            Math.round(viewBounds[2] / 10000) + ',' +
            Math.round(viewBounds[3] / 10000);

        if (viewKey === lastViewKey) return;
        lastViewKey = viewKey;

        var visible = getVisibleProjects(viewBounds);

        // Limit number of projects loaded at once based on zoom
        var maxProjects = zoom < 8 ? 5 : zoom < 12 ? 15 : 50;
        visible = visible.slice(0, maxProjects);

        document.getElementById('project-count').textContent = visible.length;

        var projectList = document.getElementById('visible-projects-list');
        projectList.innerHTML = visible.map(function (p) { return p.id; }).join('<br>');

        // Remove data for projects no longer in view
        var visibleIds = new Set(visible.map(function (p) { return p.id; }));
        loadedPoints = loadedPoints.filter(function (d) { return visibleIds.has(d.projectId); });
        loadedProjectIds.forEach(function (id) {
            if (!visibleIds.has(id)) loadedProjectIds.delete(id);
        });

        // Load new projects
        visible.forEach(function (project) {
            if (loadedProjectIds.has(project.id) || loadingProjects.has(project.id)) return;

            loadingProjects.add(project.id);

            EPTLoader.loadPoints(project.ept, viewBounds, maxDepth, maxPointsPerProject)
                .then(function (result) {
                    loadingProjects.delete(project.id);
                    if (result.count === 0) return;

                    // Convert positions to lon/lat
                    var lonLatPos = positionsToLonLat(result.positions, result.count);

                    // Compute colors based on elevation
                    var zMin = Infinity, zMax = -Infinity;
                    for (var i = 0; i < result.count; i++) {
                        if (result.zValues[i] < zMin) zMin = result.zValues[i];
                        if (result.zValues[i] > zMax) zMax = result.zValues[i];
                    }

                    var colors = new Uint8Array(result.count * 3);
                    for (var j = 0; j < result.count; j++) {
                        var c = elevationColor(result.zValues[j], zMin, zMax);
                        colors[j * 3] = c[0];
                        colors[j * 3 + 1] = c[1];
                        colors[j * 3 + 2] = c[2];
                    }

                    // Remove old data for this project if zoom changed
                    loadedPoints = loadedPoints.filter(function (d) { return d.projectId !== project.id; });

                    loadedPoints.push({
                        projectId: project.id,
                        lonLatPositions: lonLatPos,
                        colors: colors,
                        count: result.count,
                        zMin: zMin,
                        zMax: zMax
                    });
                    loadedProjectIds.add(project.id);

                    var totalPts = loadedPoints.reduce(function (s, d) { return s + d.count; }, 0);
                    document.getElementById('point-count').textContent = totalPts.toLocaleString();

                    updateDeckLayer();
                })
                .catch(function (err) {
                    loadingProjects.delete(project.id);
                    console.warn('Failed to load ' + project.id + ':', err.message);
                });
        });

        updateDeckLayer();
    }

    // --- Initialize ---
    map.on('load', function () {
        // Initialize deck.gl overlay
        deckOverlay = new deck.MapboxOverlay({
            interleaved: false,
            layers: []
        });
        map.addControl(deckOverlay);

        // Load project index
        fetch('data/projects.json')
            .then(function (r) { return r.json(); })
            .then(function (projects) {
                projectIndex = projects;
                document.getElementById('total-projects').textContent = projects.length;
                scheduleLoad();
            });

        // Reload on view change
        map.on('moveend', scheduleLoad);
        map.on('zoomend', function () {
            // Clear loaded data on significant zoom change to reload at new LOD
            loadedPoints = [];
            loadedProjectIds.clear();
            lastViewKey = '';
            scheduleLoad();
        });
    });

    // --- Base map switching ---
    document.querySelectorAll('input[name="basemap"]').forEach(function (radio) {
        radio.addEventListener('change', function () {
            var center = map.getCenter();
            var zoom = map.getZoom();
            currentBaseMap = this.value;
            map.setStyle(this.value === 'satellite' ? satelliteStyle : streetsStyle);
            map.once('style.load', function () {
                // Re-add deck overlay after style change
                map.addControl(deckOverlay);
                // Recolor points if switching to/from satellite
                // For now, elevation colors work for both modes
                updateDeckLayer();
            });
        });
    });

    // --- Controls ---
    document.getElementById('point-size-slider').addEventListener('input', function () {
        pointSize = parseFloat(this.value);
        document.getElementById('point-size-value').textContent = this.value + 'px';
        updateDeckLayer();
    });

    document.getElementById('opacity-slider').addEventListener('input', function () {
        pointOpacity = this.value / 100;
        document.getElementById('opacity-value').textContent = this.value + '%';
        updateDeckLayer();
    });

    document.getElementById('max-points').addEventListener('change', function () {
        maxPointsPerProject = parseInt(this.value);
        loadedPoints = [];
        loadedProjectIds.clear();
        lastViewKey = '';
        scheduleLoad();
    });
})();
