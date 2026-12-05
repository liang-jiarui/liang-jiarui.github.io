(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const {stations, variables, layers, networks, layer_source: layerSource} = JSON.parse(byId("map-data").textContent);
  const params = new URLSearchParams(location.search);
  const variableOptions = byId("variable-options");
  const recordSelect = byId("record");
  const periodSelect = byId("period");
  const seriesBody = byId("series-body");
  const toggleSeries = byId("toggle-series");
  const status = byId("series-status");
  const source = byId("record-source");
  const chart = byId("chart");
  const number = new Intl.NumberFormat("en");
  const isMapped = site => Number.isFinite(site.lat) && Number.isFinite(site.lon);
  const variableLabel = ({name, code}) => name.toLowerCase() === code.toLowerCase() ? name : `${name} (${code})`;
  const variableSymbols = {ch4: "CH₄", co2: "CO₂", n2o: "N₂O", sf6: "SF₆", o3: "O₃", h2: "H₂", no2: "NO₂", so2: "SO₂"};
  const requests = new Map();
  let selectedStation;
  let selectedVariable = params.get("variable");
  let stationRequest = 0;
  let stationRows = [];
  let matchingRows = [];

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
  const motion = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stationZoom = 3;
  const map = L.map("map", {
    crs: L.CRS.EPSG4326, maxBounds: [[-120, -215], [120, 215]], maxBoundsViscosity: 0.45,
    minZoom: -2, maxZoom: 7, zoomSnap: 0, zoomDelta: 0.75, zoomControl: false,
    scrollWheelZoom: false,
    doubleClickZoom: true, touchZoom: true, bounceAtZoomLimits: false,
    inertia: motion, inertiaDeceleration: 2800, inertiaMaxSpeed: 1800, easeLinearity: 0.22, zoomAnimation: motion,
  });
  L.control.zoom({position: "topright"}).addTo(map);
  L.control.scale({position: "bottomright", imperial: false, updateWhenIdle: true}).addTo(map);
  new ResizeObserver(() => map.invalidateSize({debounceMoveend: true})).observe(map.getContainer());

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
      const change = Math.max(-2, Math.min(2, wheelPixels / 150));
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
    wheelPixels += delta;
    wheelPoint = map.mouseEventToContainerPoint(event);
    scheduleWheelZoom();
  }, {passive: false});

  function fit(bounds, animate) {
    map.fitBounds(bounds, {padding: [16, 16], animate});
  }

  fit(world, false);
  byId("world-view").addEventListener("click", () => fit(world, motion));
  byId("china-view").addEventListener("click", () => fit(china, motion));
  byId("layer-source").textContent = layerSource;

  const layerErrors = new Set();
  layers.forEach((layer, index) => {
    const pane = map.createPane(layer.id);
    pane.style.zIndex = String(210 + index);
    pane.classList.add("basemap-pane");
    const label = node("label");
    const control = node("input");
    control.type = "checkbox";
    control.checked = layer.visible;
    label.append(control, document.createTextNode(layer.label));
    byId("layer-options").append(label);

    const overview = L.imageOverlay(layer.overview, layer.bounds, {pane: layer.id, alt: ""});
    let detailRequest;
    let renderer;
    let overlay;
    const detailZoom = 4;

    function removeDetail() {
      overlay?.remove();
      renderer?.remove();
      if (overview.getElement()) overview.getElement().hidden = false;
    }

    async function update() {
      try {
        if (!control.checked) {
          removeDetail();
          overview.remove();
          return;
        }
        overview.addTo(map);
        if (map.getZoom() < detailZoom) {
          removeDetail();
          return;
        }
        detailRequest ||= fetchJSON(layer.url);
        const data = await detailRequest;
        if (!control.checked || map.getZoom() < detailZoom) return;
        renderer ||= L.canvas({pane: layer.id, padding: 0.16});
        overlay ||= L.geoJSON(data, {
          pane: layer.id,
          interactive: false,
          renderer,
          style: feature => ({...layer.style, dashArray: feature.properties.boundary_type === "争议" ? "4 4" : null}),
        });
        renderer.addTo(map);
        overlay.addTo(map);
        overview.getElement().hidden = true;
        layerErrors.delete(layer.label);
      } catch (error) {
        detailRequest = undefined;
        layerErrors.add(layer.label);
      } finally {
        byId("layer-status").textContent = layerErrors.size ? `Detail unavailable: ${[...layerErrors].join(", ")}` : "";
      }
    }

    control.addEventListener("change", update);
    map.on("zoomend", update);
    update();
  });

  const markerIcon = L.divIcon({className: "station-marker", iconSize: [28, 28]});
  const registry = new Map();
  function markSelected(network, code) {
    const active = selectedStation?.code === code && selectedStation.network === network;
    const marker = network.markers.get(code);
    marker?.setZIndexOffset(active ? 1000 : 0);
    const icon = marker?.getElement();
    if (icon) {
      icon.style.setProperty("--network-color", network.color);
      icon.classList.toggle("selected", active);
      icon.setAttribute("aria-pressed", String(active));
    }
  }

  function clusterIcon(cluster, network) {
    const count = cluster.getChildCount();
    const size = count > 99 ? 39 : 32;
    const badge = node("span", number.format(count), "station-cluster");
    badge.style.setProperty("--network-color", network.color);
    badge.style.width = badge.style.height = `${size}px`;
    badge.title = `${count} ${network.label} stations`;
    return L.divIcon({html: badge, className: "", iconSize: [size, size]});
  }

  async function loadNetwork(network) {
    network.data = network.url ? await fetchJSON(network.url) : {stations, variables};
    network.group = network.url ? L.markerClusterGroup({
      maxClusterRadius: 42, showCoverageOnHover: false, animate: false,
      iconCreateFunction: cluster => clusterIcon(cluster, network),
    }) : L.layerGroup();
    for (const [code, station] of Object.entries(network.data.stations)) {
      if (!isMapped(station)) continue;
      const label = `${code} · ${station.name}`;
      const marker = L.marker([station.lat, station.lon], {icon: markerIcon, title: label});
      marker.bindTooltip(node("span", label), {direction: "top", offset: [0, -10]});
      marker.on("add", () => markSelected(network, code));
      marker.on("click", () => selectStation(network, code));
      network.markers.set(code, marker);
    }
    if (network.url) network.group.addLayers([...network.markers.values()]);
    else for (const marker of network.markers.values()) network.group.addLayer(marker);
  }

  const networkStatus = byId("network-status");
  async function setNetworkVisible(network, visible) {
    network.visible = visible;
    network.button.setAttribute("aria-pressed", String(visible));
    if (!visible) {
      network.group?.remove();
      return;
    }
    try {
      if (!network.request) {
        networkStatus.textContent = `Loading ${network.label}…`;
        network.request = loadNetwork(network);
      }
      await network.request;
      if (network.visible) network.group.addTo(map);
      if (networkStatus.textContent === `Loading ${network.label}…`) networkStatus.textContent = "";
    } catch (error) {
      network.request = undefined;
      network.visible = false;
      network.button.setAttribute("aria-pressed", "false");
      networkStatus.textContent = `Could not load ${network.label}. Select it to retry.`;
    }
  }

  for (const config of networks) {
    const button = node("button", config.label);
    button.type = "button";
    button.style.setProperty("--network-color", config.color);
    button.setAttribute("aria-pressed", "false");
    const network = {...config, button, markers: new Map()};
    button.addEventListener("click", async () => {
      await setNetworkVisible(network, !network.visible);
      if (network.visible && network.extent === "china" && map.getZoom() < 2) fit(china, motion);
    });
    byId("network-switch").append(button);
    registry.set(network.id, network);
  }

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
    const caption = variable.kind === "Isotopic quantities" ? variable.name : ptr ? `PTR ${code}` : code;
    label.append(input, node("span", caption));
    return label;
  }

  function saveSelection() {
    if (location.protocol === "file:") return;
    const url = new URL(location.href);
    const {network, code} = selectedStation;
    url.searchParams.set("station", network.id === "noaa" ? code : `${network.id}:${code}`);
    if (selectedVariable) url.searchParams.set("variable", selectedVariable);
    else url.searchParams.delete("variable");
    history.replaceState(null, "", url);
  }

  function renderChart() {
    window.renderObservationCharts(chart, null);
    const row = matchingRows[Number(recordSelect.value)];
    if (!row) return;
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
    const cutoff = new Date(end);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - Number(periodSelect.value));
    const points = row.points.map(([stamp, value]) => ({
      date: typeof stamp === "number" ? new Date(stamp * 1000).toISOString() : stamp,
      value,
    })).filter(point => !periodSelect.value || new Date(point.date) > cutoff);
    if (!points.length) {
      status.textContent = "No values in this period. The data source has the full record.";
      return;
    }
    const sampleCount = `${number.format(points.length)} of ${number.format(row.values)} values shown`;
    status.textContent = "";
    if (points.every(point => point.date === points[0].date)) {
      status.textContent = `${variableLabel(variable)} · ${row.frequency} · ${sampleCount}`;
      chart.append(node("p", `${points[0].date} · ${points.map(point => number.format(point.value)).join(", ")} ${row.unit}`));
      return;
    }
    window.renderObservationCharts(chart, {
      unit: row.unit,
      raw_title: variableOptions.querySelector(":checked").getAttribute("aria-label"),
      raw_series: points,
      raw_period_label: row.frequency !== "Monthly" ? "Observation time (UTC)" : network.id === "ndep" ? "Month" : "Month (UTC)",
      raw_note: [network.id === "noaa" ? row.frequency : row.method, sampleCount,
        periodSelect.value ? `Through ${end} UTC` : ""].filter(Boolean).join(" · "),
    });
  }

  function selectVariable(key) {
    selectedVariable = key;
    const radio = variableOptions.querySelector(`input[value="${CSS.escape(key)}"]`);
    radio.checked = true;
    matchingRows = stationRows.filter(row => row.variable === selectedVariable);
    recordSelect.replaceChildren(...matchingRows.map((row, index) => new Option(
      [row.network, row.frequency, row.method, row.column].filter(Boolean).join(" · "), String(index),
    )));
    const monthly = matchingRows.findIndex(row => row.frequency === "Monthly" && row.points.length);
    const populated = matchingRows.findIndex(row => row.points.length);
    recordSelect.selectedIndex = Math.max(0, monthly >= 0 ? monthly : populated);
    saveSelection();
    renderChart();
  }

  async function selectStation(network, code) {
    toggleChart(true);
    if (selectedStation?.code === code && selectedStation.network === network && stationRows.length) return;
    const previous = selectedStation;
    selectedStation = {network, code};
    stationRows = [];
    const site = network.data.stations[code];
    const {variables} = network.data;
    if (previous) markSelected(previous.network, previous.code);
    markSelected(network, code);
    saveSelection();
    const name = site.name === code ? code : `${code} · ${site.name}`;
    byId("series-title").textContent = name;
    const coords = isMapped(site) ? `${site.lat.toFixed(2)}°, ${site.lon.toFixed(2)}°` : "Coordinates unavailable";
    byId("station-meta").textContent = [network.label, site.country, coords].filter(Boolean).join(" · ");
    const archive = byId("station-archive");
    archive.hidden = false;
    archive.href = network.id === "noaa" ? `${network.archive}?${new URLSearchParams({station: code})}` : network.archive;
    byId("variable-picker").hidden = true;
    byId("record-details").hidden = true;
    byId("record-details").open = false;
    byId("data-credit").hidden = true;
    byId("data-credit").open = false;
    status.textContent = "Loading station records…";
    source.hidden = true;
    window.renderObservationCharts(chart, null);
    const request = ++stationRequest;
    try {
      if (!requests.has(site.url)) requests.set(site.url, fetchJSON(site.url));
      const data = await requests.get(site.url);
      if (stationRequest !== request) return;
      const rows = Array.isArray(data) ? data : data[code].series;
      const citations = Array.isArray(data) ? [] : data[code].citations;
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
        status.textContent = "No variables are available for this station.";
        return;
      }
      const withValues = new Set(rows.filter(row => row.points.length).map(row => row.variable));
      const key = keys.includes(selectedVariable) ? selectedVariable : keys.find(key => withValues.has(key)) || keys[0];
      variableOptions.replaceChildren(...keys.map(variableChip));
      byId("variable-legend").textContent = `Variables · ${number.format(keys.length)}`;
      byId("variable-picker").hidden = false;
      byId("record-details").hidden = false;
      stationRows = rows;
      selectVariable(key);
      const chip = variableOptions.querySelector(":checked").getBoundingClientRect();
      const options = variableOptions.getBoundingClientRect();
      variableOptions.scrollTop += Math.max(0, chip.bottom - options.bottom);
    } catch (error) {
      requests.delete(site.url);
      if (stationRequest !== request) return;
      status.textContent = location.protocol === "file:"
        ? "Open this page through the Gallery web server to load map layers and station records."
        : "Station records could not be loaded. Select the station again or open its archive.";
    }
  }

  variableOptions.addEventListener("change", event => selectVariable(event.target.value));
  toggleSeries.addEventListener("click", () => toggleChart(seriesBody.hidden));
  recordSelect.addEventListener("change", renderChart);
  periodSelect.addEventListener("change", renderChart);
  async function openInitialStation() {
    const link = params.get("station") || "";
    const [id, linkedCode] = link.includes(":") ? link.split(":") : ["noaa", link];
    let initial = registry.get(id) || registry.get("noaa");
    const visible = [...registry.values()].filter(network => network.visible || network === initial);
    await Promise.all(visible.map(network => setNetworkVisible(network, true)));
    if (selectedStation) return;
    if (!initial.visible) initial = registry.get("noaa");
    const code = [linkedCode, initial.example || "WLG", Object.keys(initial.data.stations)[0]]
      .find(value => Object.hasOwn(initial.data.stations, value));
    selectStation(initial, code);
    if (linkedCode === code && initial.markers.has(code)) {
      const zoom = initial.url ? 5 : stationZoom;
      const point = map.project(initial.markers.get(code).getLatLng(), zoom);
      const center = map.unproject(point.add([0, map.getSize().y * 0.18]), zoom);
      map.setView(center, zoom, {animate: false});
    }
  }
  openInitialStation();
})();
