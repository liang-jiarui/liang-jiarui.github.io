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
  const hemisphereSelect = byId("hemisphere");
  const globalSelect = byId("global-product");
  const referenceGrowth = byId("global-growth-chart");
  const download = byId("download-data");
  const status = byId("load-status");
  const chartIds = ["global-charts", "global-growth-chart", "station-map-chart", "station-trend-chart", "annual-chart",
    "network-growth-chart", "coverage-chart", "season-chart", "south-season-chart", "climatology-chart"];
  const seasons = ["DJF", "MAM", "JJA", "SON"];
  const seasonColors = ["#265f91", "#207450", "#a44921", "#79539a"];
  const regions = {
    all: {label: "All stations", color: "#0f6b54"},
    north: {label: "Northern Hemisphere", color: "#265f91"},
    south: {label: "Southern Hemisphere", color: "#a44921"},
  };
  const marineRegions = {global: {label: "Global", color: "#253d35"}, north: regions.north, south: regions.south};
  const growthDefinition = "Growth is the change in the seasonally adjusted trend from January 1 of the labeled year to January 1 of the next year.";
  const stationGrowthNote = "The NOAA curve fit uses a 667-day filter and at least 36 observed months. Each contributing station is weighted equally within the selected network.";
  const missingStationGrowth = "The selected stations lack enough monthly observations to fit the seasonal cycle and calculate annual growth.";
  const latitudeBands = {...regions, equator: {label: "Equator"}, unknown: {label: "Coordinates unavailable"}};
  const number = new Intl.NumberFormat("en", {maximumSignificantDigits: 6});
  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const typeName = value => value === "species" ? "Chemical species" : value;
  const reportName = ({name, code}) => name.toLowerCase() === code.toLowerCase() ? name : `${name} (${code})`;
  const siteLabel = code => stations[code].name === code ? code : `${code} · ${stations[code].name}`;
  const searchText = value => value.normalize("NFKC").toLowerCase();
  const unitLabel = group => group.unit || "Unit unspecified";
  const rateUnit = unit => `${unit}/year`;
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
  const speciesGrowth = byId("species-growth");
  const growthCount = entries.filter(([, variable]) => variable.kind === "species" && variable.growth).length;
  byId("catalog-summary").textContent = `${speciesCount} chemical species · ${growthCount} with annual growth rates · ${entries.length} measurements in total`;

  function filterSpecies() {
    const terms = searchText(query.value).trim().split(/\s+/).filter(Boolean);
    const matches = entries.filter(([code, variable]) => (!kind.value || variable.kind === kind.value) &&
      (!speciesGrowth.checked || variable.growth) &&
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
      year: yearSelect.value, season: seasonSelect.value, coverage: policy.value, global: globalSelect.value,
      hemisphere: hemisphereSelect.value};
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

  const monthPeriods = window.observationMonthPeriods;

  function hemisphere(code) {
    const {lat} = stations[code];
    if (!Number.isFinite(lat)) return "unknown";
    if (lat === 0) return "equator";
    return lat > 0 ? "north" : "south";
  }

  function stationStatistics(sites, complete) {
    const periods = new Map();
    const growth = new Map();
    for (const [code, site] of Object.entries(sites)) {
      for (const [key, months] of monthPeriods(site.months)) {
        if (complete && months.length !== (key.length === 4 ? 12 : 3)) continue;
        if (!periods.has(key)) periods.set(key, []);
        periods.get(key).push({code, value: mean(months.map(row => row[1])), months: months.length,
          records: months.reduce((sum, row) => sum + row[2], 0)});
      }
      for (const [key, value, months] of site.growth || []) {
        if (!growth.has(key)) growth.set(key, []);
        growth.get(key).push({code, value, months});
      }
    }
    return {periods, growth};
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

  function currentProduct() {
    return data.global.find(item => item.id === globalSelect.value);
  }

  function hasReferenceGrowth(product) {
    return Boolean(product && (product.growth?.length || product.mbl?.growth.global.length || product.hats?.growth.global.length));
  }

  function referenceLabel() {
    return hasReferenceGrowth(currentProduct()) ? "Global growth rates" : "Station-network growth rates";
  }

  function withUncertainty(rows) {
    return rows.map(([date, value, unc]) => ({date, value, unc, low: unc === null ? null : value - unc,
      high: unc === null ? null : value + unc}));
  }

  function renderGlobal() {
    const product = currentProduct();
    if (!product) return;
    const {title, unit, annual, monthly} = product;
    byId("global-note").textContent = {
      marine: "NOAA’s area-weighted marine surface product. Seasonal means give each of the three NOAA monthly means equal weight.",
      hats: "NOAA HATS global and hemispheric monthly means from background air monitoring.",
      aggi: "NOAA’s AGGI companion table reports annual surface dry-air mole fractions. Annual-only data do not resolve the seasonal cycle.",
    }[product.id];
    const mblLinks = product.mbl ? [["NOAA MBL reference", product.mbl.source],
      ["Download NOAA latitude averages", "https://gml.noaa.gov/ccgg/mbl/data.php"],
      ["NOAA curve-fitting method", "https://gml.noaa.gov/ccgg/mbl/crvfit/crvfit.html"]] : [];
    if (active === "ch4" && product.id === "marine") mblLinks.push(["Peng et al. (2022)", "https://doi.org/10.1038/s41586-022-05447-w"]);
    if (product.hats) mblLinks.push(["NOAA curve-fitting method", "https://gml.noaa.gov/ccgg/mbl/crvfit/crvfit.html"]);
    setLinks("global-sources", [["NOAA methods", product.source], ...mblLinks, ...product.files]);
    const periods = monthPeriods(monthly);
    const seasonYears = [...new Set([...periods].filter(([key, rows]) => key.length > 4 && rows.length === 3)
      .map(([key]) => key.slice(0, 4)))].sort();
    const seasonal = seasonalChart(unit, "Global seasonal means", seasonYears, key => {
      const rows = periods.get(key);
      return {value: rows?.length === 3 ? mean(rows.map(row => row[1])) : null, count: rows?.length === 3 ? 3 : 0};
    }, "DJF uses December of the previous year. Each season requires all three months.", "Months");
    render("global-charts", {unit, ...seasonal, period_label: "Year", series_title: title,
      series: withUncertainty(annual), band_label: "NOAA uncertainty"});
    const published = Boolean(product.growth?.length);
    const version = product.growth_release ? ` (file dated ${product.growth_release})` : "";
    const zonal = product.mbl ?? product.hats;
    if (hasReferenceGrowth(product) && zonal) {
      const growth = {...zonal.growth, global: published ? product.growth : zonal.growth.global};
      const years = [...new Set(Object.values(growth).flatMap(rows => rows.map(([date]) => date)))].sort();
      const traces = Object.entries(marineRegions).map(([key, region]) => {
        const label = key === "global" && published ? "Global (NOAA published)" : region.label;
        const values = new Map(withUncertainty(growth[key]).map(row => [row.date, row]));
        return {...region, label, series: years.map(date => values.get(date) || {date, value: null})};
      });
      const note = published ? `The global curve uses NOAA’s published annual increase${version}. Shading shows NOAA’s reported uncertainty. ` : "";
      const methane = active === "ch4" ? product.growth?.find(([date]) => date === "2020") : null;
      const benchmark = methane ? ` In 2020, this NOAA release reports ${number.format(methane[1])} ± ${number.format(methane[2])} ppb/year. ` +
        "Peng et al. (2022) report 15.1 ± 0.4 from a 2022 NOAA release." : "";
      const input = product.hats ? "The fitted curves use NOAA HATS monthly global and hemispheric means. "
        : "The fitted curves use NOAA’s area-weighted marine boundary layer means. ";
      render("global-growth-chart", {unit: rateUnit(unit), area_comparison: {
        title: "Annual growth rates · Global and hemispheric", traces, zero: true,
        note: note + input + "The NOAA curve fit uses a 667-day filter. " + growthDefinition +
          " The most recent fitted estimates are sensitive to the end of the record." + benchmark,
        period: "Year", valueLabel: "Growth rate", range: false, mapped: false, traceLabel: "Region",
        uncertaintyLabel: published ? "NOAA uncertainty" : undefined,
      }});
      return;
    }
    render("global-growth-chart", published ? {unit: rateUnit(unit), period_label: "Year", zero_line: true,
      series_title: "NOAA global annual growth rate", series: withUncertainty(product.growth),
      series_note: growthDefinition, band_label: "NOAA uncertainty"} : null,
    data.groups.length ? null : "This product provides annual means only. A growth rate using the NOAA seasonal fit needs monthly or finer data.");
  }

  function renderStation() {
    const group = network.group;
    const year = yearSelect.value;
    const season = seasonSelect.value;
    const growing = season === "growth";
    const key = seasons.includes(season) ? `${year}-${season}` : year;
    const field = growing ? "growth" : "periods";
    const code = stationSelect.value;
    const rows = network.scopes.flatMap(scope => scope[field].get(key) || []);
    const unit = unitLabel(group);
    const points = rows.filter(({code}) => Number.isFinite(stations[code].lat) && Number.isFinite(stations[code].lon))
      .map(({code, value, months}) => ({...stations[code], value, count: months, id: code,
        label: `${siteLabel(code)} · ${latitudeBands[hemisphere(code)].label}`}));
    const label = seasons.includes(season) ? `${year} ${season}` : year;
    byId("map-summary").textContent = year ? network.scopes.map(scope => {
      const count = scope[field].get(key)?.length || 0;
      return `${scope.label} · ${count} of ${Object.keys(scope.sites).length} stations in ${label}`;
    }).join(" | ") : "No station records are available for the selected hemisphere.";
    const select = code => {
      stationSelect.value = code;
      renderStation();
      saveState();
      stationSelect.focus({preventScroll: true});
    };
    const mapTitle = growing ? "Station growth rates" : "Station means";
    const mapUnit = growing ? rateUnit(unit) : unit;
    render("station-map-chart", {unit: mapUnit, spatial: {title: [mapTitle, label].filter(Boolean).join(" · "), points, world: true, select,
      count_label: growing ? "Observed months in year" : "Months", notes: "Select a marker or use the station menu to view its time series."}},
    "No mapped station meets the coverage requirement for this period.");
    const site = group.sites[code];
    const hasReference = hasReferenceGrowth(currentProduct());
    byId("network-growth-chart").hidden = !site && !hasReference;
    if (!site) {
      if (hasReference) {
        if (referenceGrowth.parentElement !== byId("station-panel")) byId("station-panel").prepend(referenceGrowth);
        render("station-trend-chart", null);
      } else {
        if (referenceGrowth.parentElement !== byId("global-growth-slot")) byId("global-growth-slot").append(referenceGrowth);
        render("station-trend-chart", network.growthOptions, missingStationGrowth);
      }
      setLinks("station-sources", []);
      return;
    }
    if (referenceGrowth.parentElement !== byId("global-growth-slot")) byId("global-growth-slot").append(referenceGrowth);
    const observation = group.frequency === "Monthly" ? "Published" : "Source record";
    const stationGrowth = growing ? (site.growth || []).map(([date, value, count]) => ({date, value, count})) : [];
    render("station-trend-chart", growing ? {unit: mapUnit, period_label: "Year", observation_label: "Observed month", zero_line: true,
      series_title: `Annual growth rate · ${siteLabel(code)}`, series: stationGrowth, series_note: growthDefinition}
      : {unit, period_label: "Month", observation_label: observation,
        series_title: `Monthly values · ${siteLabel(code)}`, series: site.months.map(([date, value, count]) => ({date, value, count}))},
    "This station lacks enough monthly observations to fit the seasonal cycle and calculate annual growth.");
    const archive = new URLSearchParams({station: code, variable: active});
    setLinks("station-sources", [["Station records", `../noaa-stations/index.html?${archive}`], ...site.sources]);
  }

  function networkMean(rows = []) {
    return {value: rows.length ? mean(rows.map(row => row.value)) : null, count: rows.length};
  }

  function networkTrend(scopes, years, field, {unit, title, note, zero = false, coverage = false}) {
    const traces = scopes.map(scope => {
      const total = Object.keys(scope.sites).length;
      const series = years.map(date => {
        const {value, count} = networkMean(scope[field].get(date));
        return {date, value, count, coverage: total ? count / total * 100 : null};
      });
      return {label: scope.label, color: scope.color, total, series};
    });
    if (!traces.some(trace => trace.series.some(row => coverage || Number.isFinite(row.value)))) return null;
    if (traces.length === 1) return {unit, period_label: "Year", count_series: coverage, observation_label: "Station",
      series_title: title, series_note: note, zero_line: zero, series: coverage
        ? traces[0].series.map(({date, count}) => ({date, value: count})) : traces[0].series};
    return {unit, area_comparison: {title, note, traces, zero, coverage, period: "Year", valueLabel: "Mean",
      range: false, mapped: coverage, countLabel: "Stations", traceLabel: "Hemisphere"}};
  }

  function renderNetwork(group, params = linkedState()) {
    const unit = unitLabel(group);
    const complete = policy.value === "complete";
    const compare = hemisphereSelect.value === "compare";
    const scopes = (compare ? ["north", "south"] : [hemisphereSelect.value]).map(id => {
      const sites = Object.fromEntries(Object.entries(group.sites).filter(([code]) => id === "all" || hemisphere(code) === id));
      return {id, ...regions[id], sites, ...stationStatistics(sites, complete), months: networkMonths(sites)};
    });
    network = {group, scopes};
    const sites = scopes.flatMap(scope => Object.keys(scope.sites)).sort();
    const dates = scopes.flatMap(scope => scope.months.map(row => row[0])).sort();
    const years = [...new Set(dates.map(date => date.slice(0, 4)))];
    const growthNotes = `${growthDefinition} ${stationGrowthNote}`;
    network.growthOptions = networkTrend(scopes, years, "growth", {unit: rateUnit(unit), zero: true,
      title: "Annual station-network growth rate", note: growthNotes});
    const seasonalYears = scopes.flatMap(scope => [...scope.periods.keys()].filter(key => key.length > 4).map(key => key.slice(0, 4)));
    const basis = group.frequency === "Monthly" ? "NOAA-published station monthly means."
      : `Monthly means calculated from quality-screened ${group.frequency.toLowerCase()} source records.`;
    const rule = complete ? "Each station needs 12 months for a year or three for a season."
      : "A station can contribute with any observed month. Check coverage when interpreting sparse periods.";
    const extent = dates.length ? `${dates[0]} to ${dates.at(-1)} · ` : "";
    byId("network-note").textContent = `${extent}${basis} ${rule} Months and stations receive equal weight. ` +
      "Stations strictly north or south of 0° contribute to the respective hemisphere. Equatorial stations appear in All stations.";
    const mapYears = [...new Set([...years, ...seasonalYears])].sort().reverse();
    const field = seasonSelect.value === "growth" ? "growth" : "periods";
    const defaultYear = mapYears.find(year => scopes.some(scope => scope[field].has(year))) || years.at(-1);
    selectOptions(yearSelect, mapYears.map(year => [year, year]), params.get("year"), defaultYear);
    seasonSelect.disabled = !mapYears.length;
    selectOptions(stationSelect, [["", referenceLabel()], ...sites.map(code => [code, siteLabel(code)])], params.get("station"), "");
    stationSelect.disabled = !sites.length;
    renderStation();
    render("annual-chart", networkTrend(scopes, years, "periods", {unit, title: "Annual station-network mean",
      note: "Annual means weight the participating stations equally within each selection."}),
    complete ? "No station has a complete calendar year in this selection." : "No annual station means are available for this selection.");
    render("network-growth-chart", network.growthOptions, missingStationGrowth);
    render("coverage-chart", networkTrend(scopes, years, "periods", {unit: "Stations", title: "Stations contributing to annual means", coverage: true}));
    const climatologies = scopes.filter(scope => scope.months.length)
      .map(({label, color, months}) => ({label, color, bins: climatology(months)}));
    render("climatology-chart", {unit, seasonal_title: "Month-of-year climatology", seasonal_traces: climatologies,
      seasonal_note: "For each calendar month, each observed year gets equal weight. Whiskers show the range across years."});
    for (const [index, id] of ["season-chart", "south-season-chart"].entries()) {
      const scope = scopes[index];
      byId(id).hidden = !scope;
      if (!scope) {
        render(id, null);
        continue;
      }
      const seasonYears = [...new Set([...scope.periods.keys()].filter(key => key.length > 4).map(key => key.slice(0, 4)))].sort();
      const title = scope.id === "all" ? "Seasonal station-network means" : `Seasonal means · ${scope.label}`;
      render(id, seasonalChart(unit, title, seasonYears, key => networkMean(scope.periods.get(key)),
        "DJF uses December of the previous year. The season labels indicate the same calendar months in both hemispheres."),
      complete ? `No complete seasons for ${scope.label.toLowerCase()}.` : `No seasonal observations for ${scope.label.toLowerCase()}.`);
    }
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
    for (const title of ["Code", "Station", "Country", "Hemisphere", "First month", "Last month", "Series"]) {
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
        const region = hemisphere(code);
        if (hemisphereSelect.value !== "all" && hemisphereSelect.value !== region &&
            (hemisphereSelect.value !== "compare" || !Object.hasOwn(regions, region))) {
          hemisphereSelect.value = Object.hasOwn(regions, region) ? region : "all";
        }
        const params = linkedState();
        params.set("station", code);
        renderNetwork(data.groups.find(group => group.id === groupSelect.value), params);
        saveState();
        stationSelect.focus();
      });
      row.insertCell().append(button);
      for (const value of [stations[code].name, stations[code].country || "—", latitudeBands[hemisphere(code)].label,
        start, end, groups.length]) row.insertCell().textContent = value;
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
      variable.global ? `${variable.global} NOAA global ${variable.global === 1 ? "product" : "products"}` : "Station coverage",
      variable.growth ? "Annual growth rates available" : "Insufficient monthly coverage for annual growth"].join(" · ");
    byId("station-archive").href = `../noaa-stations/index.html?${new URLSearchParams({variable: code})}`;
    byId("global-section").hidden = byId("network-section").hidden = true;
    download.disabled = true;
    if (referenceGrowth.parentElement !== byId("global-growth-slot")) byId("global-growth-slot").append(referenceGrowth);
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
      const stationGroup = data.groups.find(group => Object.hasOwn(group.sites, station));
      const growthGroup = hasReferenceGrowth(currentProduct()) ? undefined
        : data.groups.find(group => Object.values(group.sites).some(site => site.growth?.length));
      const preferredGroup = stationGroup || growthGroup || data.groups[0];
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
        const period = params.get("season");
        seasonSelect.value = seasons.includes(period) || period === "growth" ? period : "annual";
        const requested = params.get("hemisphere");
        const available = new Set(Object.keys(group.sites).map(hemisphere));
        hemisphereSelect.value = requested === "compare" || Object.hasOwn(regions, requested) ? requested
          : available.has("north") && available.has("south") ? "compare" : "all";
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
  speciesGrowth.addEventListener("change", filterSpecies);
  speciesSelect.addEventListener("change", () => loadSpecies(speciesSelect.value, {remember: true}));
  globalSelect.addEventListener("change", () => {
    renderGlobal();
    if (network) {
      stationSelect.options[0].text = referenceLabel();
      renderStation();
    }
    saveState();
  });
  groupSelect.addEventListener("change", () => {
    const group = data.groups.find(item => item.id === groupSelect.value);
    if (group.frequency === "Campaign") policy.value = "available";
    renderNetwork(group);
    saveState();
  });
  for (const control of [policy, hemisphereSelect]) {
    control.addEventListener("change", () => { renderNetwork(network.group); saveState(); });
  }
  for (const control of [yearSelect, seasonSelect, stationSelect]) control.addEventListener("change", () => { renderStation(); saveState(); });
  window.addEventListener("popstate", restore);

  download.addEventListener("click", () => {
    const rows = [["species", "product", "coverage", "statistic", "period", "station", "value", "unit", "station_count",
      "month_count", "source_records", "uncertainty", "region", "growth_method"]];
    const add = (product, coverage, unit, statistic, date, code, value, stationCount, months, records, unc, region = "global", method) =>
      rows.push([active, product, coverage, statistic, date, code, value, unit, stationCount, months, records, unc, region, method]);
    const product = currentProduct();
    if (product) {
      for (const [date, value, unc] of product.annual) add(product.id, "NOAA", product.unit, "annual", date, "", value, null, null, null, unc);
      for (const [date, value, unc] of product.monthly) add(product.id, "NOAA", product.unit, "monthly", date, "", value, null, 1, null, unc);
      for (const [key, months] of monthPeriods(product.monthly)) {
        if (key.length > 4 && months.length === 3) add(product.id, "complete", product.unit, "seasonal", key, "", mean(months.map(row => row[1])), null, 3);
      }
      for (const [date, value, unc] of product.growth || []) {
        add(product.id, "NOAA", rateUnit(product.unit), "annual growth rate", date, "", value, null, null, null, unc,
          "global", "noaa_deseasonalized");
      }
      const zonal = product.mbl ?? product.hats;
      const zonalProduct = product.mbl ? "noaa_mbl" : "noaa_hats";
      const method = product.mbl ? "mbl_deseasonalized_january_to_january" : "hats_deseasonalized_january_to_january";
      for (const [region, annual] of Object.entries(zonal?.annual ?? {})) {
        for (const [date, value] of annual) {
          add(zonalProduct, "complete", product.unit, "annual", date, "", value, null, null, null, null, region);
        }
        for (const [date, value] of zonal.growth[region]) {
          add(zonalProduct, "trend fit", rateUnit(product.unit), "annual growth rate", date, "", value, null, null, null, null,
            region, method);
        }
      }
    }
    if (network) {
      const {group, scopes} = network;
      const unit = unitLabel(group);
      const label = groupLabel(group);
      for (const {id, periods, growth, months, sites} of scopes) {
        for (const [key, rows] of [...periods].sort(([a], [b]) => a.localeCompare(b))) {
          const statistic = key.length === 4 ? "annual" : "seasonal";
          add(label, policy.value, unit, statistic, key, "", mean(rows.map(row => row.value)), rows.length, null, null, null, id);
          for (const {code, value, months, records} of rows) {
            add(label, policy.value, unit, statistic, key, code, value, 1, months, records, null, hemisphere(code));
          }
        }
        for (const [key, rows] of [...growth].sort(([a], [b]) => a.localeCompare(b))) {
          const method = "station_deseasonalized_january_to_january";
          add(label, "trend fit", rateUnit(unit), "annual growth rate", key, "", mean(rows.map(row => row.value)), rows.length,
            null, null, null, id, method);
          for (const {code, value, months} of rows) {
            add(label, "trend fit", rateUnit(unit), "annual growth rate", key, code, value, 1, months, null, null, hemisphere(code), method);
          }
        }
        for (const [code, site] of Object.entries(sites)) {
          for (const [date, value, records] of site.months) {
            add(label, "observed", unit, "monthly", date, code, value, 1, 1, records, null, hemisphere(code));
          }
        }
        for (const bin of climatology(months)) add(label, "observed", unit, "monthly climatology", bin.month, "", bin.value, null, bin.count, null, null, id);
      }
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
