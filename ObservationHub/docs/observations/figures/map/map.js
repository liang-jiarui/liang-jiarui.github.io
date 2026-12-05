(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const {stations, variables, layers, layer_source: layerSource} = JSON.parse(byId("map-data").textContent);
  const params = new URLSearchParams(location.search);
  const variableSelect = byId("variable");
  const recordSelect = byId("record");
  const periodSelect = byId("period");
  const stationList = byId("station-list");
  const status = byId("series-status");
  const source = byId("record-source");
  const chart = byId("chart");
  const number = new Intl.NumberFormat("en");
  const stationEntries = Object.entries(stations).sort(([a], [b]) => a.localeCompare(b));
  const isMapped = site => Number.isFinite(site.lat) && Number.isFinite(site.lon);
  const variableLabel = ({name, code}) => name.toLowerCase() === code.toLowerCase() ? name : `${name} (${code})`;
  const defaultVariables = ["ch4", "co2"];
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
  L.control.zoom({position: "bottomright"}).addTo(map);
  L.control.scale({imperial: false}).addTo(map);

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
    stationList.querySelector(`[data-station="${CSS.escape(code)}"]`)?.setAttribute("aria-pressed", String(active));
  }

  function stationButton(code, station) {
    const li = node("li");
    const button = node("button");
    button.type = "button";
    button.dataset.station = code;
    button.setAttribute("aria-pressed", String(selectedStation === code));
    const name = node("span", station.name, "station-name");
    if (station.country) name.append(node("small", station.country));
    button.append(node("span", code, "station-code"), name);
    button.addEventListener("click", () => {
      selectStation(code);
      const marker = markers.get(code);
      if (marker) {
        map.setView(marker.getLatLng(), Math.max(map.getZoom(), stationZoom), {animate: motion});
      }
    });
    li.append(button);
    return li;
  }

  const programSelect = byId("program");
  const programs = [...new Set(stationEntries.flatMap(([, station]) => station.programs))].sort();
  programSelect.append(...programs.map(program => new Option(`NOAA ${program}`, program)));

  function filterStations() {
    const words = byId("station-search").value.trim().toLowerCase().split(/\s+/);
    const program = programSelect.value;
    const matches = [];
    let mapped = 0;
    for (const [code, station] of stationEntries) {
      const text = `${code} ${station.name} ${station.country || ""}`.toLowerCase();
      const match = words.every(word => text.includes(word)) && (!program || station.programs.includes(program));
      const marker = markers.get(code);
      if (match) {
        matches.push(stationButton(code, station));
        if (marker) {
          marker.addTo(map);
          mapped += 1;
        }
      } else {
        marker?.remove();
      }
    }
    stationList.replaceChildren(...matches);
    byId("station-count").textContent = matches.length ? `${matches.length} stations · ${mapped} mapped` : "No matching stations.";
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
    source.replaceChildren();
    const row = matchingRows[Number(recordSelect.value)];
    if (!row) return;
    const archive = byId("station-archive");
    archive.href = `../noaa-stations/index.html?${new URLSearchParams({station: selectedStation, variable: selectedVariable})}`;
    const link = node("a", "NOAA source record");
    link.href = row.source;
    source.append(link, node("span", `${row.file}${row.column ? ` · ${row.column}` : ""}`));
    const end = (row.end || "").slice(0, 10);
    const cutoff = new Date(end);
    cutoff.setUTCFullYear(cutoff.getUTCFullYear() - Number(periodSelect.value));
    const points = row.points.map(([stamp, value]) => ({
      date: typeof stamp === "number" ? new Date(stamp * 1000).toISOString() : stamp,
      value,
    })).filter(point => !periodSelect.value || new Date(point.date) > cutoff);
    const summary = `${number.format(points.length)} plotted · ${number.format(row.values)} available after preview filters · ${number.format(row.rows)} source rows`;
    if (!points.length) {
      status.textContent = "No preview values in this period. The NOAA link opens the source record.";
      return;
    }
    status.textContent = summary;
    if (points.every(point => point.date === points[0].date)) {
      chart.append(node("p", `${points[0].date} · ${points.map(point => number.format(point.value)).join(", ")} ${row.unit}`));
      return;
    }
    window.renderObservationCharts(chart, {
      unit: row.unit,
      raw_title: variableLabel(variables[selectedVariable]),
      raw_series: points,
      raw_period_label: row.frequency === "Monthly" ? "Month (UTC)" : "Observation time (UTC)",
      raw_note: periodSelect.value ? `Preview values in the period before the record end (${end} UTC).` : "Preview values from the NOAA source record.",
    });
  }

  function selectVariable() {
    selectedVariable = variableSelect.value;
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
    const previous = selectedStation;
    selectedStation = code;
    const site = stations[code];
    if (previous) markSelected(previous);
    markSelected(code);
    saveSelection();
    const name = site.name === code ? code : `${code} · ${site.name}`;
    byId("map-station-name").textContent = name;
    byId("map-station-name").title = name;
    byId("map-selection").hidden = false;
    byId("series-title").textContent = name;
    const coords = isMapped(site) ? `${site.lat.toFixed(3)}°, ${site.lon.toFixed(3)}°` : "Coordinates unavailable";
    byId("station-meta").textContent = [site.country, coords, `${site.series} records`].filter(Boolean).join(" · ");
    const archive = byId("station-archive");
    archive.hidden = false;
    archive.href = `../noaa-stations/index.html?${new URLSearchParams({station: code})}`;
    byId("series-controls").hidden = true;
    status.textContent = "Loading station records…";
    source.replaceChildren();
    window.renderObservationCharts(chart, null);
    stationRequest?.abort();
    const request = new AbortController();
    stationRequest = request;
    try {
      const rows = requests.get(code) ?? await fetchJSON(site.url, request.signal);
      if (request.signal.aborted) return;
      requests.set(code, rows);
      stationRows = rows;
      const keys = [...new Set(rows.map(row => row.variable))].sort((a, b) =>
        variableLabel(variables[a]).localeCompare(variableLabel(variables[b])));
      variableSelect.replaceChildren(...keys.map(key => new Option(variableLabel(variables[key]), key)));
      variableSelect.value = [selectedVariable, ...defaultVariables, keys[0]].find(key => keys.includes(key));
      byId("series-controls").hidden = false;
      selectVariable();
    } catch (error) {
      if (request.signal.aborted) return;
      status.textContent = location.protocol === "file:"
        ? "Open this page through the Gallery web server to load map layers and station records."
        : "Station records could not be loaded. Select the station again or open its archive.";
    }
  }

  variableSelect.addEventListener("change", selectVariable);
  recordSelect.addEventListener("change", renderChart);
  periodSelect.addEventListener("change", renderChart);
  byId("station-search").addEventListener("input", filterStations);
  programSelect.addEventListener("change", filterStations);
  filterStations();
  const linkedStation = params.get("station");
  const initial = [linkedStation, "WLG", stationEntries[0][0]].find(code => Object.hasOwn(stations, code));
  selectStation(initial);
  if (linkedStation === initial && markers.has(initial)) {
    map.setView(markers.get(initial).getLatLng(), stationZoom, {animate: false});
  }
})();
