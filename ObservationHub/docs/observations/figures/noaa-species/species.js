(() => {
  "use strict";

  const byId = id => document.getElementById(id);
  const {variables, stations, coastline} = JSON.parse(byId("species-data").textContent);
  const query = byId("species-query");
  const kind = byId("species-kind");
  const speciesSelect = byId("species-select");
  const groupSelect = byId("station-group");
  const stationSelect = byId("station-select");
  const yearSelect = byId("map-year");
  const seasonSelect = byId("map-season");
  const policy = byId("coverage-policy");
  const globalSelect = byId("global-product");
  const download = byId("download-data");
  const status = byId("load-status");
  const chartIds = ["global-charts", "station-map-chart", "station-trend-chart", "annual-chart", "coverage-chart", "season-chart", "climatology-chart"];
  const seasons = ["DJF", "MAM", "JJA", "SON"];
  const seasonColors = ["#265f91", "#207450", "#a44921", "#79539a"];
  const number = new Intl.NumberFormat("en", {maximumSignificantDigits: 6});
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const typeName = value => value === "species" ? "Chemical species" : value;
  const reportName = ({name, code}) => name.toLowerCase() === code.toLowerCase() ? name : `${name} (${code})`;
  const siteLabel = code => stations[code].name === code ? code : `${code} · ${stations[code].name}`;
  const searchText = value => value.normalize("NFKC").toLowerCase();
  const unitLabel = group => group.unit || "Unit unspecified";
  const groupLabel = group => [group.method, group.frequency, unitLabel(group), group.scale, group.column].filter(Boolean).join(" · ");
  const entries = Object.entries(variables).sort(([, a], [, b]) => reportName(a).localeCompare(reportName(b), "en", {numeric: true}));
  const requests = new Map();
  let request = 0;
  let active;
  let data;
  let network;

  function element(tag, label, className) {
    const node = document.createElement(tag);
    if (label != null) node.textContent = label;
    if (className) node.className = className;
    return node;
  }

  function selectOptions(control, items, selected, fallback = items[0]?.[0]) {
    control.replaceChildren(...items.map(([value, label]) => new Option(label, value)));
    control.value = items.some(([value]) => value === selected) ? selected : fallback || "";
    control.disabled = !items.length;
  }

  function setLinks(id, links) {
    byId(id).replaceChildren(...links.map(([label, url]) => {
      const node = element("a", label);
      node.href = url;
      return node;
    }));
  }

  function collectionLabel(n, name) {
    return `${number.format(n)} ${name}${n === 1 || name === "species" ? "" : "s"}`;
  }

  const kinds = [...new Set(entries.map(([, variable]) => variable.kind))];
  kind.append(...kinds.map(value => new Option(typeName(value), value)));
  const speciesCount = entries.filter(([, variable]) => variable.kind === "species").length;
  byId("catalog-summary").textContent = `${speciesCount} chemical species · ${entries.length} measurements including isotopes, mixtures and instrument channels`;

  function filterSpecies() {
    const terms = searchText(query.value).trim().split(/\s+/).filter(Boolean);
    const matches = entries.filter(([code, variable]) => (!kind.value || variable.kind === kind.value) &&
      terms.every(term => searchText(`${code} ${variable.name} ${variable.code}`).includes(term)));
    selectOptions(speciesSelect, matches.map(([code, variable]) => [code, reportName(variable)]), active, "");
    byId("species-count").textContent = matches.length ? `${matches.length} matching measurements` : "No matching measurements";
    return matches;
  }

  function linkedState() {
    return new URLSearchParams(location.search);
  }

  function saveState(push = false) {
    const url = new URL(location.href);
    const values = {species: active, series: groupSelect.value, station: stationSelect.value,
      year: yearSelect.value, season: seasonSelect.value, coverage: policy.value, global: globalSelect.value};
    for (const [key, value] of Object.entries(values)) {
      if (value && (data?.groups.length || key === "species" || key === "global")) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    if (url.href !== location.href) history[push ? "pushState" : "replaceState"](null, "", url);
  }

  function render(id, options, empty) {
    const container = byId(id);
    window.renderObservationCharts(container, options && {show_single: true, series_only: true, ...options}, coastline);
    if (!container.firstElementChild && empty) container.append(element("p", empty, "empty"));
  }

  function monthPeriods(months) {
    const periods = new Map();
    for (const row of months) {
      const [date] = row;
      const year = date.slice(0, 4);
      const month = Number(date.slice(5));
      const season = seasons[Math.floor(month % 12 / 3)];
      const seasonYear = month === 12 ? String(Number(year) + 1) : year;
      for (const key of [year, `${seasonYear}-${season}`]) {
        if (!periods.has(key)) periods.set(key, []);
        periods.get(key).push(row);
      }
    }
    return periods;
  }

  function stationPeriods(sites, complete) {
    const periods = new Map();
    for (const [code, site] of Object.entries(sites)) {
      for (const [key, months] of monthPeriods(site.months)) {
        if (complete && months.length !== (key.length === 4 ? 12 : 3)) continue;
        if (!periods.has(key)) periods.set(key, []);
        periods.get(key).push({code, value: mean(months.map(row => row[1])), months: months.length,
          records: months.reduce((sum, row) => sum + row[2], 0)});
      }
    }
    return periods;
  }

  function networkMonths(sites) {
    const values = new Map();
    for (const {months} of Object.values(sites)) {
      for (const [date, value] of months) {
        if (!values.has(date)) values.set(date, []);
        values.get(date).push(value);
      }
    }
    return [...values].sort(([a], [b]) => a.localeCompare(b)).map(([date, values]) => [date, mean(values)]);
  }

  function climatology(months) {
    return Array.from({length: 12}, (_, index) => {
      const month = index + 1;
      const rows = months.filter(([date]) => Number(date.slice(5)) === month);
      if (!rows.length) return null;
      const values = rows.map(row => row[1]);
      return {month, value: mean(values), low: Math.min(...values), high: Math.max(...values),
        count: values.length, start: rows[0][0], end: rows.at(-1)[0]};
    }).filter(Boolean);
  }

  function seasonalChart(unit, title, years, getRow, note, countLabel = "Stations") {
    if (!years.length) return null;
    return {unit, area_comparison: {title, note, period: "Year", valueLabel: "Mean", range: false, mapped: false,
      countLabel, traceLabel: "Season", traces: seasons.map((label, index) => ({label, color: seasonColors[index],
        series: years.map(date => ({date, ...getRow(`${date}-${label}`)})),
      }))}};
  }

  function renderGlobal() {
    const product = data.global.find(item => item.id === globalSelect.value);
    if (!product) return;
    const {title, unit, annual, monthly} = product;
    byId("global-note").textContent = product.id === "marine"
      ? "NOAA’s area-weighted marine surface product. Seasonal means give each of the three NOAA monthly means equal weight."
      : "NOAA’s AGGI companion table combines measured and historical estimates of annual surface dry-air mole fractions.";
    setLinks("global-sources", [["NOAA methods", product.source], ...product.files]);
    const periods = monthPeriods(monthly);
    const seasonYears = [...new Set([...periods].filter(([key, rows]) => key.length > 4 && rows.length === 3)
      .map(([key]) => key.slice(0, 4)))].sort();
    const seasonal = seasonalChart(unit, "Global seasonal means", seasonYears, key => {
      const rows = periods.get(key);
      return {value: rows?.length === 3 ? mean(rows.map(row => row[1])) : null, count: rows?.length === 3 ? 3 : 0};
    }, "DJF uses December of the previous year. Each season requires all three months.", "Months");
    render("global-charts", {unit, ...seasonal, period_label: "Year", series_title: title,
      series: annual.map(([date, value, unc]) => ({date, value, low: unc === null ? null : value - unc,
        high: unc === null ? null : value + unc})), band_label: "NOAA uncertainty"});
  }

  function renderStation() {
    const group = network.group;
    const year = yearSelect.value;
    const season = seasonSelect.value;
    const key = season === "annual" ? year : `${year}-${season}`;
    const code = stationSelect.value;
    const rows = network.periods.get(key) || [];
    const unit = unitLabel(group);
    const points = rows.map(({code, value, months}) => ({...stations[code], value, count: months, id: code, label: siteLabel(code)}));
    const label = year ? (season === "annual" ? year : `${year} ${season}`) : "";
    byId("map-summary").textContent = `${collectionLabel(points.length, "station")} in ${label} · ${Object.keys(group.sites).length} in this observing series`;
    const select = code => {
      stationSelect.value = code;
      renderStation();
      saveState();
      stationSelect.focus({preventScroll: true});
    };
    render("station-map-chart", {unit, spatial: {title: `Station means · ${label}`, points, world: true, select,
      count_label: "Months", notes: "Colors show station means. Select a marker or use the station menu to view its monthly values."}},
    "No station meets the coverage requirement for this period.");
    const site = group.sites[code];
    const observation = group.frequency === "Monthly" ? "Published" : "Source record";
    render("station-trend-chart", {unit, period_label: "Month", observation_label: observation,
      series_title: `Monthly values · ${siteLabel(code)}`, series: site.months.map(([date, value, count]) => ({date, value, count}))});
    const archive = new URLSearchParams({station: code, variable: active});
    setLinks("station-sources", [["Station records", `../noaa-stations/index.html?${archive}`], ...site.sources]);
  }

  function renderNetwork(group, params = linkedState()) {
    const sites = Object.keys(group.sites);
    const unit = unitLabel(group);
    const complete = policy.value === "complete";
    const periods = stationPeriods(group.sites, complete);
    const months = networkMonths(group.sites);
    const years = [...new Set(months.map(row => row[0].slice(0, 4)))].sort();
    const seasonalYears = [...new Set([...periods.keys()].filter(key => key.length > 4).map(key => key.slice(0, 4)))].sort();
    network = {group, periods, months};
    const annual = years.map(date => {
      const values = periods.get(date) || [];
      return {date, value: values.length ? mean(values.map(item => item.value)) : null, count: values.length};
    });
    const first = months[0][0];
    const last = months.at(-1)[0];
    const basis = group.frequency === "Monthly" ? "NOAA-published station monthly means."
      : `Monthly means calculated from quality-screened ${group.frequency.toLowerCase()} source records.`;
    const rule = complete ? "A station needs all 12 months for a year or all three for a season."
      : "A station can contribute with any observed month. Compare the coverage before interpreting sparse years or seasons.";
    byId("network-note").textContent = `${first} to ${last} · ${basis} ${rule} Months and stations receive equal weight; station coverage varies over time.`;
    const mapYears = [...new Set([...years, ...seasonalYears])].sort().reverse();
    const defaultYear = mapYears.find(year => periods.has(year)) || mapYears.find(year => year === last.slice(0, 4));
    selectOptions(yearSelect, mapYears.map(year => [year, year]), params.get("year"), defaultYear);
    selectOptions(stationSelect, sites.map(code => [code, siteLabel(code)]), params.get("station"),
      (periods.get(yearSelect.value) || []).find(row => row.code === "WLG")?.code || periods.get(yearSelect.value)?.[0]?.code);
    renderStation();
    render("annual-chart", {unit, period_label: "Year", observation_label: "Station", series: annual,
      series_title: "Annual station-network mean", series_note: "Sites are equally weighted across the selected observing series."},
    "No station has a complete calendar year. Select any observed months to view partial-year means.");
    render("coverage-chart", {unit: "Stations", period_label: "Year", series: annual.map(({date, count}) => ({date, value: count})),
      count_series: true, series_title: "Stations contributing to annual means"});
    render("season-chart", seasonalChart(unit, "Seasonal station-network means", seasonalYears, key => {
        const values = periods.get(key) || [];
        return {value: values.length ? mean(values.map(item => item.value)) : null, count: values.length};
      }, "DJF uses December of the previous year. The season names indicate calendar months worldwide."),
    "No station has a complete season. Select any observed months to view partial-season means.");
    render("climatology-chart", {unit, seasonal_title: "Month-of-year climatology",
      seasonal_traces: [{label: "Station network", bins: climatology(months)}],
      seasonal_note: "For each calendar month, each observed year gets equal weight. Whiskers show the range across years."});
  }

  function renderRoster() {
    const roster = new Map();
    for (const group of data.groups) {
      for (const [code, site] of Object.entries(group.sites)) {
        const start = site.months[0][0];
        const end = site.months.at(-1)[0];
        const row = roster.get(code) || {start, end, groups: []};
        if (start < row.start) row.start = start;
        if (end > row.end) row.end = end;
        row.groups.push(group.id);
        roster.set(code, row);
      }
    }
    const table = element("table");
    const headings = table.createTHead().insertRow();
    for (const title of ["Code", "Station", "Country", "First month", "Last month", "Series"]) {
      const cell = element("th", title);
      cell.scope = "col";
      headings.append(cell);
    }
    const body = table.createTBody();
    for (const [code, {start, end, groups}] of [...roster].sort(([a], [b]) => a.localeCompare(b))) {
      const row = body.insertRow();
      const button = element("button", code);
      button.type = "button";
      button.title = `View monthly values at ${stations[code].name}`;
      button.addEventListener("click", () => {
        if (!groups.includes(groupSelect.value)) groupSelect.value = groups[0];
        const params = linkedState();
        params.set("station", code);
        renderNetwork(data.groups.find(group => group.id === groupSelect.value), params);
        saveState();
        stationSelect.focus();
      });
      row.insertCell().append(button);
      for (const value of [stations[code].name, stations[code].country || "—", start, end, groups.length]) row.insertCell().textContent = value;
    }
    byId("station-table").replaceChildren(table);
  }

  async function loadSpecies(code, {remember = false, params = new URLSearchParams()} = {}) {
    if (!Object.hasOwn(variables, code)) return;
    const revision = ++request;
    active = code;
    data = network = undefined;
    const variable = variables[code];
    const title = reportName(variable);
    byId("species-title").textContent = title;
    document.title = `${title} · NOAA species charts · ObservationHub`;
    byId("species-summary").textContent = [typeName(variable.kind), collectionLabel(variable.stations, "station"),
      variable.global ? `${variable.global} NOAA global ${variable.global === 1 ? "product" : "products"}` : "Station coverage"].join(" · ");
    byId("station-archive").href = `../noaa-stations/index.html?${new URLSearchParams({variable: code})}`;
    byId("global-section").hidden = byId("network-section").hidden = true;
    download.disabled = true;
    for (const id of chartIds) render(id, null);
    status.hidden = false;
    status.textContent = "Loading chart data…";
    if (!requests.has(code)) requests.set(code, fetch(variable.url).then(response => {
      if (!response.ok) throw new Error(`Chart data unavailable (${response.status})`);
      return response.json();
    }).catch(error => {
      requests.delete(code);
      throw error;
    }));
    try {
      const result = await requests.get(code);
      if (revision !== request) return;
      data = result;
      selectOptions(globalSelect, data.global.map(product => [product.id, product.title]), params.get("global"));
      const station = params.get("station");
      const preferredGroup = data.groups.find(group => Object.hasOwn(group.sites, station)) || data.groups[0];
      selectOptions(groupSelect, data.groups.map(group => [group.id, `${groupLabel(group)} · ${collectionLabel(Object.keys(group.sites).length, "station")}`]),
        params.get("series"), preferredGroup?.id);
      byId("global-control").hidden = data.global.length < 2;
      byId("global-section").hidden = !data.global.length;
      byId("network-section").hidden = !data.groups.length;
      if (data.global.length) renderGlobal();
      if (data.groups.length) {
        const group = data.groups.find(item => item.id === groupSelect.value);
        policy.value = ["complete", "available"].includes(params.get("coverage")) ? params.get("coverage")
          : group.frequency === "Campaign" ? "available" : "complete";
        seasonSelect.value = seasons.includes(params.get("season")) ? params.get("season") : "annual";
        renderNetwork(group, params);
        renderRoster();
      }
      if (data.groups.length || data.global.length) {
        status.hidden = true;
        download.disabled = false;
        saveState(remember);
      } else status.textContent = "No observations are available for this measurement.";
    } catch (error) {
      if (revision !== request) return;
      status.textContent = "Chart data could not be loaded.";
      const retry = element("button", "Retry");
      retry.type = "button";
      retry.addEventListener("click", () => loadSpecies(code, {remember, params}));
      status.append(" ", retry);
      console.error(error);
    }
  }

  function restore() {
    const params = linkedState();
    const requested = params.get("species");
    const code = Object.hasOwn(variables, requested) ? requested : "ch4";
    active = code;
    kind.value = variables[code].kind;
    query.value = "";
    filterSpecies();
    loadSpecies(code, {params});
  }

  query.addEventListener("input", () => {
    if (query.value.trim()) kind.value = "";
    filterSpecies();
  });
  query.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.isComposing) return;
    const code = speciesSelect.options[0]?.value;
    if (code && code !== active) {
      speciesSelect.value = code;
      loadSpecies(code, {remember: true});
    }
  });
  kind.addEventListener("change", filterSpecies);
  speciesSelect.addEventListener("change", () => loadSpecies(speciesSelect.value, {remember: true}));
  globalSelect.addEventListener("change", () => { renderGlobal(); saveState(); });
  groupSelect.addEventListener("change", () => {
    const group = data.groups.find(item => item.id === groupSelect.value);
    if (group.frequency === "Campaign") policy.value = "available";
    renderNetwork(group);
    saveState();
  });
  policy.addEventListener("change", () => { renderNetwork(network.group); saveState(); });
  for (const control of [yearSelect, seasonSelect, stationSelect]) control.addEventListener("change", () => { renderStation(); saveState(); });
  window.addEventListener("popstate", restore);

  download.addEventListener("click", () => {
    const rows = [["species", "product", "coverage", "statistic", "period", "station", "value", "unit", "station_count", "month_count", "source_records", "uncertainty"]];
    const add = (product, coverage, unit, statistic, date, code, value, stationCount, months, records, unc) =>
      rows.push([active, product, coverage, statistic, date, code, value, unit, stationCount, months, records, unc]);
    const product = data.global.find(item => item.id === globalSelect.value);
    if (product) {
      for (const [date, value, unc] of product.annual) add(product.id, "NOAA", product.unit, "annual", date, "", value, null, null, null, unc);
      for (const [date, value, unc] of product.monthly) add(product.id, "NOAA", product.unit, "monthly", date, "", value, null, 1, null, unc);
      for (const [key, months] of monthPeriods(product.monthly)) {
        if (key.length > 4 && months.length === 3) add(product.id, "complete", product.unit, "seasonal", key, "", mean(months.map(row => row[1])), null, 3);
      }
    }
    if (network) {
      const {group, periods, months} = network;
      const unit = unitLabel(group);
      for (const [key, rows] of [...periods].sort(([a], [b]) => a.localeCompare(b))) {
        const statistic = key.length === 4 ? "annual" : "seasonal";
        add(groupLabel(group), policy.value, unit, statistic, key, "", mean(rows.map(row => row.value)), rows.length);
        for (const {code, value, months, records} of rows) add(groupLabel(group), policy.value, unit, statistic, key, code, value, 1, months, records);
      }
      for (const [code, site] of Object.entries(group.sites)) {
        for (const [date, value, records] of site.months) add(groupLabel(group), "observed", unit, "monthly", date, code, value, 1, 1, records);
      }
      for (const bin of climatology(months)) add(groupLabel(group), "observed", unit, "monthly climatology", bin.month, "", bin.value, null, bin.count);
    }
    const csv = rows.map(row => row.map(value => value == null ? "" : `"${String(value).replaceAll('"', '""')}"`).join(",")).join("\r\n") + "\r\n";
    const url = URL.createObjectURL(new Blob([csv], {type: "text/csv;charset=utf-8"}));
    const link = element("a");
    link.href = url;
    link.download = `noaa-${active.replace(/[^a-z0-9_-]+/gi, "-")}.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  restore();
})();
