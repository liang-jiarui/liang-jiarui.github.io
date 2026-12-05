(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const {stations, variables, layers, layer_source: layerSource} = JSON.parse(byId("map-data").textContent);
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
  const stationEntries = Object.entries(stations).sort(([a], [b]) => a.localeCompare(b));
  const isMapped = site => Number.isFinite(site.lat) && Number.isFinite(site.lon);
  const variableLabel = ({name, code}) => name.toLowerCase() === code.toLowerCase() ? name : `${name} (${code})`;
  const commonVariables = ["ch4", "co2", "n2o", "sf6", "o3", "co", "h2", "no2", "so2"];
  const variableSymbols = {ch4: "CH₄", co2: "CO₂", n2o: "N₂O", sf6: "SF₆", o3: "O₃", h2: "H₂", no2: "NO₂", so2: "SO₂"};
  const requests = new Map();
  let selectedStation;
  let selectedVariable = params.get("variable");
  let stationRequest;
  let stationRows = [];
  let matchingRows = [];

  function node(tag, label, className) {
    const element = document.createElement(tag);
    if (label) element.textContent = label;
    if (className) element.className = className;
    return element;
  }

  async function fetchJSON(url, signal) {
    const response = await fetch(url, {signal});
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  }

  const world = [[-90, -180], [90, 180]];
  const china = [[3, 72], [55, 136]];
  const motion = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stationZoom = 3;
  const map = L.map("map", {
    crs: L.CRS.EPSG4326, maxBounds: [[-100, -200], [100, 200]], maxBoundsViscosity: 0.85,
    minZoom: -2, maxZoom: 7, zoomSnap: 0, zoomDelta: 0.75, zoomControl: false,
    scrollWheelZoom: false,
    doubleClickZoom: true, touchZoom: true, bounceAtZoomLimits: false,
    inertia: motion, inertiaMaxSpeed: 1400, zoomAnimation: motion,
  });
  L.control.zoom({position: "topright"}).addTo(map);
  L.control.scale({position: "bottomright", imperial: false}).addTo(map);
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
    pane.style.pointerEvents = "none";
    const label = node("label");
    const control = node("input");
    control.type = "checkbox";
    control.checked = layer.visible;
    label.append(control, document.createTextNode(layer.label));
    byId("layer-options").append(label);

    let request;
    let overlay;
    async function update() {
      try {
        if (!control.checked) {
          if (overlay) overlay.remove();
          return;
        }
        request ||= fetchJSON(layer.url);
        const data = await request;
        if (!control.checked) return;
        overlay ||= L.geoJSON(data, {
          pane: layer.id,
          interactive: false,
          renderer: L.canvas({pane: layer.id, padding: 0.3}),
          style: feature => ({...layer.style, dashArray: feature.properties.boundary_type === "争议" ? "4 4" : null}),
        });
        overlay.addTo(map);
        layerErrors.delete(layer.label);
      } catch (error) {
        request = undefined;
        control.checked = false;
        layerErrors.add(layer.label);
      } finally {
        byId("layer-status").textContent = layerErrors.size ? `Unavailable: ${[...layerErrors].join(", ")}` : "";
      }
    }

    control.addEventListener("change", update);
    update();
  });

  const markerIcon = L.divIcon({className: "station-marker", iconSize: [28, 28]});
  const markers = new Map();
  for (const [code, station] of stationEntries) {
    if (!isMapped(station)) continue;
    const label = `${code} · ${station.name}`;
    const marker = L.marker([station.lat, station.lon], {icon: markerIcon, title: label});
    marker.bindTooltip(node("span", label), {direction: "top", offset: [0, -10]});
    marker.on("add", () => markSelected(code));
    marker.on("click", () => selectStation(code));
    markers.set(code, marker);
    marker.addTo(map);
  }

  function markSelected(code) {
    const active = selectedStation === code;
    const marker = markers.get(code);
    marker?.setZIndexOffset(active ? 1000 : 0);
    const icon = marker?.getElement();
    if (icon) {
      icon.classList.toggle("selected", active);
      icon.setAttribute("aria-pressed", String(active));
    }
  }

  function toggleChart(open) {
    seriesBody.hidden = !open;
    toggleSeries.setAttribute("aria-expanded", String(open));
    toggleSeries.textContent = open ? "Hide chart" : "Show chart";
  }

  function variableChip(key) {
    const variable = variables[key];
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
    url.searchParams.set("station", selectedStation);
    if (selectedVariable) url.searchParams.set("variable", selectedVariable);
    else url.searchParams.delete("variable");
    history.replaceState(null, "", url);
  }

  function renderChart() {
    window.renderObservationCharts(chart, null);
    const row = matchingRows[Number(recordSelect.value)];
    if (!row) return;
    const archive = byId("station-archive");
    archive.href = `../noaa-stations/index.html?${new URLSearchParams({station: selectedStation, variable: selectedVariable})}`;
    source.href = row.source;
    source.title = [row.file, row.column].filter(Boolean).join(" · ");
    source.hidden = false;
    const end = (row.end || "").slice(0, 10);
    const cutoff = new Date(end);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - Number(periodSelect.value));
    const points = row.points.map(([stamp, value]) => ({
      date: typeof stamp === "number" ? new Date(stamp * 1000).toISOString() : stamp,
      value,
    })).filter(point => !periodSelect.value || new Date(point.date) > cutoff);
    if (!points.length) {
      status.textContent = "No preview values in this period. The NOAA link opens the source record.";
      return;
    }
    const sampleCount = `${number.format(points.length)} of ${number.format(row.values)} values shown`;
    status.textContent = "";
    if (points.every(point => point.date === points[0].date)) {
      status.textContent = `${variableLabel(variables[selectedVariable])} · ${row.frequency} · ${sampleCount}`;
      chart.append(node("p", `${points[0].date} · ${points.map(point => number.format(point.value)).join(", ")} ${row.unit}`));
      return;
    }
    window.renderObservationCharts(chart, {
      unit: row.unit,
      raw_title: variableOptions.querySelector(":checked").getAttribute("aria-label"),
      raw_series: points,
      raw_period_label: row.frequency === "Monthly" ? "Month (UTC)" : "Observation time (UTC)",
      raw_note: [row.frequency, sampleCount, periodSelect.value ? `Through ${end} UTC` : "NOAA archive preview"].join(" · "),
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

  async function selectStation(code) {
    toggleChart(true);
    if (selectedStation === code && stationRows.length) return;
    const previous = selectedStation;
    selectedStation = code;
    stationRows = [];
    const site = stations[code];
    if (previous) markSelected(previous);
    markSelected(code);
    saveSelection();
    const name = site.name === code ? code : `${code} · ${site.name}`;
    byId("series-title").textContent = name;
    const coords = isMapped(site) ? `${site.lat.toFixed(2)}°, ${site.lon.toFixed(2)}°` : "Coordinates unavailable";
    byId("station-meta").textContent = [site.country, coords].filter(Boolean).join(" · ");
    const archive = byId("station-archive");
    archive.hidden = false;
    archive.href = `../noaa-stations/index.html?${new URLSearchParams({station: code})}`;
    byId("variable-picker").hidden = true;
    byId("record-details").hidden = true;
    byId("record-details").open = false;
    status.textContent = "Loading station records…";
    source.hidden = true;
    window.renderObservationCharts(chart, null);
    stationRequest?.abort();
    const request = new AbortController();
    stationRequest = request;
    try {
      const rows = requests.get(code) ?? await fetchJSON(site.url, request.signal);
      if (request.signal.aborted) return;
      requests.set(code, rows);
      const available = new Set(rows.map(row => row.variable));
      const localCommon = commonVariables.filter(key => available.delete(key));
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
      if (request.signal.aborted) return;
      status.textContent = location.protocol === "file:"
        ? "Open this page through the Gallery web server to load map layers and station records."
        : "Station records could not be loaded. Select the station again or open its archive.";
    }
  }

  variableOptions.addEventListener("change", event => selectVariable(event.target.value));
  toggleSeries.addEventListener("click", () => toggleChart(seriesBody.hidden));
  recordSelect.addEventListener("change", renderChart);
  periodSelect.addEventListener("change", renderChart);
  const linkedStation = params.get("station");
  const initial = [linkedStation, "WLG", stationEntries[0][0]].find(code => Object.hasOwn(stations, code));
  selectStation(initial);
  if (linkedStation === initial && markers.has(initial)) {
    const point = map.project(markers.get(initial).getLatLng(), stationZoom);
    const center = map.unproject(point.add([0, map.getSize().y * 0.18]), stationZoom);
    map.setView(center, stationZoom, {animate: false});
  }
})();
