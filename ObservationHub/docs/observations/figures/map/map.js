(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const {stations, variables, layers, networks, monthly, indicators, discover_presets: discoverPresets = [],
    coloring = {default: "plain", styles: {plain: {label: "Plain", fills: {}, legend: []}}},
    layer_source: layerSource} = JSON.parse(byId("map-data").textContent);
  const params = new URLSearchParams(location.search);
  const discoverParams = {baseStart: "discoverBaseStart", baseEnd: "discoverBaseEnd", start: "discoverStart",
    end: "discoverEnd", cohort: "discoverCohort", pair: "discoverPair"};
  const requestedBasemap = params.get("basemap");
  let basemap = Object.hasOwn(coloring.styles, requestedBasemap) ? requestedBasemap : coloring.default;
  for (const metric of [...monthly]) {
    for (const [program, group] of Object.entries(metric.programs || {})) {
      monthly.push({...metric, id: `${metric.id}--${program.toLowerCase()}`, program,
        stations: group.stations, programStations: new Set(group.stations),
        years: Object.fromEntries(group.years.map(year => [year, metric.years[year]]))});
    }
  }
  const variableOptions = byId("variable-options");
  const stationPanel = byId("time-series");
  const recordSelect = byId("record");
  const periodSelect = byId("period");
  const seriesBody = byId("series-body");
  const toggleSeries = byId("toggle-series");
  const status = byId("series-status");
  const source = byId("record-source");
  const chart = byId("chart");
  const compareToggle = byId("compare-toggle");
  const compareInfo = byId("compare-info");
  const seasonalToggle = byId("seasonal-toggle");
  const distributionToggle = byId("distribution-toggle");
  const exportCsv = byId("export-csv");
  const number = new Intl.NumberFormat("en");
  const isMapped = site => Number.isFinite(site.lat) && Number.isFinite(site.lon);
  const variableLabel = ({name, code}) => name.toLowerCase() === code.toLowerCase() ? name : `${name} (${code})`;
  const variableSymbols = {ch4: "CH₄", co2: "CO₂", n2o: "N₂O", sf6: "SF₆", o3: "O₃", h2: "H₂", no2: "NO₂", so2: "SO₂"};
  const requests = new Map();
  let selectedStation;
  let selectionReady = false;
  let selectedVariable = params.get("variable");
  let stationRequest = 0;
  let stationRows = [];
  let stationCitations = [];
  let matchingRows = [];
  let reference;
  let referenceRevision = 0;
  let visibleTraces = [];
  let seasonalTraces = [];
  let histogramTraces = [];
  let chartMode = ["seasonal", "distribution"].includes(params.get("chart")) ? params.get("chart") : "";
  let activeFrame;
  let globe;
  let renderedStationGrowth;

  function node(tag, label, className) {
    const element = document.createElement(tag);
    if (label) element.textContent = label;
    if (className) element.className = className;
    return element;
  }

  async function fetchJSON(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  const world = [[-90, -180], [90, 180]];
  const china = [[3, 72], [55, 136]];
  const continentViews = {
    africa: [[-36, -27], [38, 57]],
    antarctica: [[-90, -180], [-60, 180]],
    asia: [[-11, 25], [81, 184]],
    europe: [[34, -30], [72, 59]],
    "north-america": [[6, -178], [84, -45]],
    "south-america": [[-57, -92], [15, -33]],
    oceania: [[-51, 108], [11, 183]],
  };
  const datasetViews = {
    ...continentViews,
    china,
    beijing: [[39.35, 115.4], [41.1, 117.6]],
    canada: [[40.2, -142], [84, -52]],
  };
  const motion = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stationZoom = 3;
  const individualZoom = 6;
  const map = L.map("map", {
    crs: L.CRS.EPSG4326, maxBounds: [[-120, -215], [120, 215]], maxBoundsViscosity: 0.45,
    minZoom: -2, maxZoom: 10, zoomSnap: 0, zoomDelta: 0.75, zoomControl: false,
    scrollWheelZoom: false,
    doubleClickZoom: true, touchZoom: true, bounceAtZoomLimits: false,
    inertia: motion, inertiaDeceleration: 2450, inertiaMaxSpeed: 2700, easeLinearity: 0.30, zoomAnimation: motion,
  });
  L.control.zoom({position: "topright"}).addTo(map);
  L.control.scale({position: "bottomright", imperial: false, updateWhenIdle: true}).addTo(map);
  const mapContainer = map.getContainer();
  const mapStage = mapContainer.parentElement;
  const mapControls = byId("map-controls");
  const sidebar = byId("map-sidebar");
  const sidebarToggle = byId("toggle-map-sidebar");
  const chartsToggle = byId("toggle-map-charts");
  const timeComparison = window.createObservationComparison(byId("open-time-comparison"));
  const narrowMap = window.matchMedia("(max-width: 54rem)");
  const climateSelect = byId("climate-indicator");
  const climateSource = byId("climate-source");
  const climateStatus = byId("climate-status");
  const climateChart = byId("climate-chart");
  const climatePanel = byId("climate-analysis");
  const climateIndicators = new Map();
  for (const {title, source, variables} of indicators) {
    const group = node("optgroup");
    group.label = title;
    for (const entry of variables) {
      climateIndicators.set(entry.id, {...entry, source});
      group.append(new Option(entry.label, entry.id));
    }
    climateSelect.append(group);
  }

  function setSidebarVisible(visible) {
    sidebar.hidden = !visible;
    sidebarToggle.setAttribute("aria-expanded", String(visible));
    sidebarToggle.textContent = visible ? "Hide sidebar" : "Show sidebar";
  }

  function setChartsVisible(visible) {
    mapStage.toggleAttribute("data-charts-hidden", !visible);
    chartsToggle.setAttribute("aria-expanded", String(visible));
    chartsToggle.textContent = visible ? "Hide charts" : "Show charts";
  }

  function toggleCharts() {
    setChartsVisible(mapStage.hasAttribute("data-charts-hidden"));
  }

  setSidebarVisible(!narrowMap.matches);
  narrowMap.addEventListener("change", event => {
    if (globe?.active()) {
      flatSidebar = !event.matches;
      if (event.matches) setSidebarVisible(false);
    } else setSidebarVisible(!event.matches);
  });
  sidebarToggle.addEventListener("click", () => setSidebarVisible(sidebar.hidden));
  chartsToggle.addEventListener("click", toggleCharts);
  document.addEventListener("keydown", event => {
    if (event.repeat || event.defaultPrevented || (event.code !== "KeyH" && event.key.toLowerCase() !== "h")) return;
    const commandH = event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    const alternate = event.altKey && event.shiftKey && !event.metaKey && !event.ctrlKey;
    if (!commandH && !alternate) return;
    event.preventDefault();
    toggleCharts();
  });

  function showMapCharts(focusRegionalChart = false) {
    if (climateSelect.value) {
      climateSelect.value = "";
      climatePanel.hidden = climateSource.hidden = true;
      window.renderObservationCharts(climateChart, null);
    }
    setChartsVisible(true);
    if (focusRegionalChart && selectedStation) toggleChart(false);
  }

  async function selectClimateIndicator() {
    const indicator = climateIndicators.get(climateSelect.value);
    climatePanel.hidden = climateSource.hidden = !indicator;
    window.renderObservationCharts(climateChart, null);
    saveSelection();
    if (!indicator) return;
    setChartsVisible(true);
    climateSource.href = indicator.source;
    climateStatus.textContent = "Loading climate indicator…";
    try {
      const variable = await fetchJSON(indicator.url);
      if (climateSelect.value !== indicator.id) return;
      climateStatus.textContent = "";
      window.renderObservationCharts(climateChart, {...variable, series_only: true, comparison_source: {
        collection: timeComparison, key: ["indicator", indicator.url], label: indicator.label,
      }});
    } catch (error) {
      if (climateSelect.value === indicator.id) climateStatus.textContent = "Climate indicator unavailable. Select it again to retry.";
    }
  }

  climateSelect.addEventListener("change", selectClimateIndicator);
  new ResizeObserver(() => {
    mapStage.style.setProperty("--map-display-height", `${mapContainer.clientHeight}px`);
    map.invalidateSize({debounceMoveend: true});
  }).observe(mapContainer);
  const controlLayout = new ResizeObserver(() => {
    mapStage.style.setProperty("--map-display-top", `${mapContainer.offsetTop}px`);
    mapStage.style.setProperty("--map-controls-bottom", `${mapControls.offsetTop + mapControls.offsetHeight}px`);
  });
  for (const element of [mapControls, mapStage.querySelector(".map-toolbar"), mapContainer]) controlLayout.observe(element);
  // Keep wheel input that arrives during a zoom animation for the next frame.
  let wheelPixels = 0;
  let wheelPoint;
  let wheelFrame;
  let zooming = false;

  function scheduleWheelZoom() {
    if (!wheelPixels || wheelFrame || zooming) return;
    wheelFrame = requestAnimationFrame(() => {
      wheelFrame = undefined;
      if (!wheelPixels || zooming) return;
      const change = Math.max(-2, Math.min(2, wheelPixels / 90));
      const current = map.getZoom();
      const target = Math.min(map.getMaxZoom(), Math.max(map.getMinZoom(), current + change));
      wheelPixels = 0;
      if (target !== current) map.setZoomAround(wheelPoint, target, {animate: motion});
    });
  }

  map.on("zoomstart", () => { zooming = true; });
  map.on("zoomend", () => {
    zooming = false;
    scheduleWheelZoom();
  });
  map.on("dragstart", () => { wheelPixels = 0; });
  map.getContainer().addEventListener("wheel", event => {
    const delta = L.DomEvent.getWheelDelta(event);
    if (!delta) return;
    event.preventDefault();
    if (studyArea.isDrawing()) return;
    wheelPixels += delta;
    wheelPoint = map.mouseEventToContainerPoint(event);
    scheduleWheelZoom();
  }, {passive: false});

  function fit(bounds, animate) {
    if (globe?.active()) return globe.fit(bounds);
    map.fitBounds(bounds, {padding: [16, 16], animate});
  }

  function fitDataset(bounds) {
    if (location.protocol !== "file:") {
      const url = new URL(location.href);
      if (url.searchParams.has("view")) {
        url.searchParams.delete("view");
        history.replaceState(null, "", url);
      }
    }
    fit(bounds, motion);
  }

  const camera = params.get("view")?.split(",");
  const [lat, lon, zoom] = camera?.map(Number) || [];
  const linkedMap = camera?.length === 3 && camera.every(part => part.trim()) &&
    [lat, lon, zoom].every(Number.isFinite) && Math.abs(lat) <= 120 && Math.abs(lon) <= 215 &&
    zoom >= map.getMinZoom() && zoom <= map.getMaxZoom();
  if (linkedMap) map.setView([lat, lon], zoom, {animate: false});
  else fit(world, false);
  const studyArea = window.createStudyArea({
    map, motion, initial: params.get("area"), initialB: params.get("areaB"), initialBox: params.get("box"),
    initialFocus: params.get("focusArea"),
  });
  byId("world-view").addEventListener("click", () => fit(world, motion));
  byId("china-view").addEventListener("click", () => fit(china, motion));
  byId("layer-source").textContent = layerSource;
  const linkedLayers = params.has("layers") ? new Set(params.get("layers").split(",")) : undefined;
  const layerOptions = new Map();
  const layerRequests = new Map();
  function loadLayer(layer) {
    if (!layerRequests.has(layer.id)) {
      layerRequests.set(layer.id, fetchJSON(layer.url).catch(error => {
        layerRequests.delete(layer.id);
        throw error;
      }));
    }
    return layerRequests.get(layer.id);
  }

  const layerErrors = new Set();
  const rasterControls = new Map();
  const rasterFrames = new Map();
  layers.forEach((layer, index) => {
    const pane = map.createPane(layer.id);
    pane.style.zIndex = String(layer.raster ? 212 : 210 + index);
    pane.classList.add("basemap-pane");
    const label = node("label");
    const control = node("input");
    control.type = "checkbox";
    control.value = layer.id;
    control.checked = linkedLayers ? linkedLayers.has(layer.id) : layer.visible || params.get("overlay") === layer.id;
    layerOptions.set(layer.id, control);
    label.append(control, document.createTextNode(layer.label));
    const row = node("div", null, "layer-choice");
    row.append(label);
    if (layer.source) {
      const credit = node("a", layer.source, "layer-credit");
      credit.href = layer.source_url;
      credit.target = "_blank";
      credit.rel = "noopener noreferrer";
      row.append(credit);
    }
    if (layer.min_zoom !== undefined) row.append(node("small", "Shown when zoomed in on China.", "layer-credit"));
    byId("layer-options").append(row);

    if (layer.raster) {
      const {frames, default: defaultFrame, colors, breaks, unit, method} = layer.raster;
      const frame = node("select", null, "layer-frame");
      frame.setAttribute("aria-label", `${layer.label} period`);
      for (const [id, item] of Object.entries(frames)) frame.add(new Option(item.label, id));
      const requested = params.get(`frame-${layer.id}`);
      frame.value = Object.hasOwn(frames, requested) ? requested : defaultFrame;
      rasterControls.set(layer.id, control);
      rasterFrames.set(layer.id, frame);
      row.append(frame);
      const image = L.imageOverlay(frames[frame.value].url, layer.bounds, {pane: layer.id, alt: layer.label});
      const legend = L.control({position: "bottomleft"});
      const key = node("div", null, "map-raster-legend");
      const title = node("strong");
      const scale = node("div", null, "map-raster-scale");
      scale.setAttribute("aria-label", `Color scale in ${unit}`);
      colors.forEach((color, i) => {
        const interval = !i ? `< ${breaks[0]}` : i === breaks.length
          ? `≥ ${breaks[i - 1]}` : `${breaks[i - 1]}–${breaks[i]}`;
        const mark = node("span", interval);
        mark.style.setProperty("--swatch", color);
        scale.append(mark);
      });
      key.append(title, scale, node("small", method));
      legend.onAdd = () => key;
      function showFrame() {
        frame.hidden = !control.checked;
        if (control.checked) {
          title.textContent = `${layer.label} · ${frames[frame.value].label} · ${unit}`;
          image.setUrl(frames[frame.value].url).addTo(map);
          legend.addTo(map);
        } else {
          image.remove();
          legend.remove();
        }
      }
      control.addEventListener("change", () => {
        if (control.checked) {
          fitDataset(layer.bounds);
          for (const [id, other] of rasterControls) {
            if (id === layer.id || !other.checked) continue;
            other.checked = false;
            other.dispatchEvent(new Event("change"));
          }
        }
        showFrame();
      });
      frame.addEventListener("change", showFrame);
      showFrame();
      return;
    }

    const worldFill = layer.id === "world-areas";
    const gfedFill = layer.id === "gfed-regions";
    const visibleLayer = () => control.checked || (gfedFill && basemap === "gfed");
    const overviewUrl = () => (worldFill && coloring.styles[basemap].overview) || layer.overview;
    const style = ({properties}) => ({
      ...layer.style,
      fillColor: (worldFill && coloring.styles[basemap].fills[properties.code]) || properties.color || layer.style.fillColor,
      ...(gfedFill ? {fillOpacity: basemap === "gfed" ? 0.64 : 0} : {}),
      dashArray: properties.boundary_type === "争议" ? "4 4" : null,
    });
    const overview = layer.overview ? L.imageOverlay(overviewUrl(), layer.bounds, {pane: layer.id, alt: ""}) : null;
    const extent = L.latLngBounds(layer.bounds);
    let detailRequest;
    let renderer;
    let overlay;
    let labels;
    let legend;
    let visibleFeatures = [];
    let revision = 0;
    const partRequests = new Map();
    const detailZoom = layer.min_zoom ?? (overview ? 4 : map.getMinZoom());
    const needsDetail = () => visibleLayer() && map.getZoom() >= detailZoom && map.getBounds().intersects(extent);

    function removeDetail() {
      overlay?.remove();
      labels?.remove();
      renderer?.remove();
      if (overview?.getElement()) overview.getElement().hidden = false;
    }

    function addRegionNames(features) {
      const items = features.filter(feature => feature.properties.anchor);
      if (!items.length) return;
      const labelPane = map.createPane(`${layer.id}-labels`);
      labelPane.style.zIndex = "640";
      labelPane.style.pointerEvents = "none";
      labels = L.layerGroup();
      legend = node("details", null, "layer-legend");
      legend.append(node("summary", "Region names"));
      const list = node("ul");
      for (const {properties: {anchor, code, name, color}} of items) {
        const icon = L.divIcon({html: node("span", code), className: "map-region-label", iconSize: [42, 18]});
        L.marker(anchor, {pane: `${layer.id}-labels`, icon, interactive: false, keyboard: false}).addTo(labels);
        const item = node("li", `${code} · ${name}`);
        item.style.setProperty("--region-color", color);
        list.append(item);
      }
      legend.append(list);
      row.append(legend);
    }

    async function update() {
      const request = ++revision;
      try {
        if (!visibleLayer()) {
          layerErrors.delete(layer.label);
          removeDetail();
          overview?.remove();
          if (legend) legend.hidden = true;
          return;
        }
        overview?.addTo(map);
        if (!needsDetail()) {
          removeDetail();
          return;
        }
        detailRequest ||= loadLayer(layer);
        const data = await detailRequest;
        if (request !== revision || !needsDetail()) return;
        let visible;
        if (data.parts) {
          const view = map.getBounds().pad(0.25);
          const intersects = ({bbox: [west, south, east, north]}) =>
            west <= view.getEast() && east >= view.getWest() && south <= view.getNorth() && north >= view.getSouth();
          const provinces = await Promise.all(data.parts.filter(intersects).map(part => {
            if (!partRequests.has(part.url)) {
              partRequests.set(part.url, fetchJSON(part.url).catch(error => {
                partRequests.delete(part.url);
                throw error;
              }));
            }
            return partRequests.get(part.url);
          }));
          if (request !== revision || !needsDetail()) return;
          visible = provinces.flatMap(province => province.features.filter(intersects));
        }
        if (!overlay) {
          renderer = L.canvas({pane: layer.id, padding: 0.16});
          overlay = L.geoJSON(visible ? undefined : data, {
            pane: layer.id,
            interactive: false,
            renderer,
            style,
          });
          if (data.features) addRegionNames(data.features);
        }
        if (visible && (visible.length !== visibleFeatures.length
            || visible.some((feature, i) => feature !== visibleFeatures[i]))) {
          overlay.clearLayers().addData(visible);
          visibleFeatures = visible;
        }
        renderer.addTo(map);
        overlay.addTo(map);
        if (labels) {
          labels.addTo(map);
          legend.hidden = false;
        }
        if (overview?.getElement()) overview.getElement().hidden = true;
        layerErrors.delete(layer.label);
      } catch (error) {
        detailRequest = undefined;
        if (request === revision && visibleLayer()) layerErrors.add(layer.label);
      } finally {
        byId("layer-status").textContent = layerErrors.size ? `Detail unavailable: ${[...layerErrors].join(", ")}` : "";
      }
    }

    control.addEventListener("change", update);
    if (worldFill || gfedFill) map.on("basemapchange", () => {
      overview?.setUrl(overviewUrl());
      overlay?.setStyle(style);
      update();
    });
    map.on("moveend", update);
    update();
  });

  const markerIcon = L.divIcon({className: "station-marker", iconSize: [28, 28]});
  const registry = new Map();
  const faded = "#b5c3bf";
  let pointView = params.get("points") === "all" ? "all" : "clusters";
  let networkSelectionChanged = false;
  const pointButtons = [...document.querySelectorAll("[data-point-view]")];
  const networkOnMap = network => network.visible && network.group && (pointView === "all" || map.hasLayer(network.group));

  function stationFill({network, code}) {
    const metric = activeFrame?.metric;
    if (!metric) return network.color;
    if (metric.programStations && !metric.programStations.has(code)) return faded;
    return metric.network === network.id ? replay.color(activeFrame, activeFrame.values[code]).fill : faded;
  }

  const stationDots = window.createObservationStationDots({
    map, fill: stationFill,
    selected: record => sameStation(selectedStation, record),
    reference: record => sameStation(reference, record),
    select(location, matches) {
      if (studyArea.isDrawing() || regionPicker.active() || !byId("measure-strip").hidden) return;
      if (matches.length > 1) showStationPicker(location, matches, "Nearby stations");
      else selectStation(matches[0].network, matches[0].code);
    },
  });
  function syncStationDots() {
    if (pointView !== "all" && !globe.active()) return;
    const records = [...registry.values()].filter(networkOnMap).flatMap(network =>
      [...network.markers].map(([code, marker]) => ({network, code, marker})));
    if (globe.active()) globe.setStations(records);
    if (pointView === "all") stationDots.setStations(records);
  }

  function paintStation(network, code, marker) {
    const icon = marker?.getElement();
    if (!icon) return;
    const metric = activeFrame?.metric;
    const inFrame = metric?.network === network.id;
    const extra = inFrame
      ? ` · ${frameObservation(activeFrame, code)}`
      : "";
    icon.style.setProperty("--network-color", stationFill({network, code}));
    icon.classList.toggle("month-muted", Boolean(metric && !inFrame));
    const label = marker.options.title + extra;
    icon.title = label;
    marker.getTooltip().getContent().textContent = label;
  }

  function markSelected(network, code) {
    stationDots.refresh();
    globe.refresh();
    const active = sameStation(selectedStation, {network, code});
    const marker = network.markers.get(code);
    marker?.setZIndexOffset(active ? 1000 : 0);
    const icon = marker?.getElement();
    if (icon) {
      paintStation(network, code, marker);
      icon.classList.toggle("selected", active);
      icon.classList.toggle("reference", sameStation(reference, {network, code}));
      icon.setAttribute("aria-pressed", String(active));
    }
  }

  function clusterIcon(cluster, network) {
    const count = cluster.getChildCount();
    const size = count > 999 ? 31 : count > 99 ? 27 : 22;
    const badge = node("span", number.format(count), "station-cluster");
    badge.style.width = badge.style.height = `${size}px`;
    badge.title = `${count} ${network.label} stations`;
    const metric = activeFrame?.metric;
    if (metric?.network === network.id) {
      let reported = 0;
      let total = 0;
      for (const marker of cluster.getAllChildMarkers()) {
        const value = activeFrame.values[marker.options.stationCode];
        if (!Number.isFinite(value)) continue;
        reported += 1;
        total += value;
      }
      const mean = reported ? total / reported : undefined;
      const {fill, ink} = replay.color(activeFrame, mean);
      badge.style.setProperty("--network-color", fill);
      badge.style.setProperty("--cluster-ink", ink);
      const change = Boolean(activeFrame.baselineMonth) || activeFrame.anomaly;
      const summary = activeFrame.anomaly ? "Mean station anomaly" : activeFrame.growth ? "Mean station growth"
        : change ? "Mean change" : "Mean";
      const coverage = activeFrame.growth ? "fitted stations" : activeFrame.anomaly ? "stations" : change ? "paired" : "reporting";
      const quantity = activeFrame.growth || change ? replay.signed(mean) : replay.format(mean);
      badge.title += reported
        ? ` · ${summary} of ${reported} ${coverage}: ${quantity} ${activeFrame.unit}`
        : activeFrame.growth ? " · No fitted station growth" : change ? " · No paired observations" : " · No observations this month";
    } else {
      badge.style.setProperty("--network-color", metric ? faded : network.color);
      if (metric) badge.style.setProperty("--cluster-ink", "#435e56");
    }
    return L.divIcon({html: badge, className: "", iconSize: [size, size]});
  }

  async function loadIndex(network) {
    if (!network.url) return {stations, variables};
    network.indexRequest ||= fetchJSON(network.url).catch(error => {
      network.indexRequest = undefined;
      throw error;
    });
    return network.indexRequest;
  }

  async function loadNetwork(network) {
    network.data = await loadIndex(network);
    network.group = network.url ? L.markerClusterGroup({
      maxClusterRadius: network.id.startsWith("xu-") ? 54 : 42,
      disableClusteringAtZoom: individualZoom, showCoverageOnHover: false, animate: false,
      iconCreateFunction: cluster => clusterIcon(cluster, network),
    }) : L.layerGroup();
    for (const [code, station] of Object.entries(network.data.stations)) {
      if (!isMapped(station)) continue;
      const label = [code, station.name, station.program].filter(Boolean).join(" · ");
      const marker = L.marker([station.lat, station.lon], {icon: markerIcon, title: label, stationCode: code});
      marker.bindTooltip(node("span", label), {direction: "top", offset: [0, -10]});
      marker.on("add", () => markSelected(network, code));
      marker.on("click", event => {
        if (studyArea.isDrawing() || regionPicker.active() || mapTools.measurePoint(event.latlng)) return;
        selectNearbyStation(network, code, event.latlng);
      });
      network.markers.set(code, marker);
    }
    if (network.url) network.group.addLayers([...network.markers.values()]);
    else for (const marker of network.markers.values()) network.group.addLayer(marker);
  }

  function selectNearbyStation(network, code, location) {
    if (map.getZoom() >= individualZoom) {
      const point = map.latLngToContainerPoint(location);
      const matches = [];
      for (const layer of registry.values()) {
        if (!layer.visible) continue;
        for (const [candidate, marker] of layer.markers) {
          if (!marker.getElement() || point.distanceTo(map.latLngToContainerPoint(marker.getLatLng())) > 13) continue;
          matches.push({network: layer, code: candidate, marker});
        }
      }
      if (matches.length > 1) {
        showStationPicker(location, matches, "Nearby stations");
        return;
      }
    }
    selectStation(network, code);
  }

  const markerPopup = L.popup({maxWidth: 280});
  const antarctica = L.marker([-77, 0], {title: "Antarctic stations", zIndexOffset: 200});
  let antarcticStations = [];
  function showStationPicker(location, stations, heading, reveal = false) {
    const list = node("div", null, "nearby-stations");
    list.append(node("strong", heading));
    for (const {network, code, marker} of stations) {
      const button = node("button", `${marker.options.title} · ${network.label}`);
      button.type = "button";
      button.addEventListener("click", () => {
        map.closePopup();
        selectStation(network, code);
        if (reveal) focusStation(network, code, true);
      });
      list.append(button);
    }
    markerPopup.setLatLng(location).setContent(list).openOn(map);
    list.querySelector("button").focus({preventScroll: true});
  }

  function syncAntarctica() {
    if (pointView === "all") {
      antarctica.remove();
      antarcticStations = [];
      return;
    }
    const stations = [];
    for (const network of registry.values()) {
      if (!network.visible || !network.group || !map.hasLayer(network.group)) continue;
      for (const [code, marker] of network.markers) {
        if (marker.getLatLng().lat <= -60) stations.push({network, code, marker});
      }
    }
    const grouped = map.getZoom() < 2.35 && stations.length > 1;
    for (const {network, marker} of stations) {
      if (grouped && network.group.hasLayer(marker)) network.group.removeLayer(marker);
      if (!grouped && !network.group.hasLayer(marker)) network.group.addLayer(marker);
    }
    if (!grouped) {
      antarctica.remove();
      antarcticStations = [];
      return;
    }
    if (antarcticStations.length !== stations.length || stations.some((station, index) =>
      station.marker !== antarcticStations[index].marker)) {
      const badge = node("span", String(stations.length), "station-cluster");
      badge.style.cssText = "width:22px;height:22px;--network-color:var(--station)";
      antarctica.setIcon(L.divIcon({html: badge, className: "antarctic-group", iconSize: [22, 22]}));
      antarcticStations = stations;
    }
    antarctica.addTo(map);
  }
  antarctica.on("click", event => {
    if (!studyArea.isDrawing() && !regionPicker.active() && !mapTools.measurePoint(event.latlng)) {
      showStationPicker(event.latlng, antarcticStations, "Antarctic stations", true);
    }
  });
  map.on("zoomend observationnetworkchange", syncAntarctica);
  map.on("observationnetworkchange", syncStationDots);

  function setPointView(view) {
    pointView = view;
    for (const button of pointButtons) button.setAttribute("aria-pressed", String(button.dataset.pointView === view));
    for (const network of registry.values()) {
      if (!network.group) continue;
      if (view === "clusters" && network.visible) network.group.addTo(map);
      else network.group.remove();
    }
    stationDots.use(view === "all");
    map.fire("observationnetworkchange");
  }
  for (const button of pointButtons) button.addEventListener("click", () => {
    if (button.dataset.pointView === pointView) return;
    setPointView(button.dataset.pointView);
    saveSelection();
  });

  const networkStatus = byId("network-status");
  const networkTiers = new Map([...byId("network-switch").querySelectorAll("[data-network-scope]")]
    .map(group => [group.dataset.networkScope, group]));
  const showAll = byId("show-all-networks");
  const networkSummary = byId("network-summary");

  function datasetSummary(id) {
    const {stations, start, end} = registry.get(id).summary;
    const dates = start && end && start !== end ? `${start} – ${end}` : start || end;
    const count = `${number.format(stations)} mapped ${stations === 1 ? "station" : "stations"}`;
    return dates ? `${count} · ${dates}` : count;
  }

  function syncNetworkControls() {
    const active = [...registry.values()].filter(network => network.visible);
    const summary = active.length === 1 ? `${active[0].label} · ${datasetSummary(active[0].id)}` : "";
    if (networkSummary.textContent !== summary) networkSummary.textContent = summary;
    networkSummary.hidden = !summary;
    showAll.setAttribute("aria-pressed", String(active.length === registry.size));
    replay.filterVariables(active.length === 1 ? active[0].id : undefined);
    for (const network of registry.values()) {
      network.toggle.title = `${network.visible ? "Hide" : "Show"} ${network.label}`;
      network.toggle.setAttribute("aria-pressed", String(network.visible));
      network.name.setAttribute("aria-pressed", String(network.visible && active.length === 1));
    }
    const failed = [...registry.values()].filter(network => network.failed).map(network => network.label);
    const pending = active.filter(network => !network.group).map(network => network.label);
    networkStatus.textContent = failed.length ? `Unavailable: ${failed.join(", ")}. Click to retry.`
      : pending.length ? `Loading ${pending.join(", ")}…` : "";
  }

  async function setNetworkVisible(network, visible) {
    network.visible = visible;
    network.failed = false;
    syncNetworkControls();
    if (!visible) {
      if (network.group && map.hasLayer(network.group)) {
        network.group.remove();
      }
      map.fire("observationnetworkchange");
      return;
    }
    const request = network.request ||= loadNetwork(network);
    try {
      await request;
      if (network.visible) {
        if (pointView === "clusters" && !map.hasLayer(network.group)) network.group.addTo(map);
        map.fire("observationnetworkchange");
      }
    } catch (error) {
      if (network.request === request) {
        network.failed = network.visible;
        network.visible = false;
        network.request = undefined;
      }
    } finally {
      syncNetworkControls();
    }
  }

  function focusDataset(network, program) {
    const region = network.program_extents?.[program] || network.extent;
    fitDataset(datasetViews[region] || world);
  }

  function changeNetwork(network, visible) {
    if (!visible) {
      if (replay.current()?.network === network.id) replay.close();
      if (selectedStation?.network === network) toggleChart(false);
    }
    return setNetworkVisible(network, visible);
  }

  for (const config of networks) {
    const chip = node("span", null, "network-chip");
    const toggle = node("button", null, "network-toggle");
    const name = node("button", config.label, "network-name");
    chip.dataset.network = config.id;
    chip.style.setProperty("--network-color", config.color);
    toggle.type = name.type = "button";
    toggle.setAttribute("aria-label", `${config.label} visibility`);
    name.title = `Open ${config.label} and zoom to its coverage area`;
    const network = {...config, toggle, name, visible: false, markers: new Map()};
    toggle.addEventListener("click", () => {
      networkSelectionChanged = true;
      const replaceMean = replay.current()?.network === network.id && replay.settings().region === "mean";
      changeNetwork(network, !network.visible).then(saveSelection);
      if (replaceMean && [...registry.values()].some(item => item.visible)) replay.showGlobalMean();
    });
    name.addEventListener("click", () => {
      networkSelectionChanged = true;
      const compact = !replay.current() || replay.compact();
      focusDataset(network);
      for (const other of registry.values()) {
        if (other !== network) changeNetwork(other, false);
      }
      changeNetwork(network, true);
      replay.showNetwork(network, compact);
      saveSelection();
    });
    chip.append(toggle, name);
    const tier = networkTiers.get(config.coverage_scope) ?? networkTiers.get("global");
    tier.append(chip);
    registry.set(network.id, network);
  }
  showAll.addEventListener("click", () => {
    networkSelectionChanged = true;
    fitDataset(world);
    if (replay.current()) replay.close();
    for (const network of registry.values()) changeNetwork(network, true);
    if (!selectedStation) replay.showGlobalMean();
    saveSelection();
  });

  function frameObservation(frame, code) {
    const value = frame.observed[code];
    if (frame.growth) {
      const fitted = Number.isFinite(value) ? `${replay.signed(value)} ${frame.unit}` : "No fitted rate";
      return `${frame.year} · Annual growth · ${fitted}`;
    }
    const observation = Number.isFinite(value) ? `${replay.format(value)} ${frame.unit}` : "No observation";
    const parts = [replay.labelMonth(frame.month), observation];
    if (frame.anomaly) {
      const anomaly = frame.values[code];
      parts.push(Number.isFinite(anomaly) ? `Anomaly ${replay.signed(anomaly)} ${frame.unit}` : "No station anomaly");
    }
    if (frame.baselineMonth) {
      const change = frame.values[code];
      const difference = Number.isFinite(change) ? `${replay.signed(change)} ${frame.metric.unit}` : "Unpaired";
      parts.push(`${difference} vs ${replay.labelMonth(frame.baselineMonth)}`);
    }
    return parts.join(" · ");
  }

  function stationGrowthFrame() {
    return activeFrame?.growth && selectedStation?.network.id === activeFrame.metric.network ? activeFrame : undefined;
  }

  function syncChartMonth() {
    const note = byId("current-month-value");
    const growth = stationGrowthFrame();
    if (growth) {
      note.textContent = frameObservation(growth, selectedStation.code);
      note.hidden = false;
      return;
    }
    const row = matchingRows[Number(recordSelect.value)];
    const frame = activeFrame;
    if (!frame || !selectedStation || selectedStation.network.id !== frame.metric.network ||
        row?.variable !== frame.metric.variable || row.frequency !== "Monthly") {
      note.hidden = true;
      window.setObservationChartMonth(chart);
      return;
    }
    note.textContent = frameObservation(frame, selectedStation.code);
    note.hidden = false;
    window.setObservationChartMonth(chart, frame.month, frame.baselineMonth);
  }

  const latitudeLines = L.layerGroup([-30, 0, 30].map(lat => L.polyline([[lat, -180], [lat, 180]], {
    color: "#315958", weight: 1.5, opacity: 0.8, dashArray: "6 5", interactive: false,
  })));
  const replay = window.createObservationReplay({
    metrics: monthly,
    networks,
    fetchJSON,
    downloadCsv,
    scope: studyArea,
    selectedGeometry: key => key === "picked" ? regionPicker.selection() : key === "rectangle" ? studyArea.rectangle() : undefined,
    linkedMode: params.get("region"),
    linkedScope: params.get("scope"),
    linkedPollutantView: params.get("pollutantView"),
    linkedMeanPeriod: params.get("meanPeriod"),
    linkedDiscover: Object.fromEntries(Object.entries(discoverParams).map(([key, param]) => [key, params.get(param)])),
    indicators: [...climateIndicators.values()].filter(item => item.monthly),
    discoverPresets, getViewLink,
    savePng: (element, filename, options) => mapTools.savePng(element, filename, options),
    linkedSpeed: params.get("speed"),
    linkedCoverage: params.get("coverage"),
    linkedDifference: params.get("difference"),
    geographicBounds: {
      global: L.latLngBounds(world), north: L.latLngBounds([[0, -180], [90, 180]]),
      south: L.latLngBounds([[-90, -180], [0, 180]]), china: L.latLngBounds(china),
      antarctica: L.latLngBounds([[-90, -180], [-60, 180]]),
      high_north: L.latLngBounds([[30, -180], [90, 180]]), low_north: L.latLngBounds([[0, -180], [30, 180]]),
      low_south: L.latLngBounds([[-30, -180], [0, 180]]), high_south: L.latLngBounds([[-90, -180], [-30, 180]]),
    },
    showLatitudeLines(show) {
      globe?.latitudeBands(show);
      if (show && !map.hasLayer(latitudeLines)) latitudeLines.addTo(map);
      if (!show && map.hasLayer(latitudeLines)) latitudeLines.removeFrom(map);
    },
    viewBounds: () => globe?.active() ? globe.bounds() : map.getBounds(),
    onSettings: saveSelection,
    showMapCharts,
    datasetSummary,
    timeComparison,
    selectPair(networkId, code) {
      selectStation(registry.get(networkId), code);
    },
    async prepareRegionalNetwork(id) {
      const network = registry.get(id);
      network.data ||= await loadIndex(network);
    },
    stationsInScope(networkId, bounds = studyArea.bounds(), contains) {
      const {stations} = registry.get(networkId).data;
      return Object.entries(stations).filter(([, site]) => {
        if (!isMapped(site)) return false;
        const point = L.latLng(site.lat, site.lon);
        return contains ? contains(point) : bounds.contains(point);
      });
    },
    preferredMetric: () => selectedStation?.network.visible
      ? monthly.find(metric => metric.network === selectedStation.network.id && metric.variable === selectedVariable)?.id
      : undefined,
    isNetworkVisible: id => registry.get(id)?.visible,
    onDatasetChoice(metric) {
      networkSelectionChanged = true;
      focusDataset(registry.get(metric.network), metric.program);
    },
    async onPrepare(metric) {
      const network = registry.get(metric.network);
      if (!networkOnMap(network)) await setNetworkVisible(network, true);
      if (!network.visible || replay.current() !== metric) return false;
      if (selectedStation?.network === network) {
        if (selectedVariable !== metric.variable && stationRows.some(row => row.variable === metric.variable)) {
          selectVariable(metric.variable);
        }
      }
      return true;
    },
    onFrame(frame) {
      const switchedLayer = activeFrame?.metric.network !== frame?.metric.network;
      activeFrame = frame;
      globe.describe();
      if (pointView === "all") {
        stationDots.refresh();
      } else {
        for (const network of registry.values()) {
          if (!network.visible || !network.group || (!switchedLayer && network.id !== frame?.metric.network)) continue;
          network.group.refreshClusters?.();
          for (const [code, marker] of network.markers) paintStation(network, code, marker);
        }
      }
      if ((frame || !replay.current()) && selectedStation && !stationPanel.hidden &&
          renderedStationGrowth !== stationGrowthFrame()?.metric.id) renderChart();
      syncChartMonth();
      saveSelection();
      mapTools.refresh();
    },
  });
  map.on("dragstart zoomstart", replay.pause);
  map.on("moveend", replay.updateRegion);
  map.on("studyareachange", () => {
    replay.updateRegion();
    saveSelection();
  });
  map.on("comparisonchange", ({added}) => {
    if (added && selectionReady) replay.compareRegions();
    else replay.updateRegion();
    saveSelection();
  });
  byId("show-comparison-regions").addEventListener("click", () => replay.compareRegions());
  byId("compare-areas").addEventListener("click", () => {
    showMapCharts(true);
    replay.compareAreas();
    byId("region-summary").focus({preventScroll: true});
  });
  byId("show-global-mean").addEventListener("click", () => {
    showMapCharts();
    clearStation();
    replay.showGlobalMean();
  });
  byId("analyze-region").addEventListener("click", () => {
    showMapCharts(true);
    setSidebarVisible(true);
    replay.analyzeRegion();
    byId("region-summary").scrollIntoView({block: "nearest"});
    byId("region-summary").focus({preventScroll: true});
  });
  byId("compare-pollutants").addEventListener("click", () => {
    showMapCharts(true);
    replay.comparePollutants();
    byId("region-summary").scrollIntoView({block: "nearest"});
    byId("region-summary").focus({preventScroll: true});
  });
  const regionLayers = {country: "world-areas", province: "china-provinces", gfed: "gfed-regions"};
  function enableRegionLayer(type) {
    const input = layerOptions.get(regionLayers[type]);
    if (!input.checked) {
      input.checked = true;
      input.dispatchEvent(new Event("change"));
    }
  }
  function analyzeBoundary(key, region) {
    showMapCharts(true);
    const current = replay.current();
    const defaults = ["noaa-ch4", "cnemc-o3", "ndep-nh4", "isd-temperature"];
    if (region.type === "province") defaults.unshift("cnemc-o3");
    function reportsHere(metric) {
      const network = registry.get(metric.network);
      if (!network.visible || !network.data) return false;
      const eligible = metric.stations || Object.keys(network.data.stations);
      return eligible.some(code => {
        const site = network.data.stations[code];
        if (!site || !isMapped(site)) return false;
        const point = L.latLng(site.lat, site.lon);
        return region.contains ? region.contains(point) : region.bounds.contains(point);
      });
    }
    const suggestion = !current || !reportsHere(current)
      ? defaults.map(id => monthly.find(metric => metric.id === id)).find(metric => metric && reportsHere(metric))
      : undefined;
    replay.analyzeGeometry(key, suggestion?.id);
    saveSelection();
    byId("region-summary").scrollIntoView({block: "nearest"});
  }

  const regionPicker = window.createObservationRegionPicker({
    map,
    async loadRegions(type) {
      if (type === "continent") {
        const {features} = await loadLayer(layers.find(layer => layer.id === regionLayers.country));
        const style = coloring.styles.continent;
        const names = new Map((style?.legend || []).map(({color, label}) => [color, label]));
        return {features: features.flatMap(feature => {
          const name = names.get(style?.fills[feature.properties.code]);
          return name ? [{...feature, properties: {...feature.properties, name, code: name.toLowerCase().replaceAll(" ", "-")}}] : [];
        })};
      }
      return loadLayer(layers.find(layer => layer.id === regionLayers[type]));
    },
    showLayer(type) {
      if (type === "country" || type === "continent") return;
      enableRegionLayer(type);
      if (type === "province" && (map.getZoom() < 2 || !L.latLngBounds(china).contains(map.getCenter()))) fit(china, motion);
    },
    onPick(region) {
      if (!map.getBounds().intersects(region.bounds)) fit(region.bounds, motion);
      analyzeBoundary("picked", region);
    },
    onAssign(id, region, ready) {
      studyArea.assign(id, region);
      const pair = studyArea.regions();
      if (ready && pair.length === 2) {
        showMapCharts(true);
        const provinces = pair.every(area => area.key?.startsWith("province:"));
        replay.compareAreas("history", provinces && registry.get("cnemc").visible ? "cnemc-o3" : undefined);
        byId("region-summary").scrollIntoView({block: "nearest"});
      }
      saveSelection();
    },
    onCompare(region) {
      studyArea.addComparison(region.key, region);
    },
    onClear() {
      replay.updateRegion();
      saveSelection();
    },
  });
  sidebar.addEventListener("click", event => {
    if (!narrowMap.matches || !event.target.closest("#draw-area, #draw-area-b, #draw-chart-box, #pick-region-pair, #draw-comparison-region, #pick-comparison-region")) return;
    if (studyArea.isDrawing() || regionPicker.active()) setSidebarVisible(false);
  });
  const regionShortcuts = byId("region-shortcuts");
  const regionShortcutToggle = regionShortcuts.querySelector("summary");
  const regionsAddMode = byId("regions-add-mode");
  byId("add-from-regions").addEventListener("click", () => {
    if (narrowMap.matches) setSidebarVisible(false);
    regionsAddMode.checked = true;
    regionShortcuts.removeAttribute("data-hover-open");
    regionShortcuts.open = true;
    regionShortcutToggle.focus({preventScroll: true});
  });
  const basemapOptions = byId("basemap-options");
  const basemapLegend = byId("basemap-legend");
  const basemapNote = byId("basemap-note");
  const basemapSources = byId("basemap-sources");

  function showBasemapLegend() {
    const selected = coloring.styles[basemap];
    for (const button of basemapOptions.children) {
      button.setAttribute("aria-pressed", String(button.dataset.basemap === basemap));
    }
    basemapLegend.replaceChildren(...selected.legend.map(({label, color}) => {
      const item = node("li", label);
      item.style.setProperty("--region-color", color);
      return item;
    }));
    basemapLegend.hidden = !selected.legend.length;
    basemapNote.textContent = selected.note || "";
    basemapNote.hidden = !selected.note;
    basemapSources.replaceChildren(...(selected.sources || []).map(([label, url]) => {
      const link = node("a", label);
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      return link;
    }));
    basemapSources.hidden = !basemapSources.childElementCount;
  }

  for (const [id, {label}] of Object.entries(coloring.styles)) {
    const button = node("button", label);
    button.type = "button";
    button.dataset.basemap = id;
    button.addEventListener("click", () => {
      const land = layerOptions.get("world-areas");
      if (basemap === id && land.checked) return;
      basemap = id;
      land.checked = true;
      map.fire("basemapchange");
      showBasemapLegend();
      saveSelection();
    });
    basemapOptions.append(button);
  }
  showBasemapLegend();

  const gfedViews = byId("gfed-views");
  const gfedStatus = byId("gfed-shortcut-status");
  let loadingGfed = false;
  let regionQueue = Promise.resolve();
  let regionQueueRevision = 0;
  map.on("comparisonclear", () => {
    regionQueueRevision += 1;
    regionQueue = Promise.resolve();
  });

  function addShortcutRegion(key, button) {
    const revision = regionQueueRevision;
    const lookup = regionPicker.resolve(key);
    regionQueue = regionQueue.then(async () => {
      const region = await lookup;
      if (revision !== regionQueueRevision) return;
      if (region) studyArea.addComparison(key, region);
      else byId("comparison-region-status").textContent = `${button.textContent} is unavailable. Select it again to retry.`;
    });
  }

  function zoomToRegion(bounds) {
    regionShortcuts.open = false;
    regionShortcutToggle.focus({preventScroll: true});
    fit(bounds, motion);
  }

  byId("continent-views").addEventListener("click", event => {
    const button = event.target.closest("button");
    const continent = button?.dataset.continent;
    if (!continent) return;
    if (regionsAddMode.checked) addShortcutRegion(`continent:${continent}`, button);
    else zoomToRegion(continentViews[continent]);
  });
  regionShortcuts.addEventListener("toggle", async () => {
    if (!regionShortcuts.open) regionsAddMode.checked = false;
    if (!regionShortcuts.open || gfedViews.childElementCount || loadingGfed) return;
    loadingGfed = true;
    gfedStatus.hidden = false;
    gfedStatus.textContent = "Loading GFED regions…";
    try {
      const {features} = await loadLayer(layers.find(layer => layer.id === regionLayers.gfed));
      for (const feature of features) {
        const {code, name, anchor, color} = feature.properties;
        const button = node("button", `${code} · ${name}`);
        button.type = "button";
        button.dataset.gfed = code;
        button.style.setProperty("--region-color", color);
        button.addEventListener("click", () => {
          if (regionsAddMode.checked) {
            addShortcutRegion(`gfed:${code}`, button);
            return;
          }
          const bounds = L.latLngBounds([]);
          const polygons = feature.geometry.type === "MultiPolygon" ? feature.geometry.coordinates : [feature.geometry.coordinates];
          const lon = anchor[1];
          for (const [x, y] of polygons.flatMap(rings => rings[0])) bounds.extend([y, L.Util.wrapNum(x, [lon - 180, lon + 180])]);
          if (!globe.active()) enableRegionLayer("gfed");
          zoomToRegion(bounds);
        });
        gfedViews.append(button);
      }
      gfedStatus.hidden = true;
    } catch (error) {
      gfedStatus.textContent = "GFED regions unavailable. Reopen Regions to retry.";
    } finally {
      loadingGfed = false;
    }
  });
  map.on("analysisboxchange", ({bounds}) => {
    if (bounds) analyzeBoundary("rectangle", studyArea.rectangle());
    else {
      replay.updateRegion();
      saveSelection();
    }
  });

  const finder = byId("station-finder");
  const finderForm = byId("station-search");
  const queryInput = byId("station-query");
  const finderResults = byId("finder-results");
  const finderStatus = byId("finder-status");
  const finderSummary = finder.querySelector("summary");
  let finderRevision = 0;
  const searchable = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

  function focusStation(network, code, reveal = false) {
    const marker = network.markers.get(code);
    if (!marker) return;
    if (globe.active()) return globe.focus(marker.getLatLng());
    const zoom = network.url ? (reveal ? map.getMaxZoom() : individualZoom) : stationZoom;
    const point = map.project(marker.getLatLng(), zoom);
    const center = map.unproject(point.add([0, map.getSize().y * 0.18]), zoom);
    map.setView(center, zoom, {animate: false});
    if (reveal && network.url && pointView === "clusters") {
      const parent = network.group.getVisibleParent(marker);
      if (parent && parent !== marker) parent.spiderfy();
    }
  }

  async function searchStations() {
    const revision = ++finderRevision;
    const query = searchable(queryInput.value.trim());
    finderResults.replaceChildren();
    finderStatus.textContent = "";
    if (!query) return;
    const tokens = query.split(/\s+/);
    const candidates = [...registry.values()];
    finderStatus.textContent = "Searching station indexes…";
    const results = await Promise.allSettled(candidates.map(loadIndex));
    if (revision !== finderRevision || !finder.open) return;

    const matches = [];
    results.forEach((result, index) => {
      if (result.status !== "fulfilled") return;
      const network = candidates[index];
      for (const [code, site] of Object.entries(result.value.stations)) {
        const id = searchable(code);
        const name = searchable(site.name);
        const location = searchable([site.country, site.program].filter(Boolean).join(" "));
        if (!tokens.every(token => `${id} ${name} ${location}`.includes(token))) continue;
        const rank = id === query ? 0 : id.startsWith(query) ? 1 : name.startsWith(query) ? 2 : 3;
        matches.push({network, code, site, rank});
      }
    });
    matches.sort((a, b) => a.rank - b.rank || a.code.localeCompare(b.code, "en", {numeric: true}));
    const partial = results.some(result => result.status === "rejected");
    finderStatus.textContent = matches.length
      ? [matches.length > 12 ? `Showing 12 of ${number.format(matches.length)} matches` : "", partial ? "Some station indexes are unavailable." : ""].filter(Boolean).join(" · ")
      : partial ? "No matches in the available indexes." : "No matching stations.";
    finderResults.replaceChildren(...matches.slice(0, 12).map(({network, code, site}) => {
      const item = node("li");
      const button = node("button");
      button.type = "button";
      button.append(node("strong", site.name === code ? code : `${code} · ${site.name}`),
                    node("small", [network.label, site.program, site.country].filter(Boolean).join(" · ")));
      button.addEventListener("click", async () => {
        finder.open = false;
        finderSummary.focus({preventScroll: true});
        await setNetworkVisible(network, true);
        if (network.visible) {
          selectStation(network, code);
          focusStation(network, code, true);
        }
      });
      item.append(button);
      return item;
    }));
  }

  finder.addEventListener("toggle", () => {
    if (!finder.open) {
      finderRevision += 1;
      return;
    }
    if (!finder.hasAttribute("data-hover-open")) queryInput.focus({preventScroll: true});
    searchStations();
  });
  queryInput.addEventListener("input", searchStations);

  async function chooseFirst(event) {
    event.preventDefault();
    if (!finderResults.firstElementChild && queryInput.value.trim()) await searchStations();
    if (finder.open) finderResults.querySelector("button")?.click();
  }

  finderForm.addEventListener("submit", chooseFirst);
  queryInput.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Enter") chooseFirst(event);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      finderResults.querySelector("button")?.focus();
    }
  });
  finder.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    finder.open = false;
    finderSummary.focus({preventScroll: true});
  });
  document.addEventListener("pointerdown", event => {
    if (finder.open && !finder.contains(event.target)) finder.open = false;
  });

  function toggleChart(open) {
    seriesBody.hidden = !open;
    toggleSeries.setAttribute("aria-expanded", String(open));
    toggleSeries.textContent = open ? "Hide chart" : "Show chart";
  }

  function variableChip(key) {
    const variable = selectedStation.network.data.variables[key];
    const label = node("label", null, "variable-chip");
    const ptr = variable.kind === "PTR ions";
    label.title = ptr ? `${variableLabel(variable)} · PTR ion` : variableLabel(variable);
    const input = node("input");
    input.type = "radio";
    input.name = "variable";
    input.value = key;
    input.setAttribute("aria-label", label.title);
    const code = variableSymbols[key] || variable.code;
    const caption = selectedStation.network.id === "ndep" ? `${code} · ${variable.kind}`
      : variable.kind === "Isotopic quantities" ? variable.name : ptr ? `PTR ${code}` : code;
    label.append(input, node("span", caption));
    return label;
  }

  function sameStation(left, right) {
    return Boolean(left && right && left.network === right.network && left.code === right.code);
  }

  function stationKey({network, code}) {
    return network.id === "noaa" ? code : `${network.id}:${code}`;
  }

  function linkedStation(key) {
    const [id, code] = key.includes(":") ? key.split(":", 2) : ["noaa", key];
    return {network: registry.get(id), code};
  }

  function selectionUrl() {
    const url = new URL(location.href);
    globe.writeUrl(url);
    if (basemap === coloring.default) url.searchParams.delete("basemap");
    else url.searchParams.set("basemap", basemap);
    if (pointView === "all") url.searchParams.set("points", pointView);
    else url.searchParams.delete("points");
    if (networkSelectionChanged || params.has("networks")) {
      const visible = [...registry.values()].filter(network => network.visible);
      if (visible.length === registry.size) url.searchParams.delete("networks");
      else url.searchParams.set("networks", visible.map(network => network.id).join(","));
    }
    if (selectedStation) url.searchParams.set("station", stationKey(selectedStation));
    else url.searchParams.delete("station");
    if (selectedStation && selectedVariable) url.searchParams.set("variable", selectedVariable);
    else url.searchParams.delete("variable");
    if (reference) url.searchParams.set("compare", stationKey(reference));
    else url.searchParams.delete("compare");
    if (selectedStation && chartMode) url.searchParams.set("chart", chartMode);
    else url.searchParams.delete("chart");
    if (selectedStation && periodSelect.value) url.searchParams.set("period", periodSelect.value);
    else url.searchParams.delete("period");
    if (url.searchParams.has("record") && matchingRows.length) url.searchParams.set("record", recordSelect.value);
    else if (!selectedStation) url.searchParams.delete("record");
    if (climateSelect.value) url.searchParams.set("indicator", climateSelect.value);
    else url.searchParams.delete("indicator");
    for (const [id, key] of [["A", "area"], ["B", "areaB"], ["rectangle", "box"]]) {
      const bounds = studyArea.value(id);
      if (bounds) url.searchParams.set(key, bounds);
      else url.searchParams.delete(key);
    }
    for (const id of ["A", "B"]) {
      const geometry = studyArea.regions().find(region => region.id === id)?.key;
      if (geometry) url.searchParams.set(`region${id}`, geometry);
      else url.searchParams.delete(`region${id}`);
    }
    url.searchParams.delete("compareRegion");
    for (const region of studyArea.comparisons()) url.searchParams.append("compareRegion", region.key);
    if (studyArea.active() === "B" || studyArea.active() === "A" && studyArea.regions().some(region => region.id === "B" && region.key)) {
      url.searchParams.set("focusArea", studyArea.active());
    }
    else url.searchParams.delete("focusArea");
    const picked = regionPicker.selection();
    if (picked) url.searchParams.set("picked", picked.key);
    else url.searchParams.delete("picked");
    const settings = replay.settings();
    for (const [key, name] of Object.entries(discoverParams)) {
      if (activeFrame && settings.discover?.[key]) url.searchParams.set(name, settings.discover[key]);
      else url.searchParams.delete(name);
    }
    if (activeFrame) {
      url.searchParams.set("metric", activeFrame.metric.id);
      url.searchParams.set("month", activeFrame.month);
      if (activeFrame.growth) url.searchParams.set("year", activeFrame.year);
      else url.searchParams.delete("year");
      if (activeFrame.baselineMonth) url.searchParams.set("baseline", activeFrame.baselineMonth);
      else url.searchParams.delete("baseline");
      if (replay.compact()) url.searchParams.set("colors", "compact");
      else url.searchParams.delete("colors");
      const {region, regionScope, pollutantView, speed, coverage, difference, meanPeriod} = settings;
      if (region) url.searchParams.set("region", region);
      else url.searchParams.delete("region");
      if (region === "pollutants" && pollutantView === "seasonal") url.searchParams.set("pollutantView", pollutantView);
      else url.searchParams.delete("pollutantView");
      if (region === "mean" && meanPeriod !== "monthly") url.searchParams.set("meanPeriod", meanPeriod);
      else url.searchParams.delete("meanPeriod");
      if (regionScope !== "auto") url.searchParams.set("scope", regionScope);
      else url.searchParams.delete("scope");
      if (speed !== "1") url.searchParams.set("speed", speed);
      else url.searchParams.delete("speed");
      if (coverage === "percent") url.searchParams.set("coverage", coverage);
      else url.searchParams.delete("coverage");
      if (region === "difference" && difference === "coverage") url.searchParams.set("difference", difference);
      else url.searchParams.delete("difference");
    } else {
      url.searchParams.delete("metric");
      url.searchParams.delete("month");
      url.searchParams.delete("year");
      url.searchParams.delete("baseline");
      url.searchParams.delete("colors");
      url.searchParams.delete("region");
      url.searchParams.delete("pollutantView");
      url.searchParams.delete("meanPeriod");
      url.searchParams.delete("scope");
      url.searchParams.delete("speed");
      url.searchParams.delete("coverage");
      url.searchParams.delete("difference");
    }
    return url;
  }

  function saveSelection() {
    if (location.protocol !== "file:" && selectionReady) history.replaceState(null, "", selectionUrl());
  }

  function getViewLink() {
    const url = selectionUrl();
    const {lat, lng} = map.getCenter();
    url.searchParams.set("view", [lat.toFixed(5), lng.toFixed(5), map.getZoom().toFixed(4)].join(","));
    url.searchParams.set("networks", [...registry.values()].filter(network => network.visible).map(network => network.id).join(","));
    url.searchParams.set("layers", [...layerOptions].filter(([, input]) => input.checked).map(([id]) => id).join(","));
    url.searchParams.delete("overlay");
    for (const [id, frame] of rasterFrames) {
      if (rasterControls.get(id).checked) url.searchParams.set(`frame-${id}`, frame.value);
      else url.searchParams.delete(`frame-${id}`);
    }
    if (matchingRows.length) url.searchParams.set("record", recordSelect.value);
    else url.searchParams.delete("record");
    return url.href;
  }
  window.observationChartViewLink = getViewLink;

  async function stationRecord(network, code, index = network.data) {
    const url = index.stations[code].url;
    if (!requests.has(url)) requests.set(url, fetchJSON(url).catch(error => {
      requests.delete(url);
      throw error;
    }));
    const data = await requests.get(url);
    return Array.isArray(data) ? {series: data, citations: []} : data[code];
  }

  function matchingReference(row) {
    if (!reference || sameStation(reference, selectedStation) || reference.network !== selectedStation.network) return;
    const matches = reference.rows.filter(other => other.variable === row.variable &&
      other.unit === row.unit && other.frequency === row.frequency && other.points.length);
    return matches.find(other => other.method === row.method && other.network === row.network) || matches[0];
  }

  function showComparison(row, other, refPoints) {
    compareToggle.textContent = reference ? "Clear comparison" : "Compare";
    compareToggle.title = reference ? "Remove the pinned station" : "Pin this station, then choose a second station";
    compareInfo.hidden = !reference;
    compareInfo.replaceChildren();
    if (!reference) return;
    if (sameStation(reference, selectedStation)) {
      compareInfo.textContent = `${reference.code} pinned · choose another station`;
    } else if (!other || !refPoints.length) {
      compareInfo.textContent = other
        ? `${reference.code} has no values in this period.`
        : `${reference.code} has no matching variable, unit and frequency in this station layer.`;
    } else {
      const current = node("span", selectedStation.code, "comparison-key");
      const pinned = node("span", reference.code, "comparison-key reference");
      current.title = `${row.network} · ${row.method}`;
      pinned.title = `${other.network} · ${other.method}`;
      compareInfo.append(current, pinned);
      if (row.method !== other.method) compareInfo.append(node("span", "Different measurement methods"));
    }
  }

  function downloadCsv(filename, headers, rows) {
    const cell = value => {
      const text = String(value ?? "");
      const safe = typeof value === "string" && /^[=+\-@\t\r\n]/.test(text) ? "'" + text : text;
      return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
    };
    const csv = [headers, ...rows].map(values => values.map(cell).join(",")).join("\r\n") + "\r\n";
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], {type: "text/csv;charset=utf-8"}));
    const link = node("a");
    link.href = url;
    link.download = filename.replace(/[^\w.-]/g, "-");
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }

  function stationColumns(station, row) {
    return [stationKey(station), station.network.data.stations[station.code].name, row.network, row.variable];
  }

  function exportTraces() {
    const growth = stationGrowthFrame();
    if (growth) {
      const {code} = selectedStation;
      const rates = growth.stationRates[code] || [];
      downloadCsv(`obshub-${stationKey(selectedStation)}-${growth.metric.variable}-growth.csv`,
        ["station_id", "variable", "year", "growth_rate", "unit", "observed_months", "growth_method"],
        rates.map(([year, value, months]) => [code, growth.metric.variable, year, value, growth.unit, months,
          "station_deseasonalized_january_to_january"]));
      return;
    }
    const filename = `obshub-${stationKey(selectedStation)}-${selectedVariable}`;
    const stationHeaders = ["station_id", "station_name", "network", "variable"];
    const sourceHeaders = ["source_url", "credit", "citations"];
    if (chartMode === "seasonal") {
      const rows = seasonalTraces.flatMap(({station, row, bins, citations}) => bins.map((bin, index) =>
        [...stationColumns(station, row), bin.month, bin.value, bin.low, bin.high, bin.count, bin.start, bin.end,
         row.unit, row.method, row.source, row.file, index === 0 ? citations.join(" | ") : ""]));
      downloadCsv(`${filename}-seasonal.csv`, [
        ...stationHeaders, "month", "mean", "min", "max", "sample_count", "first_month", "last_month",
        "unit", "method", ...sourceHeaders,
      ], rows);
      return;
    }
    if (chartMode === "distribution") {
      const rows = histogramTraces.flatMap(({station, row, points, bins, citations}) =>
        bins.map(({min, max, count}, index) => [
          ...stationColumns(station, row), min, max, count, points.length, row.unit, row.frequency,
          row.method, row.source, row.file, index === 0 ? citations.join(" | ") : "",
        ]));
      downloadCsv(`${filename}-distribution.csv`, [
        ...stationHeaders, "lower_edge", "upper_edge", "count", "sample_count", "unit",
        "frequency", "method", ...sourceHeaders,
      ], rows);
      return;
    }
    const timeline = window.observationChartTimeline(chart);
    const aggregated = Boolean(timeline?.resolution);
    const rows = visibleTraces.flatMap(({station, row, points, citations}, trace) =>
      (timeline ? timeline.rows.filter(point => Boolean(point.reference) === (trace === 1)) : points)
        .map((point, index) => [
          ...stationColumns(station, row), point.date, point.value, row.unit, timeline?.resolution || row.frequency,
          ...(aggregated ? [point.count] : []), row.method, row.source, row.file, index === 0 ? citations.join(" | ") : "",
        ]));
    downloadCsv(`${filename}.csv`, [
      ...stationHeaders, "date", "value", "unit", "frequency", ...(aggregated ? ["source_values"] : []), "method", ...sourceHeaders,
    ], rows);
  }

  function canSeasonal(row) {
    return row?.frequency === "Monthly" && row.points.length > 0 && row.points.length === row.values &&
      row.points.every(([date]) => typeof date === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(date));
  }

  function seasonalBins(points) {
    const months = new Map();
    for (const {date, value} of points) {
      const month = Number(date.slice(5));
      if (!months.has(month)) months.set(month, []);
      months.get(month).push({date, value});
    }
    return [...months].sort(([a], [b]) => a - b).map(([month, observations]) => {
      const values = observations.map(point => point.value);
      const dates = observations.map(point => point.date).sort();
      const count = values.length;
      return {month, count, value: values.reduce((sum, value) => sum + value, 0) / count,
        low: Math.min(...values), high: Math.max(...values), start: dates[0], end: dates[count - 1]};
    });
  }

  function renderSeasonal(row, variable) {
    let traces = visibleTraces;
    let sharedCount;
    const [current, pinned] = traces;
    if (pinned) {
      if (canSeasonal(pinned.row)) {
        const dates = new Set(pinned.points.map(point => point.date));
        const shared = new Set(current.points.map(point => point.date).filter(date => dates.has(date)));
        if (shared.size) {
          sharedCount = shared.size;
          traces = traces.map(trace => ({...trace, points: trace.points.filter(point => shared.has(point.date))}));
        } else {
          compareInfo.textContent = `${pinned.station.code} has no shared months in this period.`;
        }
      } else {
        compareInfo.textContent = `${pinned.station.code} has a sampled record for this variable.`;
      }
    }
    if (!sharedCount) traces = [current];
    seasonalTraces = traces.map(trace => ({...trace, bins: seasonalBins(trace.points)}));
    exportCsv.title = "Download the displayed seasonal statistics as CSV";
    window.renderObservationCharts(chart, {
      unit: row.unit,
      seasonal_title: `${variableLabel(variable)} seasonal cycle`,
      seasonal_traces: seasonalTraces.map(trace => ({label: trace.station.code, bins: trace.bins})),
      seasonal_note: [
        "Mean by calendar month",
        "Whiskers show min–max",
        sharedCount ? `${number.format(sharedCount)} shared months` : `${number.format(current.points.length)} observations`,
      ].join(" · "),
    });
  }

  function renderDistribution(row, variable) {
    const values = visibleTraces.flatMap(trace => trace.points.map(point => point.value));
    const minimum = Math.min(...values);
    const maximum = Math.max(...values);
    const count = minimum === maximum ? 1 : Math.min(12, Math.max(4, Math.ceil(Math.sqrt(values.length))));
    const spread = maximum === minimum ? Math.max(Math.abs(minimum) * 0.04, 0.000001) : maximum - minimum;
    const left = maximum === minimum ? minimum - spread / 2 : minimum;
    const edges = Array.from({length: count + 1}, (_, index) => left + spread * index / count);
    if (maximum !== minimum) edges[count] = maximum;
    histogramTraces = visibleTraces.map(({points, ...trace}) => {
      const bins = edges.slice(1).map((max, i) => ({min: edges[i], max, count: 0}));
      const sorted = points.map(point => point.value).sort((a, b) => a - b);
      for (const value of sorted) {
        const slot = bins.findIndex(bin => value < bin.max);
        bins[slot < 0 ? count - 1 : slot].count += 1;
      }
      const middle = Math.floor(sorted.length / 2);
      const median = (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
      return {...trace, points, bins, median};
    });
    const summary = histogramTraces.map(({station, points, median}) =>
      `${station.code} · ${number.format(points.length)} values · median ${replay.format(median)} ${row.unit}`).join(" / ");
    const sampled = histogramTraces.some(({row}) => row.values > row.points.length);
    exportCsv.title = "Download the displayed distribution as CSV";
    window.renderObservationCharts(chart, {
      unit: row.unit,
      histogram_title: `${variableLabel(variable)} distribution`,
      histogram_traces: histogramTraces.map(trace => ({label: trace.station.code, count: trace.points.length, bins: trace.bins})),
      histogram_note: `${sampled ? "Sampled records · " : ""}${summary}`,
    });
  }

  function renderChart() {
    window.renderObservationCharts(chart, null);
    visibleTraces = [];
    seasonalTraces = [];
    histogramTraces = [];
    exportCsv.hidden = true;
    exportCsv.disabled = false;
    const row = matchingRows[Number(recordSelect.value)];
    const growth = stationGrowthFrame();
    renderedStationGrowth = growth?.metric.id;
    if (growth) {
      const {code, network} = selectedStation;
      const rates = growth.stationRates[code] || [];
      for (const control of [byId("variable-picker"), byId("record-details"), seasonalToggle,
        distributionToggle, compareToggle, compareInfo, source]) control.hidden = true;
      byId("record-credit").textContent = "";
      byId("station-archive").href = `${network.archive}?${new URLSearchParams({station: code, variable: growth.metric.variable})}`;
      exportCsv.hidden = !rates.length;
      exportCsv.title = "Download annual station growth rates as CSV";
      status.textContent = rates.length ? growth.metric.method
        : `${growth.metric.label} has no fitted annual growth rates at this station.`;
      if (rates.length) window.renderObservationCharts(chart, {
        unit: growth.unit, period_label: "Year", zero_line: true, observation_label: "Observed month",
        series_title: `Annual growth rate · ${code} · ${growth.metric.label}`,
        series_note: "Change in the NOAA seasonally adjusted station trend from January 1 to January 1 of the next year.",
        series: rates.map(([date, value, count]) => ({date, value, count})),
        comparison_source: {collection: timeComparison, key: ["growth", network.id, code, growth.metric.id],
          label: `Annual growth · ${code} · ${growth.metric.label}`},
      });
      syncChartMonth();
      return;
    }
    if (!row) return;
    byId("variable-picker").hidden = byId("record-details").hidden = false;
    seasonalToggle.hidden = !canSeasonal(row);
    if (seasonalToggle.hidden && chartMode === "seasonal") {
      chartMode = "";
      saveSelection();
    }
    const seasonalMode = chartMode === "seasonal";
    seasonalToggle.textContent = seasonalMode ? "Time series" : "Seasonal";
    seasonalToggle.setAttribute("aria-pressed", String(seasonalMode));
    distributionToggle.hidden = true;
    compareToggle.hidden = false;
    const {network, code} = selectedStation;
    const variable = network.data.variables[selectedVariable];
    const archive = byId("station-archive");
    if (network.id === "noaa") {
      archive.href = `${network.archive}?${new URLSearchParams({station: code, variable: selectedVariable})}`;
    }
    source.href = row.source;
    source.title = [row.file, row.column].filter(Boolean).join(" · ");
    byId("record-credit").textContent = source.title;
    source.hidden = false;
    const end = (row.end || "").slice(0, 10);
    const years = Number(periodSelect.value);
    const cutoff = new Date(end);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - years);
    const pointsFor = record => record.points.map(([stamp, value]) => ({
      date: typeof stamp === "number" ? new Date(stamp * 1000).toISOString() : stamp,
      value,
    })).filter(point => Number.isFinite(point.value) && (!years || (Date.parse(point.date) > cutoff && point.date.slice(0, 10) <= end)));
    const points = pointsFor(row);
    const other = matchingReference(row);
    const refPoints = other ? pointsFor(other) : [];
    showComparison(row, other, refPoints);
    if (!points.length) {
      status.textContent = "No values in this period. The data source has the full record.";
      syncChartMonth();
      return;
    }
    visibleTraces.push({station: selectedStation, row, points, citations: stationCitations});
    if (refPoints.length) {
      visibleTraces.push({station: reference, row: other, points: refPoints, citations: reference.citations});
    }
    exportCsv.hidden = false;
    distributionToggle.hidden = false;
    distributionToggle.textContent = chartMode === "distribution" ? "Time series" : "Distribution";
    distributionToggle.setAttribute("aria-pressed", String(chartMode === "distribution"));
    status.textContent = "";
    if (seasonalMode) {
      renderSeasonal(row, variable);
      syncChartMonth();
      return;
    }
    if (chartMode === "distribution") {
      renderDistribution(row, variable);
      syncChartMonth();
      return;
    }
    exportCsv.title = "Download the displayed time series as CSV";
    const chartPoints = visibleTraces.flatMap((trace, index) => trace.points.map(point => ({
      ...point,
      reference: index === 1,
      label: `${trace.station.code} · ${trace.row.method}`,
    })));
    const sampleCount = visibleTraces.map(trace => {
      const shown = `${number.format(trace.points.length)} of ${number.format(trace.row.values)} values available in this record period`;
      return refPoints.length ? `${trace.station.code}: ${shown}` : shown;
    }).join(" · ");
    if (chartPoints.every(point => point.date === chartPoints[0].date)) {
      status.textContent = `${variableLabel(variable)} · ${row.frequency} · ${sampleCount}`;
      for (const trace of visibleTraces) {
        const values = trace.points.map(point => number.format(point.value)).join(", ");
        chart.append(node("p", `${trace.station.code} · ${trace.points[0].date} · ${values} ${row.unit}`));
      }
      syncChartMonth();
      return;
    }
    const filters = [{
      label: "Variables",
      value: selectedVariable,
      options: [...variableOptions.querySelectorAll("input")].map(input =>
        new Option(input.getAttribute("aria-label"), input.value)),
      change: (value, select) => {
        const focused = document.activeElement === select;
        selectVariable(value);
        const control = chart.querySelector('[data-chart-filter="Variables"]');
        if (!control) return;
        control.closest("details").open = true;
        if (focused) control.focus({preventScroll: true});
      },
    }];
    const metric = monthly.find(item => item.network === network.id && item.variable === selectedVariable && !item.reference_only &&
      (!item.program || item.program === row.network));
    if (metric) filters.push({
      label: "Region",
      value: "",
      options: [new Option("This station", ""), ...[...byId("region-scope").options]
        .filter(option => !["picked", "rectangle", "A", "B", "compare", "regions"].includes(option.value) || !option.disabled)
        .map(option => new Option(option.text, option.value))],
      change: value => {
        if (!value) return;
        showMapCharts(true);
        setSidebarVisible(true);
        replay.analyzeGeometry(value, metric.id, {history: true});
        byId("region-summary").focus();
      },
    });
    window.renderObservationCharts(chart, {
      unit: row.unit,
      raw_title: variableOptions.querySelector(":checked").getAttribute("aria-label"),
      raw_series: chartPoints,
      raw_resolution: {Hourly: "hour", Daily: "day", Monthly: "month", Annual: "year", Yearly: "year"}[row.frequency],
      raw_connect: row.frequency === "Monthly",
      raw_timeline: row.frequency === "Monthly",
      raw_period_label: row.frequency !== "Monthly" ? "Observation time (UTC)" : network.period_label || (network.id === "ndep" ? "Month" : "Month (UTC)"),
      raw_note: [network.id === "noaa" ? row.frequency : row.method, sampleCount,
        years ? `Through ${end}` : ""].filter(Boolean).join(" · "),
      onTimeSelection: timeline => { exportCsv.disabled = Boolean(timeline && !timeline.rows.length); },
      comparison_source: {collection: timeComparison, key: ["station", network.id, code, selectedVariable, recordSelect.value, years,
        refPoints.length ? reference.code : null], label: `${variableLabel(variable)} · ${code} · ${row.frequency}`,
        record: row.method, reference: refPoints.length ? `Reference ${reference.code} · ${other.method}` : undefined},
    }, [], filters);
    syncChartMonth();
  }

  function selectVariable(key, linkedRecord) {
    selectedVariable = key;
    const radio = variableOptions.querySelector(`input[value="${CSS.escape(key)}"]`);
    radio.checked = true;
    matchingRows = stationRows.filter(row => row.variable === selectedVariable);
    recordSelect.replaceChildren(...matchingRows.map((row, index) => new Option(
      [row.network, row.frequency, row.method, row.column].filter(Boolean).join(" · "), String(index),
    )));
    const monthly = matchingRows.findIndex(row => row.frequency === "Monthly" && row.points.length);
    const populated = matchingRows.findIndex(row => row.points.length);
    recordSelect.selectedIndex = matchingRows[linkedRecord] ? linkedRecord : Math.max(0, monthly >= 0 ? monthly : populated);
    saveSelection();
    renderChart();
  }

  function resetStationRecords() {
    stationRows = [];
    stationCitations = [];
    matchingRows = [];
    visibleTraces = [];
    seasonalTraces = [];
    histogramTraces = [];
  }

  function clearStation() {
    const previous = selectedStation;
    selectedStation = undefined;
    selectedVariable = undefined;
    stationRequest += 1;
    referenceRevision += 1;
    resetStationRecords();
    setReference(undefined);
    stationPanel.hidden = true;
    if (previous) markSelected(previous.network, previous.code);
  }

  async function selectStation(network, code, initial = false) {
    showMapCharts();
    replay.hideGlobalMean();
    stationPanel.hidden = false;
    toggleChart(true);
    if (selectedStation?.code === code && selectedStation.network === network && stationRows.length) return;
    const previous = selectedStation;
    selectedStation = {network, code};
    resetStationRecords();
    const site = network.data.stations[code];
    const {variables} = network.data;
    if (previous) markSelected(previous.network, previous.code);
    markSelected(network, code);
    mapTools.refresh();
    saveSelection();
    const name = site.name === code ? code : `${code} · ${site.name}`;
    byId("series-title").textContent = name;
    const coords = isMapped(site) ? `${site.lat.toFixed(2)}°, ${site.lon.toFixed(2)}°` : "Coordinates unavailable";
    byId("station-meta").textContent = [network.label, site.program, site.country, coords].filter(Boolean).join(" · ");
    const archive = byId("station-archive");
    archive.hidden = false;
    archive.href = network.id === "noaa" ? `${network.archive}?${new URLSearchParams({station: code})}` : network.archive;
    byId("variable-picker").hidden = true;
    byId("record-details").hidden = true;
    byId("record-details").open = false;
    byId("data-credit").hidden = true;
    byId("data-credit").open = false;
    compareToggle.hidden = compareInfo.hidden = exportCsv.hidden = seasonalToggle.hidden = distributionToggle.hidden = true;
    byId("current-month-value").hidden = true;
    status.textContent = "Loading station records…";
    source.hidden = true;
    window.renderObservationCharts(chart, null);
    const request = ++stationRequest;
    try {
      const {series: rows, citations} = await stationRecord(network, code);
      if (stationRequest !== request) return;
      stationCitations = citations;
      if (citations.length) {
        byId("citation-list").replaceChildren(...citations.map(citation => node("li", citation)));
        byId("data-credit").hidden = false;
      }
      const available = new Set(rows.map(row => row.variable));
      const localCommon = network.preferred.filter(key => available.delete(key));
      const sorted = [...available].sort((a, b) => {
        const left = variables[a];
        const right = variables[b];
        const byKind = Number(left.kind === "PTR ions") - Number(right.kind === "PTR ions");
        return byKind || left.code.localeCompare(right.code, "en", {numeric: true});
      });
      const keys = [...localCommon, ...sorted];
      if (!keys.length) {
        if (stationGrowthFrame()) renderChart();
        else status.textContent = "No variables are available for this station.";
        return;
      }
      const withValues = new Set(rows.filter(row => row.points.length).map(row => row.variable));
      const metric = replay.current();
      const desired = metric?.network === network.id && keys.includes(metric.variable) ? metric.variable : selectedVariable;
      const key = keys.includes(desired) ? desired : keys.find(key => withValues.has(key)) || keys[0];
      seriesBody.toggleAttribute("data-compact-controls", keys.length <= 2);
      variableOptions.replaceChildren(...keys.map(variableChip));
      byId("variable-legend").textContent = `Variables · ${number.format(keys.length)}`;
      byId("variable-picker").hidden = false;
      byId("record-details").hidden = false;
      stationRows = rows;
      const linkedRecord = params.get("record");
      const restoreRecord = initial && code === linkedStation(params.get("station") || "").code &&
        key === params.get("variable") && /^\d+$/.test(linkedRecord || "");
      selectVariable(key, restoreRecord ? Number(linkedRecord) : undefined);
      const chip = variableOptions.querySelector(":checked").getBoundingClientRect();
      const options = variableOptions.getBoundingClientRect();
      variableOptions.scrollTop += Math.max(0, chip.bottom - options.bottom);
    } catch (error) {
      if (stationRequest !== request) return;
      if (stationGrowthFrame()) {
        renderChart();
        return;
      }
      status.textContent = location.protocol === "file:"
        ? "Open this page through the Gallery web server to load map layers and station records."
        : "Station records could not be loaded. Select the station again or open its archive.";
    }
  }

  variableOptions.addEventListener("change", event => selectVariable(event.target.value));
  toggleSeries.addEventListener("click", () => toggleChart(seriesBody.hidden));
  recordSelect.addEventListener("change", () => {
    renderChart();
    saveSelection();
  });
  if (["1", "5", "10"].includes(params.get("period"))) periodSelect.value = params.get("period");
  periodSelect.addEventListener("change", () => {
    renderChart();
    saveSelection();
  });
  exportCsv.addEventListener("click", exportTraces);
  for (const [button, mode] of [[seasonalToggle, "seasonal"], [distributionToggle, "distribution"]]) {
    button.addEventListener("click", () => {
      chartMode = chartMode === mode ? "" : mode;
      renderChart();
      saveSelection();
    });
  }

  function setReference(next) {
    const previous = reference;
    reference = next;
    if (previous) markSelected(previous.network, previous.code);
    if (reference) markSelected(reference.network, reference.code);
    mapTools.refresh();
    saveSelection();
    if (matchingRows.length) renderChart();
  }

  compareToggle.addEventListener("click", () => {
    referenceRevision += 1;
    setReference(reference ? undefined : {...selectedStation, rows: stationRows, citations: stationCitations});
  });

  async function restoreReference() {
    const key = params.get("compare");
    if (!key || !params.get("station")) return;
    const {network, code} = linkedStation(key);
    const revision = referenceRevision;
    if (!network) return;
    try {
      const index = await loadIndex(network);
      if (!Object.hasOwn(index.stations, code)) return;
      const record = await stationRecord(network, code, index);
      if (referenceRevision === revision) {
        setReference({network, code, rows: record.series, citations: record.citations, site: index.stations[code]});
      }
    } catch (error) {
      if (referenceRevision === revision) saveSelection();
    }
  }

  globe = window.createObservationGlobe({
    params, fetchJSON, coastline: () => loadLayer(layers.find(layer => layer.id === "world-areas")),
    getFrame: () => activeFrame, fill: stationFill, pause: replay.pause,
    selected: record => sameStation(selectedStation, record),
    reference: record => sameStation(reference, record),
    label({network, marker, code}) {
      const value = activeFrame?.metric.network === network.id ? frameObservation(activeFrame, code) : "";
      return [marker.options.title, network.label, value].filter(Boolean).join(" · ");
    },
    select: ({network, code}) => selectStation(network, code),
    changed() {
      mapTools.refresh();
      replay.updateRegion();
      saveSelection();
    },
  });
  const mapTools = window.createObservationMapTools({
    map, globe, registry, motion, getViewLink, getFrame: () => activeFrame, focusStation, selectStation,
    downloadCsv, stationKey, frameObservation, scope: studyArea, networkOnMap,
    getSelections() {
      const selections = sameStation(selectedStation, reference) ? [selectedStation] : [selectedStation, reference];
      return selections.filter(Boolean).flatMap(selection => {
        const site = selection.network.data?.stations[selection.code] || selection.site;
        return site && isMapped(site) ? [{...selection, site}] : [];
      });
    },
  });
  const globeNetworks = byId("globe-networks");
  function showGlobeNetworks(open) {
    mapControls.hidden = globe.active() && !open;
    globeNetworks.setAttribute("aria-expanded", String(open));
  }
  globeNetworks.addEventListener("click", () => showGlobeNetworks(mapControls.hidden));
  document.addEventListener("pointerdown", event => {
    if (globe.active() && !mapControls.contains(event.target) && !globeNetworks.contains(event.target)) showGlobeNetworks(false);
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && globe.active() && !mapControls.hidden) {
      showGlobeNetworks(false);
      globeNetworks.focus();
    }
  });
  mapControls.addEventListener("click", event => {
    if (!globe.active()) return;
    if (event.target.closest(".network-name, #show-all-networks, #fit-selection, #fit-networks, #show-visible, #fullscreen-map")) {
      showGlobeNetworks(false);
    }
  });
  let flatCharts, flatSidebar;
  function setGlobe(enabled) {
    if (enabled === globe.active()) return;
    if (enabled) {
      flatCharts = !mapStage.hasAttribute("data-charts-hidden");
      flatSidebar = !sidebar.hidden;
      map.closePopup();
      if (studyArea.isDrawing()) byId("cancel-area").click();
      if (regionPicker.active()) byId("cancel-region-pick").click();
      if (!byId("measure-strip").hidden) byId("measure-done").click();
    }
    for (const menu of mapStage.querySelectorAll(".map-toolbar details")) menu.open = false;
    document.body.toggleAttribute("data-globe", enabled);
    byId("flat-view").setAttribute("aria-pressed", String(!enabled));
    byId("globe-view").setAttribute("aria-pressed", String(enabled));
    mapContainer.inert = enabled;
    globeNetworks.hidden = !enabled;
    setChartsVisible(!enabled && flatCharts);
    setSidebarVisible(!enabled && flatSidebar);
    globe.show(enabled);
    showGlobeNetworks(false);
    syncStationDots();
    mapTools.refresh();
    replay.updateRegion();
    saveSelection();
  }
  byId("globe-view").addEventListener("click", () => setGlobe(true));
  byId("flat-view").addEventListener("click", () => setGlobe(false));
  // Rectangle and boundary editing tools work in Leaflet coordinates.
  map.on("studyareastart regionpickstart measurestart", () => setGlobe(false));
  setPointView(pointView);
  if (params.get("projection") === "globe") setGlobe(true);
  const linkedView = linkedMap || (globe.active() && globe.linked);

  async function openInitialStation() {
    const {network: linkedNetwork, code: linkedCode} = linkedStation(params.get("station") || "");
    const linkedNetworks = params.has("networks") ? new Set(params.get("networks").split(",")) : undefined;
    for (const config of networks) {
      const network = registry.get(config.id);
      setNetworkVisible(network, linkedNetworks ? linkedNetworks.has(network.id) : config.visible || Boolean(linkedCode && network === linkedNetwork));
    }
    if (linkedCode && linkedNetwork) {
      const index = await loadIndex(linkedNetwork).catch(() => null);
      if (!selectedStation && index && Object.hasOwn(index.stations, linkedCode)) {
        linkedNetwork.data ||= index;
        selectStation(linkedNetwork, linkedCode, true);
        if (!linkedView && !studyArea.isFixed() && linkedNetwork.visible) focusStation(linkedNetwork, linkedCode);
      }
    }
    if (!linkedView && studyArea.isFixed()) studyArea.fit();
  }
  const restoredAreas = Promise.all(["A", "B"].map(id => regionPicker.resolve(params.get(`region${id}`)))).then(geometries => {
    geometries.forEach((geometry, index) => {
      if (geometry) studyArea.assign(index === 0 ? "A" : "B", geometry);
    });
    if (params.get("focusArea") === "A" && geometries[0]) studyArea.assign("A", geometries[0]);
  });
  const comparisonKeys = params.getAll("compareRegion");
  const restoredComparisons = Promise.all(comparisonKeys.map(key => regionPicker.resolve(key))).then(geometries => {
    comparisonKeys.forEach((key, index) => studyArea.addComparison(key, geometries[index]));
  });
  Promise.all([openInitialStation(), regionPicker.restore(params.get("picked")), restoredAreas, restoredComparisons]).then(() => {
    selectionReady = true;
    if (networkSelectionChanged) {
      saveSelection();
      return;
    }
    const initialMetric = monthly.find(metric => metric.id === params.get("metric"));
    const scoped = registry.get(params.get("networks")) || registry.get(initialMetric?.network);
    if (scoped && !selectedStation && !linkedView && !studyArea.isFixed() && !regionPicker.selection() && !studyArea.rectangle()) {
      focusDataset(scoped, initialMetric?.network === scoped.id ? initialMetric.program : undefined);
    }
    replay.restoreGeometry();
    if (initialMetric) {
      const id = initialMetric.id;
      const compact = params.get("colors") === "compact";
      const {region, regionScope} = replay.settings();
      const annualYear = params.get("year");
      const useAnnualYear = region === "growth" || (!region && initialMetric.network === "noaa");
      const month = /^\d{4}$/.test(annualYear || "") && useAnnualYear ? `${annualYear}-01` : params.get("month");
      if (!selectedStation && !compact && !region && initialMetric.network === "noaa") {
        replay.showGlobalGrowth(id, month);
      } else if (!selectedStation && !compact && (!region || region === "mean" && regionScope === "global")) {
        replay.showGlobalMean(id, month, params.get("baseline"));
      } else {
        replay.open(id, month, Boolean(selectedStation || linkedView), params.get("baseline"), compact);
      }
    } else if (studyArea.comparisons().length) {
      replay.compareRegions();
    } else if (studyArea.regions().length === 2 && params.has("regionA") && params.has("regionB")) {
      replay.compareAreas("history");
    } else if (regionPicker.selection()) {
      analyzeBoundary("picked", regionPicker.selection());
    } else if (studyArea.rectangle()) {
      analyzeBoundary("rectangle", studyArea.rectangle());
    } else if (!selectedStation) {
      if (scoped?.id === "noaa") replay.showGlobalGrowth();
      else replay.showGlobalMean();
    }
    if (climateIndicators.has(params.get("indicator"))) {
      climateSelect.value = params.get("indicator");
      selectClimateIndicator();
    }
    saveSelection();
  });
  restoreReference();
})();
