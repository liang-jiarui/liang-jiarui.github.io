(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const {stations, variables, series} = JSON.parse(byId("noaa-data").textContent);
  const fields = ["search", "station", "variable", "network", "kind"];
  const controls = Object.fromEntries(fields.map(field => [field, byId(field)]));
  const typeLabel = kind => kind === "species" ? "Chemical species" : kind;
  const number = new Intl.NumberFormat("en");
  const pageSize = 35;
  let page = 0;
  let openRow;
  let openButton;
  let chart;

  function node(tag, text, className) {
    const value = document.createElement(tag);
    if (text != null) value.textContent = text;
    if (className) value.className = className;
    return value;
  }

  const variableLabel = ({name, code}) => name.toLowerCase() === code.toLowerCase() ? name : `${name} (${code})`;
  const stationLabel = (code, station) => station.name === code ? code : `${code} · ${station.name}`;
  const rows = series.map(row => ({
    ...row,
    stationLabel: stationLabel(row.station, stations[row.station]),
    variableLabel: variableLabel(variables[row.variable]),
    kind: variables[row.variable].kind,
  }));
  const recordKey = row => JSON.stringify([row.station, row.variable, row.file, row.column]);

  function options(control, values) {
    control.append(...values.sort(([, a], [, b]) => a.localeCompare(b)).map(([key, label]) => new Option(label, key)));
  }

  options(controls.station, Object.entries(stations).map(([code, station]) => [code, stationLabel(code, station)]));
  options(controls.variable, Object.entries(variables).map(([key, variable]) => [key, variableLabel(variable)]));
  options(controls.kind, [...new Set(rows.map(row => row.kind))].map(kind => [kind, typeLabel(kind)]));
  const species = Object.values(variables).filter(variable => variable.kind === "species").length;
  byId("coverage").textContent = `${number.format(Object.keys(stations).length)} fixed stations · ${number.format(species)} chemical species · ${number.format(rows.length)} series`;

  function loadFilters() {
    const params = new URLSearchParams(location.search);
    for (const field of fields) {
      controls[field].value = params.get(field) || "";
      if (controls[field].selectedIndex === -1) controls[field].selectedIndex = 0;
    }
  }

  function saveFilters() {
    const params = new URLSearchParams();
    for (const field of fields) {
      if (controls[field].value) params.set(field, controls[field].value);
    }
    if (location.protocol !== "file:") history.replaceState(null, "", params.size ? `?${params}` : location.pathname);
  }

  function closeDetails() {
    if (!openRow) return;
    window.renderObservationCharts(chart, null);
    openRow.remove();
    openButton.setAttribute("aria-expanded", "false");
    openRow = openButton = chart = undefined;
  }

  function dataLink(row) {
    const link = node("a", row.source.endsWith(".zip") || row.source.endsWith(".tar.gz") ? "NOAA archive" : "NOAA file");
    link.href = row.source;
    return link;
  }

  function showDetails(row, tr, button) {
    const wasOpen = openButton === button;
    closeDetails();
    if (wasOpen) return;
    openRow = node("tr", null, "details");
    openButton = button;
    button.setAttribute("aria-expanded", "true");
    const td = node("td");
    td.colSpan = 6;
    const facts = node("dl");
    const station = stations[row.station];
    const coords = Number.isFinite(station.lat) && Number.isFinite(station.lon) ? `${station.lat}°, ${station.lon}°` : "";
    for (const [key, value] of [["Source data", row.file], ["Source variable", row.column],
      ["Nominal coordinates", coords], ["NOAA definition", row.description]]) {
      if (value) facts.append(node("dt", key), node("dd", value));
    }
    chart = node("div", null, "analysis-grid");
    chart.id = "station-record-chart";
    td.append(facts, chart);
    openRow.append(td);
    tr.after(openRow);
    const points = row.points.map(([date, value]) => ({
      date: typeof date === "number" ? new Date(date * 1000).toISOString() : date,
      value,
    }));
    if (!points.length) {
      chart.append(node("p", "The source file has no values that pass the preview filters."));
      return;
    }
    if (points.every(point => point.date === points[0].date)) {
      chart.append(node("p", `${points[0].date} · ${points.map(point => number.format(point.value)).join(", ")} ${row.unit}`));
      return;
    }
    window.renderObservationCharts(chart, {
      unit: row.unit,
      view_url() {
        const url = new URL(location.href);
        url.searchParams.set("stationSeries", recordKey(row));
        return url.href;
      },
      raw_title: `${row.variableLabel} · ${row.station}`,
      raw_series: points,
      raw_resolution: {Hourly: "hour", Daily: "day", Monthly: "month", Annual: "year", Yearly: "year"}[row.frequency],
      raw_period_label: row.frequency === "Monthly" ? "Month (UTC)" : "Observation time (UTC)",
      raw_note: `${number.format(points.length)} of ${number.format(row.values)} available values. The NOAA link provides the complete source record and its quality documentation.`,
    });
  }

  function resultRow(row) {
    const tr = node("tr");
    const th = node("th", row.station);
    th.scope = "row";
    th.append(node("small", stations[row.station].name));
    const variable = node("td");
    const button = node("button", row.variableLabel, "open-series");
    button.type = "button";
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", () => showDetails(row, tr, button));
    variable.append(button, node("small", [row.unit, typeLabel(row.kind)].filter(Boolean).join(" · ")));
    const method = node("td", `${row.network} · ${row.frequency}`);
    method.dataset.label = "Program and method";
    method.append(node("small", row.method));
    const start = row.start?.slice(0, 10);
    const end = row.end?.slice(0, 10);
    const period = node("td", start === end ? start || "—" : `${start} – ${end}`, "nowrap");
    period.dataset.label = "Available values (UTC)";
    const count = node("td", `${number.format(row.values)} / ${number.format(row.rows)}`, "nowrap");
    count.dataset.label = "Values / source rows";
    const source = node("td", null, "nowrap");
    source.dataset.label = "Data file";
    source.append(dataLink(row));
    tr.append(th, variable, method, period, count, source);
    return tr;
  }

  function render(record) {
    closeDetails();
    const selection = new URLSearchParams();
    if (controls.variable.value) selection.set("species", controls.variable.value);
    if (controls.station.value) selection.set("station", controls.station.value);
    byId("species-gallery").href = `../noaa-species/index.html${selection.size ? `?${selection}` : ""}`;
    const tokens = controls.search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = rows.filter(row => {
      if (fields.slice(1).some(field => controls[field].value && row[field] !== controls[field].value)) return false;
      const contents = [row.stationLabel, row.variableLabel, row.method, row.frequency, row.network, row.column, row.description].join(" ").toLowerCase();
      return tokens.every(token => contents.includes(token));
    });
    const selected = record ? matches.findIndex(row => recordKey(row) === record) : -1;
    if (selected >= 0) page = Math.floor(selected / pageSize);
    const pages = Math.max(1, Math.ceil(matches.length / pageSize));
    const first = page * pageSize;
    const last = Math.min(first + pageSize, matches.length);
    byId("records").replaceChildren(...matches.slice(first, last).map(resultRow));
    byId("result-count").textContent = matches.length
      ? `${number.format(first + 1)}–${number.format(last)} of ${number.format(matches.length)} station series`
      : "No station series match these filters.";
    byId("page-number").textContent = `Page ${page + 1} of ${pages}`;
    byId("previous").disabled = page === 0;
    byId("next").disabled = page + 1 >= pages;
    if (selected >= 0) {
      const tr = byId("records").children[selected - first];
      showDetails(matches[selected], tr, tr.querySelector(".open-series"));
    }
  }

  function filterChanged() {
    page = 0;
    saveFilters();
    render();
  }

  loadFilters();
  byId("filters").addEventListener("submit", event => event.preventDefault());
  byId("filters").addEventListener("input", filterChanged);
  byId("filters").addEventListener("reset", () => requestAnimationFrame(filterChanged));
  byId("previous").addEventListener("click", () => { page -= 1; render(); });
  byId("next").addEventListener("click", () => { page += 1; render(); });
  render(new URLSearchParams(location.search).get("stationSeries"));
})();
