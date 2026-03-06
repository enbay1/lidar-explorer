(function () {
    'use strict';

    var map = L.map('map', {
        center: [39.8283, -98.5795],
        zoom: 5,
        minZoom: 3,
        maxZoom: 18
    });

    // --- Base layers ---
    var osmLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    });

    var satelliteLayer = L.tileLayer(
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 19,
        attribution: '&copy; Esri, Maxar, Earthstar Geographics'
    });

    osmLayer.addTo(map);
    var currentBase = osmLayer;

    // --- Overlay layers ---
    var overlayOpacity = 0.6;

    var hillshadeLayer = L.tileLayer.wms(
        'https://elevation.nationalmap.gov/arcgis/services/3DEPElevation/ImageServer/WMSServer', {
        layers: '3DEPElevation:Hillshade Gray',
        format: 'image/png',
        transparent: true,
        opacity: overlayOpacity,
        attribution: '<a href="https://www.usgs.gov/3d-elevation-program">USGS 3DEP</a>'
    });

    var slopeLayer = L.tileLayer.wms(
        'https://elevation.nationalmap.gov/arcgis/services/3DEPElevation/ImageServer/WMSServer', {
        layers: '3DEPElevation:Slope Degrees',
        format: 'image/png',
        transparent: true,
        opacity: overlayOpacity,
        attribution: '<a href="https://www.usgs.gov/3d-elevation-program">USGS 3DEP</a>'
    });

    var aspectLayer = L.tileLayer.wms(
        'https://elevation.nationalmap.gov/arcgis/services/3DEPElevation/ImageServer/WMSServer', {
        layers: '3DEPElevation:Aspect Map',
        format: 'image/png',
        transparent: true,
        opacity: overlayOpacity,
        attribution: '<a href="https://www.usgs.gov/3d-elevation-program">USGS 3DEP</a>'
    });

    var reliefLayer = L.tileLayer(
        'https://basemap.nationalmap.gov/arcgis/rest/services/USGSShadedReliefOnly/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 16,
        opacity: overlayOpacity,
        attribution: '<a href="https://www.usgs.gov/">USGS National Map</a>'
    });

    var overlays = {
        'overlay-hillshade': hillshadeLayer,
        'overlay-slope': slopeLayer,
        'overlay-aspect': aspectLayer,
        'overlay-relief': reliefLayer
    };

    hillshadeLayer.addTo(map);

    // --- Base layer switching ---
    document.querySelectorAll('input[name="basemap"]').forEach(function (radio) {
        radio.addEventListener('change', function () {
            map.removeLayer(currentBase);
            if (this.value === 'satellite') {
                satelliteLayer.addTo(map);
                currentBase = satelliteLayer;
            } else {
                osmLayer.addTo(map);
                currentBase = osmLayer;
            }
        });
    });

    // --- Overlay toggling ---
    Object.keys(overlays).forEach(function (id) {
        var checkbox = document.getElementById(id);
        if (!checkbox) return;
        checkbox.addEventListener('change', function () {
            if (this.checked) {
                overlays[id].addTo(map);
            } else {
                map.removeLayer(overlays[id]);
            }
        });
    });

    // --- Opacity slider ---
    var slider = document.getElementById('opacity-slider');
    var opacityLabel = document.getElementById('opacity-value');
    slider.addEventListener('input', function () {
        var val = this.value / 100;
        opacityLabel.textContent = this.value + '%';
        Object.keys(overlays).forEach(function (id) {
            if (map.hasLayer(overlays[id])) {
                overlays[id].setOpacity(val);
            }
        });
    });

    // --- Coordinate display ---
    var coordControl = L.control({ position: 'bottomleft' });
    coordControl.onAdd = function () {
        var div = L.DomUtil.create('div', 'coord-display');
        div.innerHTML = 'Lat: --, Lng: --';
        return div;
    };
    coordControl.addTo(map);

    map.on('mousemove', function (e) {
        var el = document.querySelector('.coord-display');
        if (el) {
            el.innerHTML = 'Lat: ' + e.latlng.lat.toFixed(5) + ', Lng: ' + e.latlng.lng.toFixed(5);
        }
    });
})();
