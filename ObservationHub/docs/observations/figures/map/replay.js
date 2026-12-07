(() => {
  "use strict";

  const palette = ["#fff2b1", "#fbd280", "#f4a453", "#e87445", "#be4144", "#802949"];
  const changePalette = ["#1b5084", "#3c82ad", "#a4cdea", "#ecebe3", "#f4bf7a", "#d66a43", "#8e2c3f"];
  const missing = "#899c99";
  const number = new Intl.NumberFormat("en", {maximumFractionDigits: 3});
  const signed = new Intl.NumberFormat("en", {maximumFractionDigits: 3, signDisplay: "exceptZero"});
  const signedGap = new Intl.NumberFormat("en", {maximumSignificantDigits: 5, signDisplay: "exceptZero"});
  const small = new Intl.NumberFormat("en", {notation: "scientific", maximumSignificantDigits: 3});
  const smallSigned = new Intl.NumberFormat("en", {notation: "scientific", maximumSignificantDigits: 3, signDisplay: "exceptZero"});
  const formatValue = value => Math.abs(value) > 0 && Math.abs(value) < .001 ? small.format(value) : number.format(value);
  const formatChange = value => Math.abs(value) > 0 && Math.abs(value) < .001 ? smallSigned.format(value) : signed.format(value);
  const percentText = new Intl.NumberFormat("en", {style: "percent", maximumFractionDigits: 1});
  const monthText = new Intl.DateTimeFormat("en", {month: "short", year: "numeric", timeZone: "UTC"});
  const labelMonth = month => monthText.format(new Date(`${month}-01T00:00:00Z`));
  const validMonth = month => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(month || "");
  const monthIndex = month => Number(month.slice(5)) - 1;
  const stamp = (year, index) => `${year}-${String(index + 1).padStart(2, "0")}`;
  const coveragePercent = (count, total) => total ? count / total * 100 : undefined;
  const subtract = (a, b) => Number.isFinite(a) && Number.isFinite(b) ? a - b : undefined;
  const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : undefined;

  function difference(current, baseline) {
    return Number.isFinite(current) && Number.isFinite(baseline) ? Number((current - baseline).toPrecision(12)) : undefined;
  }

  function quantile(sorted, fraction) {
    if (!sorted.length) return undefined;
    const position = (sorted.length - 1) * fraction;
    const lower = Math.floor(position);
    return sorted[lower] + (sorted[Math.ceil(position)] - sorted[lower]) * (position - lower);
  }

  function scale(metric, change, growth) {
    if (!change && !growth) return {breaks: metric.breaks, colors: palette};
    const positive = growth ? metric.growth_breaks || [] : metric.change_breaks;
    const negative = positive.map(value => -value).reverse();
    return {breaks: [...negative, ...positive], colors: changePalette};
  }

  function binIndex({breaks}, value) {
    const index = breaks.findIndex(limit => value < limit);
    return index < 0 ? breaks.length : index;
  }

  function color(frame, value) {
    if (!Number.isFinite(value)) return {fill: missing, ink: "#172f2c"};
    const slot = binIndex(frame.scale, value);
    const light = frame.baselineMonth || frame.growth || frame.anomaly ? slot >= 2 && slot <= 4 : slot < 4;
    return {fill: frame.scale.colors[slot], ink: light ? "#352319" : "#fff"};
  }

  function rangeLabel(bounds, index, format) {
    if (index === 0) return `<${format(bounds[0])}`;
    if (index === bounds.length) return `≥${format(bounds[index - 1])}`;
    return `${format(bounds[index - 1])}…${format(bounds[index])}`;
  }

  function appendRange(element, bounds, index, format) {
    const full = document.createElement("span");
    const compact = document.createElement("span");
    full.textContent = rangeLabel(bounds, index, format);
    compact.textContent = index === 0 ? `<${format(bounds[0])}` : `≥${format(bounds[index - 1])}`;
    compact.className = "range-compact";
    element.title = full.textContent;
    element.append(full, compact);
  }

  window.createObservationReplay = ({metrics, networks, fetchJSON, preferredMetric, isNetworkVisible, onDatasetChoice, onPrepare, onFrame,
    stationsInScope, prepareRegionalNetwork, scope, selectedGeometry, geographicBounds, viewBounds, linkedMode, linkedScope, linkedSpeed, linkedCoverage,
    showLatitudeLines,
    linkedDifference, linkedPollutantView, linkedMeanPeriod, datasetSummary, onSettings, showMapCharts, selectPair, downloadCsv,
    timeComparison, linkedDiscover, indicators}) => {
    const byId = id => document.getElementById(id);
    const panel = byId("month-replay");
    const metricSelect = byId("replay-metric");
    const depositionNetwork = byId("deposition-network");
    const metricSearch = byId("replay-search");
    const metricMethod = byId("replay-method");
    const replayDataset = byId("replay-dataset");
    const metricLabel = byId("metric-label");
    const speciesCharts = byId("noaa-species-charts");
    const yearList = byId("year-choices");
    const yearSelect = byId("replay-year");
    const slider = byId("replay-month");
    const play = byId("replay-play");
    const previousMonth = byId("replay-prev");
    const nextMonth = byId("replay-next");
    const speed = byId("replay-speed");
    const date = byId("replay-date");
    const colorKey = byId("replay-color-key");
    const colorTitle = byId("replay-color-title");
    const status = byId("replay-status");
    const legend = byId("replay-legend");
    const changeButton = byId("replay-change");
    const missingLabel = panel.querySelector(".replay-missing");
    const region = byId("replay-region");
    const regionStats = byId("region-stats");
    const regionViews = byId("region-views");
    const scopeSelect = byId("region-scope");
    const scopeShortcuts = byId("scope-shortcuts");
    const regionBins = byId("region-bins");
    const regionChart = byId("region-chart");
    const analysis = byId("map-analysis");
    const pollutantCharts = byId("pollutant-charts");
    const pollutantViews = byId("pollutant-view");
    const regionCsv = byId("region-csv");
    const meanPeriod = byId("mean-period");
    const coverageUnit = byId("coverage-unit");
    const differenceMeasure = byId("difference-measure");
    const button = byId("toggle-monthly-map");

    const networkLabels = new Map(networks.map(network => [network.id, network.label]));
    const shortNetworks = {noaa: "NOAA GML", cnemc: "CNEMC", ndep: "Ndep", isd: "NOAA ISD",
      "xu-pm25": "Global", "xu-o3": "Global"};
    const featured = ["noaa-ch4", "noaa-co2", "noaa-n2o", "noaa-sf6", "cnemc-o3", "cnemc-pm25",
      "xu-o3-o3", "xu-pm25-pm25", "ndep-nh4", "ndep-no3", "isd-temperature", "isd-wind"];
    const rankedMetrics = [...metrics].sort((a, b) => {
      const rank = id => featured.includes(id) ? featured.indexOf(id) : featured.length;
      return rank(a.id) - rank(b.id) || a.label.localeCompare(b.label, "en", {numeric: true});
    });
    const metricsById = new Map(metrics.map(item => [item.id, item]));
    const programs = [...new Set(metrics.map(item => item.program).filter(Boolean))].sort();
    depositionNetwork.replaceChildren(new Option("All monitoring networks", ""),
      ...programs.map(program => new Option(program, program)));
    const pollutants = ["xu-o3-o3", "xu-pm25-pm25"].map(id => metricsById.get(id)).filter(Boolean);
    const commonYears = pollutants.length === 2
      ? Object.keys(pollutants[0].years).filter(value => Object.hasOwn(pollutants[1].years, value)).sort().reverse()
      : [];
    let filterNetwork;

    function markChoice(list, key, value) {
      let active;
      for (const button of list.children) {
        const selected = button.dataset[key] === value;
        button.setAttribute("aria-pressed", String(selected));
        button.tabIndex = selected ? 0 : -1;
        if (selected) active = button;
      }
      if (!active && list.firstElementChild) list.firstElementChild.tabIndex = 0;
    }

    for (const list of [yearList]) {
      list.addEventListener("keydown", event => {
        if (!event.target.matches("button")) return;
        const names = {
          ArrowRight: "nextElementSibling", ArrowDown: "nextElementSibling",
          ArrowLeft: "previousElementSibling", ArrowUp: "previousElementSibling",
        };
        const target = event.key === "Home" ? list.firstElementChild
          : event.key === "End" ? list.lastElementChild : event.target[names[event.key]];
        if (!target) return;
        event.preventDefault();
        event.target.tabIndex = -1;
        target.tabIndex = 0;
        target.focus();
      });
    }

    function metricChoices(selected) {
      const query = metricSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const matches = rankedMetrics.filter(item => {
        if (filterNetwork && item.network !== filterNetwork) return false;
        if (item.network === "ndep" && (item.program || "") !== (filterNetwork ? depositionNetwork.value : "")) return false;
        const searchable = `${item.label} ${item.name} ${item.variable} ${networkLabels.get(item.network)} ${shortNetworks[item.network] || ""}`
          .toLowerCase();
        return query.every(term => searchable.includes(term));
      });
      const prompt = new Option(matches.length ? "Select a variable" : "No matching variables", "");
      prompt.disabled = true;
      metricSelect.replaceChildren(prompt);
      depositionNetwork.hidden = filterNetwork !== "ndep";
      const groupedByKind = ["noaa", "ndep"].includes(filterNetwork);
      const grouped = filterNetwork === "ndep"
        ? ["Flux", "Bulk flux", "Concentration"].map(kind => [kind, kind])
        : filterNetwork === "noaa"
        ? [["species", "Chemical species"], ...[...new Set(matches.map(item => item.kind).filter(key => key && key !== "species"))].sort().map(key => [key, key])]
        : [...networkLabels];
      for (const [key, label] of grouped) {
        const options = matches.filter(item => groupedByKind ? item.kind === key : item.network === key).map(item => {
          const name = item.label.toLowerCase() === item.name.toLowerCase() ? item.label : `${item.label} · ${item.name}`;
          return new Option(name, item.id);
        });
        if (!options.length) continue;
        if (filterNetwork && !groupedByKind) metricSelect.append(...options);
        else {
          const group = document.createElement("optgroup");
          group.label = label;
          group.append(...options);
          metricSelect.append(group);
        }
      }
      metricSelect.value = matches.some(item => item.id === selected) ? selected : "";
      metricSelect.disabled = !matches.length;
      metricLabel.textContent = filterNetwork === "noaa" ? "NOAA species or variable"
        : filterNetwork ? `${networkLabels.get(filterNetwork)} variable` : "Map variable";
      byId("metric-count").textContent = `${number.format(matches.length)} variables`;
      const active = metricsById.get(selected);
      const queryString = active?.network === "noaa" ? `?${new URLSearchParams({species: active.variable})}` : "";
      speciesCharts.href = `../noaa-species/index.html${queryString}`;
      return matches;
    }

    const files = new Map();
    const credits = new Map();
    let metric;
    let year;
    let frames;
    let stationRates;
    let loadedGrowth;
    let baselineMonth;
    let baseline;
    let currentFrame;
    let revision = 0;
    let timer;
    let renderRequest;
    let downloading = false;
    metricChoices();

    function filterVariables(network) {
      if (filterNetwork === network) return;
      filterNetwork = network;
      metricSearch.value = "";
      metricChoices(panel.hidden ? undefined : metric?.id);
    }
    const linkedChart = linkedMode === "overview" ? "history" : linkedMode;
    const regionModes = ["distribution", "trend", "coverage", "paired", "difference", "history", "seasonal", "pollutants", "mean", "growth", "discover"];
    let regionMode = regionModes.includes(linkedChart) ? linkedChart : "history";
    let pollutantView = linkedPollutantView === "seasonal" ? "seasonal" : "history";
    if (!commonYears.length && regionMode === "pollutants") regionMode = "history";
    if ([...scopeSelect.options].some(option => option.value === linkedScope)) scopeSelect.value = linkedScope;
    if (regionMode === "mean" && !linkedScope) scopeSelect.value = "global";
    const pollutantMode = () => regionMode === "pollutants";
    const discoverMode = () => regionMode === "discover";
    const historyMode = () => ["history", "seasonal", "mean", "growth"].includes(regionMode);
    const hemispheres = [
      {id: "north", name: "Northern Hemisphere", bounds: geographicBounds.north, color: "#285b84", contains: point => point.lat > 0},
      {id: "south", name: "Southern Hemisphere", bounds: geographicBounds.south, color: "#9f4d26", contains: point => point.lat < 0},
    ];
    const referenceRegions = [{id: "global", name: "Global", color: "#253d35"}, ...hemispheres];
    const latitudeBands = [
      {id: "high_north", name: "30°N–90°N", color: "#245d9a", contains: ({lat}) => lat >= 30},
      {id: "low_north", name: "0°–30°N", color: "#aa4c31", contains: ({lat}) => lat >= 0 && lat < 30},
      {id: "low_south", name: "30°S–0°", color: "#776800", contains: ({lat}) => lat >= -30 && lat < 0},
      {id: "high_south", name: "90°S–30°S", color: "#734e91", contains: ({lat}) => lat < -30},
    ];
    for (const band of latitudeBands) band.bounds = geographicBounds[band.id];
    const referenceScopes = new Set(["global", "north", "south", "hemispheres", "latitude"]);
    const noaaGrowthMode = () => regionMode === "growth" && metric?.network === "noaa";
    let historyPlot;
    let pollutantPlot;
    let plotKey;
    let chartFilterChange;
    const yearSummaries = new Map();
    region.open = regionModes.includes(linkedChart);
    if (["0.5", "1", "2"].includes(linkedSpeed)) speed.value = linkedSpeed;
    if (linkedCoverage === "percent") coverageUnit.value = "percent";
    if (linkedDifference === "coverage") differenceMeasure.value = "coverage";
    if ([...meanPeriod.options].some(option => option.value === linkedMeanPeriod)) meanPeriod.value = linkedMeanPeriod;

    const discover = window.createObservationDiscover({
      metrics: rankedMetrics, indicators, fetchYear, fetchData: fetchReplayData, labelMonth, summaryCsv: regionCsv, downloadCsv,
      getSelections: target => getSelections({metric: target}, true).map(selection => ({...selection, label: areaLabel(selection)})),
      showChart: (plot, options, message) => {
        showRegionalChart(plot ? `${plot.key}:${Boolean(plot.paired?.points.length)}` : `discover:${message}`, options, message);
        window.setObservationChartMonth(regionChart, currentFrame?.month);
      },
      onMapChange: schedulePaint,
      onSettings: () => { stop(); updateRegion(); onSettings(); },
      selectMonth(month) {
        const target = month.slice(0, 4);
        if (target === year) selectMonth(monthIndex(month));
        else load(metric, target, monthIndex(month), true);
      },
      selectStation: selectPair,
      sourceFor(target) {
        const network = networks.find(item => item.id === target.network);
        return network.archive ? new URL(network.archive, document.baseURI).href : network.label;
      },
      runMethane() {
        scopeSelect.value = "latitude";
        const next = metricsById.get("noaa-ch4");
        if (next) open(next.id, "2020-01", true);
      },
      showGrowth() {
        regionMode = "growth";
        showRegionChart();
      },
      setSummary: message => { regionStats.textContent = message; },
    });
    discover.restore(linkedDiscover || {});

    function stop() {
      clearInterval(timer);
      timer = undefined;
      play.textContent = "Play";
    }

    function renderLegend() {
      const diff = Boolean(baselineMonth) || (discoverMode() && region.open);
      const {breaks, colors} = scale(metric, diff, loadedGrowth);
      panel.toggleAttribute("data-change", diff);
      changeButton.textContent = diff ? "Clear change" : "Compare months";
      changeButton.title = diff ? "Clear the baseline and show monthly values" : "Use the displayed month as a comparison baseline";
      changeButton.setAttribute("aria-pressed", String(diff));
      missingLabel.textContent = discoverMode() && region.open ? "No station anomaly"
        : loadedGrowth ? "No fitted rate" : diff ? "Unpaired" : "Missing";
      legend.replaceChildren(...colors.map((fill, i) => {
        const swatch = document.createElement("span");
        swatch.style.setProperty("--bin", fill);
        appendRange(swatch, breaks, i, diff || loadedGrowth ? formatChange : formatValue);
        return swatch;
      }));
    }

    function regionHistogram(frame, amounts) {
      const format = frame.baselineMonth ? formatChange : formatValue;
      const counts = Array(frame.scale.colors.length).fill(0);
      for (const value of amounts) counts[binIndex(frame.scale, value)] += 1;
      const peak = Math.max(1, ...counts);
      regionBins.replaceChildren(...counts.map((count, i) => {
        const item = document.createElement("li");
        item.title = `${rangeLabel(frame.scale.breaks, i, format)}: ${count} stations`;
        const amount = document.createElement("span");
        amount.textContent = number.format(count);
        const bar = document.createElement("span");
        bar.className = "region-bar";
        bar.style.setProperty("--bin-height", `${count / peak * 100}%`);
        bar.style.setProperty("--bin", frame.scale.colors[i]);
        const range = document.createElement("span");
        range.className = "region-range";
        appendRange(range, frame.scale.breaks, i, format);
        item.append(amount, bar, range);
        return item;
      }));
    }

    function summarizeMonths(frame, sites, observationsByMonth, targetYear, useMean = false) {
      const contributors = new Set();
      const series = observationsByMonth.map((observations, index) => {
        const values = [];
        for (const [code] of sites) {
          const value = frame.baselineMonth ? difference(observations[code], frame.baseline?.[code]) : observations[code];
          if (!Number.isFinite(value)) continue;
          values.push(value);
          contributors.add(code);
        }
        values.sort((a, b) => a - b);
        return {date: stamp(targetYear, index), value: useMean ? mean(values) : quantile(values, .5), low: quantile(values, .25),
          high: quantile(values, .75), count: values.length, coverage: coveragePercent(values.length, sites.length)};
      });
      return {series, contributors};
    }

    function summarizeYear(frame, {id, key: selectionKey, sites}, useMean = false) {
      const cacheSlot = `${id}:${frame.baselineMonth ? "paired" : "observed"}`;
      const key = JSON.stringify([id, selectionKey, scopeSelect.value, frame.metric.id, year, frame.baselineMonth, useMean,
        sites.map(([code]) => code)]);
      if (yearSummaries.get(cacheSlot)?.key === key) return yearSummaries.get(cacheSlot);
      const summary = {key, ...summarizeMonths(frame, sites, frames, year, useMean)};
      yearSummaries.set(cacheSlot, summary);
      return summary;
    }

    function yearlyMode() {
      return ["trend", "coverage", "difference"].includes(regionMode);
    }

    function getSelections(frame, yearly) {
      const fixed = scope.regions();
      const setting = scopeSelect.value;
      const active = fixed.find(region => region.id === (["A", "B"].includes(setting) ? setting : scope.active()));
      const area = ["auto", "compare", "A", "B"].includes(setting);
      const bounds = geographicBounds[setting] || viewBounds();
      const useBoth = (yearly || historyMode() || pollutantMode()) && fixed.length === 2 && ["auto", "compare"].includes(setting);
      const geometry = selectedGeometry(setting);
      const hemisphere = hemispheres.find(item => item.id === setting);
      const added = scope.comparisons();
      const selected = setting === "hemispheres" ? hemispheres : setting === "latitude" ? latitudeBands
        : setting === "regions" && added.length ? added
        : useBoth ? fixed : [hemisphere || geometry || area && active || {id: "", bounds, color: "#0f6b54"}];
      const eligible = frame.metric.programStations || (frame.metric.stations && new Set(frame.metric.stations));
      return selected.map(selection => ({...selection, sites: stationsInScope(frame.metric.network, selection.bounds, selection.contains)
        .filter(([code]) => !eligible || eligible.has(code))}));
    }

    async function historicalSummary(frame, selection, {available = Object.keys(frame.metric.years), mode = "history"} = {}) {
      const years = [...available].sort();
      if (mode === "growth" && frame.metric.network === "noaa") {
        const url = frame.metric.annual_growth;
        const rates = url ? await fetchReplayData(url) : {};
        const contributors = new Set();
        const byYear = new Map(years.map(date => [date, []]));
        for (const [code] of selection.sites) {
          for (const [date, value] of rates[code] || []) {
            if (!byYear.has(date)) continue;
            byYear.get(date).push(value);
            contributors.add(code);
          }
        }
        const series = years.map(date => summarizeGrowth(date, byYear.get(date)));
        return {series, years, contributors};
      }
      const data = await Promise.all(years.map(value => fetchYear(value, frame.metric)));
      if (mode === "growth") {
        const contributors = new Set();
        const series = years.slice(1).map((date, offset) => {
          const values = [];
          if (Number(date) === Number(years[offset]) + 1) {
            const previous = data[offset];
            const current = data[offset + 1];
            for (const [code] of selection.sites) {
              const changes = current.map((month, index) => subtract(month[code], previous[index]?.[code]));
              if (changes.length !== 12 || !changes.every(Number.isFinite)) continue;
              values.push(mean(changes));
              contributors.add(code);
            }
          }
          return summarizeGrowth(date, values);
        });
        return {series, years, contributors};
      }
      const summaries = data.map((values, index) => summarizeMonths(frame, selection.sites, values, years[index], mode === "mean"));
      const series = summaries.flatMap(summary => summary.series);
      const bins = Array.from({length: 12}, (_, index) => {
        const months = series.filter(row => monthIndex(row.date) === index && Number.isFinite(row.value));
        if (!months.length) return undefined;
        const values = months.map(row => row.value);
        return {month: index + 1, value: mean(values),
          low: Math.min(...values), high: Math.max(...values), count: values.length,
          start: months[0].date, end: months[months.length - 1].date};
      }).filter(Boolean);
      return {series, bins, years, contributors: new Set(summaries.flatMap(summary => [...summary.contributors]))};
    }

    function summarizeGrowth(date, values) {
      values.sort((a, b) => a - b);
      return {date, value: mean(values), low: quantile(values, .25), high: quantile(values, .75), count: values.length};
    }

    const areaLabel = selection => ["A", "B"].includes(selection.id)
      ? `Area ${selection.id}${selection.name ? ` · ${selection.name}` : ""}`
      : selection.name || scopeSelect.selectedOptions[0].textContent;

    function meanPeriodRows(series, aggregation) {
      const periods = window.observationMonthPeriods(series.filter(row => Number.isFinite(row.value))
        .map(({date, value}) => [date, value]));
      const annual = aggregation === "annual";
      return [...periods].filter(([key, rows]) => annual ? key.length === 4 && rows.length === 12
        : key.endsWith(`-${aggregation}`) && rows.length === 3)
        .map(([key, rows]) => ({date: key.slice(0, 4), value: mean(rows.map(row => row[1])), count: rows.length}))
        .sort((a, b) => a.date.localeCompare(b.date));
    }

    function historyOptions(frame, selections, results, mode, aggregation = "monthly") {
      const [{years}] = results;
      const compared = selections.length > 1;
      const useMean = mode === "mean";
      const growth = mode === "growth";
      const noaaGrowth = growth && frame.metric.network === "noaa";
      const aggregated = useMean && aggregation !== "monthly";
      const annual = growth || aggregated;
      const added = scopeSelect.value === "regions";
      const comparison = added ? "Added regions" : scopeSelect.value === "latitude" ? "4 latitude bands"
        : selections[0].id === "north" ? "North vs South" : "A/B";
      const period = years.length > 1 ? `${years[0]}–${years.at(-1)}` : years[0];
      const baselineNote = frame.baselineMonth && !growth ? ` Values show change from ${labelMonth(frame.baselineMonth)}.` : "";
      const traces = selections.map((selection, index) => ({
        label: areaLabel(selection), color: selection.color, dashed: index % 2 === 1, total: selection.sites.length,
        series: aggregated ? meanPeriodRows(results[index].series, aggregation) : results[index].series, bins: results[index].bins,
      }));
      if (!traces.some(trace => trace.series.some(row => Number.isFinite(row.value)))) return null;
      if (mode === "seasonal") return {
        unit: frame.metric.unit,
        seasonal_traces: traces,
        seasonal_title: compared ? `${comparison} seasonal cycles` : "Regional seasonal cycle",
        seasonal_note: `${period} · Mean and range of regional medians for each calendar month.${baselineNote}`,
      };
      const statistic = noaaGrowth ? "Station-network estimates use each station’s seasonally adjusted NOAA curve fit from January 1 to January 1 of the next year. Stations with fitted rates are weighted equally."
        : growth ? "Year-over-year change from stations reporting all 12 months in both consecutive years. Months and stations are weighted equally."
        : aggregated ? `Equal-weight mean of monthly station means in complete ${aggregation === "annual" ? "years" : "seasons"}.${aggregation === "DJF" ? " December counts toward the following year." : ""}`
        : useMean ? "Equal-weight mean of reporting stations each month." : "Monthly median and interquartile range.";
      const note = `${period} · ${statistic}${baselineNote}`;
      const scopeLabel = compared ? comparison : areaLabel(selections[0]);
      const label = growth ? `Growth rate · ${scopeLabel} · ${frame.metric.name}`
        : useMean ? `${scopeLabel} station mean · ${frame.metric.name}`
        : added ? `Multi-year regional median · ${scopeLabel}` : "Multi-year regional median";
      const title = aggregated ? `${label} · ${aggregation === "annual" ? "Annual" : aggregation}` : label;
      const countLabel = aggregated ? "Months" : noaaGrowth ? "Stations with fitted rates"
        : growth ? "Paired stations" : frame.baselineMonth ? "Paired" : "Reporting";
      const zero = growth || Boolean(frame.baselineMonth);
      const timeSeries = compared ? {area_comparison: {
        title: growth || useMean ? title : `${comparison} multi-year regional medians`, traces, note,
        countLabel, zero, period: annual ? "Year" : "Month", range: !aggregated, mapped: !annual,
        valueLabel: growth ? "Growth rate" : useMean ? "Mean" : "Median",
      }} : {
        series: traces[0].series, series_only: true, show_series: true, show_single: annual, monthly_cursor: !annual,
        period_label: annual ? "Year" : "Month", series_title: title, series_note: note,
        band_label: "Interquartile range", observation_label: aggregated ? "Month" : noaaGrowth ? "Station with fitted rate"
          : growth ? "Paired station" : "Reporting station", zero_line: zero,
      };
      return {unit: growth ? `${frame.metric.unit}/year` : frame.metric.unit, ...timeSeries};
    }

    function renderHistory(frame, selections) {
      const mode = regionMode;
      const aggregation = mode === "mean" ? meanPeriod.value : "monthly";
      const reference = referenceScope(frame.metric);
      const key = JSON.stringify([mode, aggregation, frame.metric.id, reference || frame.baselineMonth,
        reference ? null : selections.map(selection => [selection.id, selection.key, areaLabel(selection), selection.sites.map(([code]) => code)])]);
      if (historyPlot?.key === key) {
        regionCsv.disabled = !historyPlot.hasData || downloading;
        window.setObservationChartMonth(regionChart, frame.month);
        return;
      }
      const plot = {key, metric: frame.metric, baselineMonth: frame.baselineMonth};
      historyPlot = plot;
      regionCsv.disabled = true;
      showRegionalChart(null, null);
      regionChart.textContent = reference ? "Loading NOAA reference growth rates…" : "Loading regional history…";
      const result = reference ? fetchReplayData(frame.metric.reference_growth).then(product => {
        plot.reference = referenceGrowth(product, reference);
        return plot.reference.options;
      }) : Promise.all(selections.map(selection => historicalSummary(frame, selection, {mode})))
        .then(results => historyOptions(frame, selections, results, mode, aggregation));
      result.then(options => {
        if (historyPlot !== plot || panel.hidden || !region.open) return;
        plot.hasData = Boolean(options);
        let emptyMessage;
        if (!options && aggregation !== "monthly") emptyMessage = "No complete periods. Choose monthly to see the available observations.";
        if (!options && mode === "growth") emptyMessage = frame.metric.network === "noaa"
          ? "The selected stations lack enough monthly observations to fit a seasonally adjusted trend."
          : "No stations report all months in two consecutive years for this selection.";
        showRegionalChart(key, options, emptyMessage);
        regionCsv.disabled = !options || downloading;
        window.setObservationChartMonth(regionChart, currentFrame?.month);
      }).catch(() => {
        if (historyPlot !== plot) return;
        historyPlot = undefined;
        regionChart.textContent = "Regional history unavailable. Select another chart and retry.";
      });
    }

    function referenceScope(target) {
      const setting = scopeSelect.value;
      if (setting === "latitude" && !target.latitude_growth) return undefined;
      return regionMode === "growth" && target.reference_growth && referenceScopes.has(setting) ? setting : undefined;
    }

    function referenceGrowth(product, setting) {
      const {published_global: published, release, unit, source, zonal_source: zonalSource} = product;
      const latitude = setting === "latitude";
      const growth = latitude ? product.latitude_growth : product.growth;
      const selected = latitude ? latitudeBands
        : ["north", "south"].includes(setting) ? referenceRegions.filter(region => region.id === setting) : referenceRegions;
      const series = selected.filter(({id}) => growth[id]?.length).map(({id, name, color}) => ({
        id, name: id === "global" && published ? "Global (NOAA published)" : name, color, rows: growth[id],
      }));
      const official = series.some(({id}) => id === "global" && published);
      const fitted = series.some(({id}) => id !== "global" || !published);
      const title = latitude ? "Annual growth rates · 4 latitude bands"
        : series.length > 1 ? "Annual growth rates · Global and hemispheric"
        : `Annual growth rate · ${series[0]?.name || "NOAA reference"}`;
      const note = [official && `Shading shows NOAA’s published global uncertainty${release ? ` (file dated ${release})` : ""}.`,
        fitted && (product.product === "hats" ? "Fitted from NOAA HATS global and hemispheric monthly means."
          : "Fitted from NOAA’s area-weighted marine boundary layer means."),
        latitude && "Latitude boundaries follow Peng et al. (2022), Nature, Fig. 1.",
        "Annual growth measures the change in the seasonally adjusted trend from January 1 to January 1 of the next year.",
      ].filter(Boolean).join(" ");
      const csv = series.flatMap(({id, rows}) => {
        const method = id === "global" && published ? "noaa_deseasonalized"
          : `${product.product === "hats" ? "hats" : "mbl"}_deseasonalized_january_to_january`;
        return rows.map(([year, value, unc]) => [id, year, value, `${unit}/year`, unc, method,
          id === "global" && published ? release : "", id === "global" && published ? source : zonalSource]);
      });
      const years = [...new Set(series.flatMap(({rows}) => rows.map(([date]) => date)))].sort();
      const traces = series.map(({name, color, rows}) => {
        const values = new Map(rows.map(([date, value, unc]) => [date, {
          date, value, unc, low: Number.isFinite(unc) ? value - unc : null, high: Number.isFinite(unc) ? value + unc : null,
        }]));
        return {label: name, color, series: years.map(date => values.get(date) || {date, value: null})};
      });
      return {csv, options: traces.length ? {unit: `${unit}/year`, area_comparison: {title, traces, note, zero: true, period: "Year",
        valueLabel: "Growth rate", traceLabel: "Region", range: false, mapped: false, uncertaintyLabel: official ? "NOAA uncertainty" : undefined}} : null};
    }

    function clearPollutantCharts() {
      if (!pollutantPlot) return;
      for (const plot of pollutantCharts.querySelectorAll(".pollutant-plot")) window.renderObservationCharts(plot, null);
      pollutantCharts.replaceChildren();
      pollutantPlot = undefined;
    }

    function showPollutantCharts(plot, month) {
      if (plot.view !== pollutantView) {
        for (const content of pollutantCharts.querySelectorAll(".pollutant-plot")) window.renderObservationCharts(content, null);
        pollutantCharts.replaceChildren();
        plot.view = pollutantView;
        plot.hasData = false;
        for (const {seriesFrame, selections, results} of plot.results) {
          const column = document.createElement("section");
          const title = document.createElement("h3");
          const network = seriesFrame.metric.network;
          title.textContent = networkLabels.get(network);
          const archive = document.createElement("p");
          archive.className = "dataset-summary";
          archive.textContent = datasetSummary(network);
          const content = document.createElement("div");
          content.className = "pollutant-plot";
          column.append(title, archive, content);
          pollutantCharts.append(column);
          const options = historyOptions(seriesFrame, selections, results, pollutantView);
          if (options) {
            plot.hasData = true;
            window.renderObservationCharts(content, {...options, comparison_source: regionalComparisonSource(seriesFrame.metric, plot.key)});
          } else {
            content.textContent = "No observations for this selection.";
          }
        }
      }
      for (const content of pollutantCharts.querySelectorAll(".pollutant-plot")) window.setObservationChartMonth(content, month);
      regionCsv.disabled = !plot.hasData || downloading;
    }

    function renderPollutants(frame) {
      const setting = scopeSelect.value;
      const key = JSON.stringify([setting, scope.active(), selectedGeometry(setting)?.key,
        (setting === "regions" ? scope.comparisons() : scope.regions()).map(area => [area.id, area.key, coordinates(area.bounds)]),
        ["view", "auto"].includes(setting) && !scope.isFixed() ? coordinates(viewBounds()) : null]);
      if (pollutantPlot?.key === key) {
        if (pollutantPlot.results) showPollutantCharts(pollutantPlot, frame.month);
        return;
      }
      clearPollutantCharts();
      const plot = {key};
      pollutantPlot = plot;
      regionCsv.disabled = true;
      pollutantCharts.textContent = "Loading both observation datasets…";
      Promise.all(pollutants.map(async item => {
        await prepareRegionalNetwork(item.network);
        if (pollutantPlot !== plot) return;
        const seriesFrame = {metric: item};
        const selections = getSelections(seriesFrame, true);
        const results = await Promise.all(selections.map(selection => historicalSummary(seriesFrame, selection, {available: commonYears})));
        return {seriesFrame, selections, results};
      })).then(columns => {
        if (pollutantPlot !== plot || panel.hidden || !region.open || !pollutantMode()) return;
        plot.results = columns;
        showPollutantCharts(plot, currentFrame?.month);
      }).catch(() => {
        if (pollutantPlot !== plot) return;
        clearPollutantCharts();
        pollutantCharts.textContent = "Unable to load both datasets. Change the year to retry.";
      });
    }

    function setComparisonStats(rollups, frame) {
      const format = frame.baselineMonth || frame.growth ? formatChange : formatValue;
      const month = monthIndex(frame.month);
      regionStats.replaceChildren(...rollups.map(({selection, series}) => {
        const row = frame.growth ? summarizeGrowth(frame.year, selection.sites.map(([code]) => frame.values[code]).filter(Number.isFinite))
          : series[month];
        const caption = document.createElement("span");
        caption.className = "region-area-stat";
        const label = document.createElement("strong");
        label.dataset.area = selection.id;
        label.style.color = selection.color;
        label.textContent = areaLabel(selection);
        const total = selection.sites.length;
        const value = regionMode === "coverage"
          ? (Number.isFinite(row.coverage) ? ` · ${percentText.format(row.coverage / 100)}` : "")
          : (Number.isFinite(row.value) ? ` · ${regionMode === "mean" || frame.growth ? "Mean" : "Median"} ${format(row.value)} ${frame.unit}` : "");
        const count = total
          ? `${number.format(row.count)} / ${number.format(total)} ${frame.growth ? "fitted" : frame.baselineMonth ? "paired" : "reporting"}${value}`
          : "No mapped stations";
        caption.append(label, " ", count);
        return caption;
      }));
    }

    function renderYear(frame, selections) {
      const rollups = selections.map(selection => ({selection, ...summarizeYear(frame, selection)}));
      const coverage = regionMode === "coverage";
      const percent = coverage && coverageUnit.value === "percent";
      const multiple = rollups.length > 1;
      const unit = coverage ? percent ? "%" : "Stations" : frame.metric.unit;
      const title = coverage ? (percent ? "Monthly station coverage (%)" : frame.baselineMonth ? "Paired stations by month" : "Reporting stations by month")
        : frame.baselineMonth ? "Monthly median change" : "Monthly regional median";
      const note = coverage ? (percent ? "Denominator is the number of mapped stations in each area."
        : multiple ? "Count of stations with valid values in each area." : `${number.format(selections[0].sites.length)} stations in this selection.`)
        : frame.baselineMonth ? `Change from ${labelMonth(frame.baselineMonth)}. The paired stations can vary by month.`
        : "The stations reporting can vary by month.";
      const key = JSON.stringify([regionMode, percent, ...rollups.map(rollup => rollup.key)]);
      if (multiple || percent) {
        if (multiple) setComparisonStats(rollups, frame);
        const traces = rollups.map(({selection, series}, index) => ({
          label: areaLabel(selection),
          color: selection.color || "#0f6b54",
          dashed: index % 2 === 1, total: selection.sites.length, series,
        }));
        const codes = selections.flatMap(selection => selection.sites.map(([code]) => code));
        const overlap = new Set(codes).size < codes.length;
        showRegionalChart(key, {
          unit,
          area_comparison: {title, traces, coverage, percent, zero: Boolean(frame.baselineMonth),
            countLabel: frame.baselineMonth ? "Paired" : "Reporting",
            note: [note, !coverage ? "Shading shows the 25th–75th percentile." : "",
              overlap ? "Stations in overlapping areas count in each area they fall in." : ""].filter(Boolean).join(" ")},
        });
      } else {
        const points = coverage ? rollups[0].series.map(({date, count}) => ({date, value: count})) : rollups[0].series;
        showRegionalChart(key, points.some(point => Number.isFinite(point.value)) ? {
          unit, series: points, show_series: true, series_only: true, monthly_cursor: true, period_label: "Month",
          series_title: title, series_note: note, band_label: "25th–75th percentile",
          observation_label: frame.baselineMonth ? "Paired station" : "Reporting station",
          count_series: coverage, zero_line: !coverage && Boolean(frame.baselineMonth),
        } : null);
      }
      window.setObservationChartMonth(regionChart, frame.month);
    }

    function summarizeDifferences(frame, selections) {
      // A/B compares the observed values for each month, including when the map has a pinned baseline.
      const observedFrame = {...frame, baselineMonth: undefined};
      const [first, second] = selections.map(selection => summarizeYear(observedFrame, selection));
      const rows = first.series.map((a, index) => {
        const b = second.series[index];
        return {date: a.date, a, b, medianGap: subtract(a.value, b.value), coverageGap: subtract(a.coverage, b.coverage)};
      });
      return {rows, key: [first.key, second.key], contributors: new Set([...first.contributors, ...second.contributors])};
    }

    function renderDifferences(frame, selections) {
      const {rows, key} = summarizeDifferences(frame, selections);
      const coverage = differenceMeasure.value === "coverage";
      const [areaA, areaB] = selections;
      const unit = coverage ? "pp" : frame.metric.unit;
      const gap = rows[monthIndex(frame.month)][coverage ? "coverageGap" : "medianGap"];
      regionStats.textContent = `${labelMonth(frame.month)} · A − B · ${Number.isFinite(gap) ? `${signedGap.format(gap)} ${unit}` : "Unavailable"}`;
      showRegionalChart(JSON.stringify(["difference", coverage, frame.baselineMonth, ...key]), {
        unit,
        area_difference: {rows, coverage, colors: [areaA.color, areaB.color],
          note: frame.baselineMonth ? `Chart shows same-month A − B. Map shows change from ${labelMonth(frame.baselineMonth)}.`
            : "A − B · Select a month to update the map.",
          select: date => selectMonth(monthIndex(date)),
        },
      });
      window.setObservationChartMonth(regionChart, frame.month);
    }

    function regionalComparisonSource(target, key) {
      let regionLabel = byId("region-summary").textContent;
      if (["In view", "Current view"].includes(regionLabel)) {
        const bounds = viewBounds();
        const coordinates = [bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast()].map(value => value.toFixed(2));
        regionLabel = `Map view (${coordinates.slice(0, 2).join(", ")} to ${coordinates.slice(2).join(", ")})`;
      }
      const statistic = {mean: "Station mean", growth: "Growth rate", coverage: "Coverage", difference: "Difference"}[regionMode] || "Station median";
      const baseline = ["growth", "difference"].includes(regionMode) ? null : currentFrame?.baselineMonth;
      return {collection: timeComparison, key: ["region", target.id, key, regionLabel],
        label: [target.name, statistic, regionLabel, baseline && `Change from ${labelMonth(baseline)}`].filter(Boolean).join(" · ")};
    }

    function showRegionalChart(key, variable, emptyMessage = "No observations for this selection.") {
      if (plotKey === key) return;
      plotKey = key;
      function changeFilter(select, update) {
        chartFilterChange = {label: select.dataset.chartFilter, focused: document.activeElement === select};
        update();
      }
      const filters = metric && key !== null ? [
        {label: "Variables", value: metric.id, options: rankedMetrics
          .filter(item => item.network === metric.network && item.program === metric.program)
          .map(item => new Option(item.label === item.name ? item.label : `${item.label} · ${item.name}`, item.id)),
          change: (value, select) => changeFilter(select, () => chooseMetric(metricsById.get(value)))},
        {label: "Region", value: scopeSelect.value, options: [...scopeSelect.options].map(option => option.cloneNode(true)),
          change: (value, select) => changeFilter(select, () => {
            scopeSelect.value = value;
            showRegionChart();
          })},
      ] : [];
      const source = variable && metric ? regionalComparisonSource(metric, key) : null;
      window.renderObservationCharts(regionChart, source ? {...variable, comparison_source: source} : variable, [], filters);
      if (chartFilterChange && filters.length) {
        const {label, focused} = chartFilterChange;
        chartFilterChange = undefined;
        const control = regionChart.querySelector(`[data-chart-filter="${label}"]`);
        if (control) {
          control.closest("details").open = true;
          if (focused && document.activeElement === document.body) control.focus({preventScroll: true});
        }
      }
      if (!variable && !regionChart.hidden) {
        const note = document.createElement("p");
        note.textContent = emptyMessage;
        regionChart.append(note);
      }
    }

    function updateRegion() {
      const fixed = scope.regions();
      const referenceOnly = Boolean(metric?.reference_only);
      for (const option of scopeSelect.options) {
        if (!["picked", "rectangle", "A", "B", "compare", "regions"].includes(option.value)) {
          option.disabled = referenceOnly && (!referenceScopes.has(option.value) || (option.value === "latitude" && !metric.latitude_growth));
        }
      }
      const addedRegions = scopeSelect.querySelector('option[value="regions"]');
      addedRegions.disabled = referenceOnly || !scope.comparisons().length;
      if (addedRegions.disabled && scopeSelect.value === "regions") scopeSelect.value = "global";
      for (const [key, label] of [["picked", "Picked region"], ["rectangle", "Drawn rectangle"]]) {
        const geometry = selectedGeometry(key);
        const option = scopeSelect.querySelector(`option[value="${key}"]`);
        option.disabled = referenceOnly || !geometry;
        option.textContent = geometry?.name || label;
        if (!geometry && scopeSelect.value === key) scopeSelect.value = "auto";
      }
      for (const id of ["A", "B", "compare"]) {
        const option = scopeSelect.querySelector(`option[value="${id}"]`);
        option.disabled = referenceOnly || (id === "compare" ? fixed.length !== 2 : !fixed.some(area => area.id === id));
        if (option.disabled && scopeSelect.value === id) scopeSelect.value = "auto";
      }
      if ((referenceOnly && scopeSelect.selectedOptions[0]?.disabled) ||
          (regionMode === "growth" && metric?.network === "noaa" && scopeSelect.value === "auto" && !fixed.length)) {
        scopeSelect.value = "global";
      }
      const chartScope = regionChart.querySelector('[data-chart-filter="Region"]');
      if (chartScope) {
        for (const [index, option] of [...scopeSelect.options].entries()) {
          const copy = chartScope.options[index];
          if (copy.disabled !== option.disabled) copy.disabled = option.disabled;
          if (copy.text !== option.text) copy.text = option.text;
        }
        chartScope.value = scopeSelect.value;
      }
      const selectedScope = scopeSelect.value;
      const areaPair = fixed.length === 2 && ["auto", "compare"].includes(selectedScope);
      const comparisonScope = ["hemispheres", "regions", "latitude"].includes(selectedScope);
      changeButton.hidden = referenceOnly || noaaGrowthMode() || pollutantMode() || discoverMode();
      replayDataset.hidden = !metric || pollutantMode();
      const active = selectedScope === "auto" || selectedScope === "compare" ? scope.active()
        : ["A", "B"].includes(selectedScope) ? selectedScope : undefined;
      if (comparisonScope && ["distribution", "paired", "difference"].includes(regionMode)) regionMode = "history";
      if (!areaPair && regionMode === "difference") regionMode = "trend";
      if (currentFrame && !currentFrame.baselineMonth && regionMode === "paired") regionMode = "distribution";
      if (!panel.hidden && metric && Boolean(noaaGrowthMode()) !== loadedGrowth) {
        load(metric, year, Number(slider.value), true);
        return;
      }
      byId("region-summary").textContent = areaPair && (yearlyMode() || historyMode() || pollutantMode() || discoverMode()) ? "Area comparison"
        : active ? `Area ${active}` : selectedScope === "auto" ? "In view" : scopeSelect.selectedOptions[0].textContent;
      analysis.hidden = !region.open || panel.hidden;
      discover.setActive(!analysis.hidden && discoverMode());
      if (currentFrame && currentFrame.anomaly !== (discoverMode() && !analysis.hidden)) {
        renderLegend();
        schedulePaint();
      }
      byId("mean-period-control").hidden = analysis.hidden || regionMode !== "mean";
      byId("show-global-mean").setAttribute("aria-pressed", String(!analysis.hidden && regionMode === "mean" && selectedScope === "global"));
      for (const button of regionViews.children) {
        const mode = button.dataset.region;
        button.disabled = (referenceOnly && mode !== "growth" && mode !== "pollutants") ||
          (mode === "pollutants" && !commonYears.length) || (mode === "difference" && !areaPair) ||
          (mode === "paired" && (comparisonScope || !currentFrame?.baselineMonth)) || (mode === "distribution" && comparisonScope);
        button.setAttribute("aria-pressed", String(!analysis.hidden && mode === regionMode));
      }
      for (const button of scopeShortcuts.children) {
        button.disabled = scopeSelect.querySelector(`option[value="${button.dataset.scope}"]`).disabled;
        button.setAttribute("aria-pressed", String(button.dataset.scope === selectedScope));
      }
      showLatitudeLines(!analysis.hidden && selectedScope === "latitude");
      if (analysis.hidden || !historyMode()) historyPlot = undefined;
      if (analysis.hidden || !pollutantMode()) clearPollutantCharts();
      pollutantCharts.hidden = !pollutantMode();
      pollutantViews.hidden = !pollutantMode();
      for (const button of pollutantViews.children) button.setAttribute("aria-pressed", String(button.dataset.pollutantView === pollutantView));
      if (analysis.hidden) return;
      const frame = currentFrame;
      if (!frame) {
        if (discoverMode()) {
          regionBins.hidden = coverageUnit.hidden = differenceMeasure.hidden = true;
          discover.wait(metric);
          return;
        }
        const waiting = loadedGrowth ? "Loading annual growth rates…" : "Waiting for monthly observations…";
        regionStats.textContent = waiting;
        regionBins.hidden = true;
        coverageUnit.hidden = true;
        differenceMeasure.hidden = true;
        if (!historyPlot || historyPlot.metric !== metric || historyPlot.baselineMonth !== baselineMonth) {
          historyPlot = undefined;
          regionChart.hidden = pollutantMode();
          showRegionalChart(null, null);
          if (!pollutantMode()) regionChart.textContent = waiting;
        }
        if (pollutantMode() && !pollutantPlot) {
          pollutantCharts.textContent = "Loading both observation datasets…";
        }
        regionCsv.disabled = true;
        return;
      }
      if (pollutantMode()) {
        regionChart.hidden = regionBins.hidden = coverageUnit.hidden = differenceMeasure.hidden = true;
        regionStats.textContent = `${commonYears.at(-1)}–${commonYears[0]} · Map: ${labelMonth(frame.month)} · ${frame.metric.label}`;
        regionCsv.title = `Download ${pollutantView === "seasonal" ? "seasonal" : "monthly"} statistics for both pollutants`;
        regionCsv.setAttribute("aria-label", regionCsv.title);
        renderPollutants(frame);
        return;
      }
      if (discoverMode()) {
        regionChart.hidden = false;
        regionBins.hidden = coverageUnit.hidden = differenceMeasure.hidden = true;
        regionCsv.title = "Download regional monthly anomalies as CSV";
        regionCsv.setAttribute("aria-label", regionCsv.title);
        discover.update(frame.metric, frame.month);
        window.setObservationChartMonth(regionChart, frame.month);
        return;
      }
      if (referenceScope(frame.metric)) {
        regionChart.hidden = false;
        regionBins.hidden = coverageUnit.hidden = differenceMeasure.hidden = true;
        regionStats.textContent = "NOAA reference growth rates";
        regionCsv.title = "Download NOAA reference growth rates as CSV";
        regionCsv.setAttribute("aria-label", regionCsv.title);
        renderHistory(frame, []);
        return;
      }
      const selections = getSelections(frame, yearlyMode());
      const sites = (selections.find(selection => selection.id === active) || selections[0]).sites;
      const visible = sites.filter(([code]) => Number.isFinite(frame.values[code]));
      const amounts = visible.map(([code]) => frame.values[code]).sort((a, b) => a - b);
      const n = amounts.length;
      const format = frame.baselineMonth || frame.growth ? formatChange : formatValue;
      const countLabel = frame.growth ? "fitted" : frame.baselineMonth ? "paired" : "reporting";
      const useMean = regionMode === "mean" || frame.growth;
      regionStats.textContent = `${number.format(n)} / ${number.format(sites.length)} ${countLabel}${n
        ? ` · ${useMean ? "Mean" : "Median"} ${format(useMean ? mean(amounts) : quantile(amounts, .5))} ${frame.unit}` : ""}`;
      const isHistogram = regionMode === "distribution";
      const isPaired = regionMode === "paired";
      regionBins.hidden = !isHistogram;
      regionChart.hidden = isHistogram;
      const yearly = !isHistogram && !isPaired;
      coverageUnit.hidden = regionMode !== "coverage";
      differenceMeasure.hidden = regionMode !== "difference";
      regionCsv.disabled = !(yearly ? selections.some(selection => selection.sites.length) : n) || downloading;
      regionCsv.title = historyMode() ? "Download full regional history as CSV"
        : regionMode === "difference" ? "Download monthly A/B differences as CSV"
        : yearly ? "Download yearly area statistics as CSV" : "Download station values as CSV";
      regionCsv.setAttribute("aria-label", regionCsv.title);
      if (historyMode()) {
        if (selections.length > 1) setComparisonStats(selections.map(selection => frame.growth
          ? {selection} : {selection, ...summarizeYear(frame, selection, useMean)}), frame);
        renderHistory(frame, selections);
      } else if (isHistogram) {
        regionHistogram(frame, amounts);
        showRegionalChart(null, null);
      } else if (isPaired) {
        const points = visible.map(([id, site]) => ({id, label: `${id} · ${site.name}`, x: frame.baseline[id],
          y: frame.observed[id], change: frame.values[id], color: color(frame, frame.values[id]).fill}));
        const key = JSON.stringify([frame.metric.id, frame.month, frame.baselineMonth, visible.map(([id]) => id)]);
        showRegionalChart(key, points.length ? {
          unit: frame.metric.unit,
          paired: {points, base: labelMonth(frame.baselineMonth), current: labelMonth(frame.month),
            select: id => selectPair(frame.metric.network, id)},
        } : null);
      } else if (regionMode === "difference") {
        renderDifferences(frame, selections);
      } else {
        renderYear(frame, selections);
      }
    }

    region.addEventListener("toggle", () => {
      if (!region.open) {
        regionChart.hidden = true;
        showRegionalChart(null, null);
      }
      updateRegion();
      onSettings();
    });
    regionViews.addEventListener("click", event => {
      const button = event.target.closest("button");
      const next = button?.dataset.region;
      if (!next || button.disabled) return;
      if (next === "pollutants") {
        showMapCharts(true);
        comparePollutants();
        return;
      }
      regionMode = next;
      if (discoverMode()) {
        baselineMonth = baseline = undefined;
        if (scopeSelect.value === "auto" && !scope.isFixed()) scopeSelect.value = "global";
      }
      showRegionChart();
    });
    scopeShortcuts.addEventListener("click", event => {
      const selected = event.target.closest("button")?.dataset.scope;
      if (!selected) return;
      scopeSelect.value = selected;
      showRegionChart();
    });
    pollutantViews.addEventListener("click", event => {
      const next = event.target.closest("button")?.dataset.pollutantView;
      if (!next || next === pollutantView) return;
      pollutantView = next;
      stop();
      updateRegion();
      onSettings();
    });
    scopeSelect.addEventListener("change", showRegionChart);
    for (const control of [coverageUnit, differenceMeasure, meanPeriod]) control.addEventListener("change", () => {
      stop();
      updateRegion();
      onSettings();
    });

    function showRegionChart() {
      showMapCharts(true);
      setColorKey(false);
      region.open = true;
      stop();
      if (panel.hidden) {
        open(preferredMetric() || (isNetworkVisible("noaa") ? "noaa-ch4" : undefined), undefined, true);
      }
      updateRegion();
      onSettings();
    }

    function compareRegions() {
      if (!scope.comparisons().length) return;
      scopeSelect.value = "regions";
      showRegionChart();
    }

    function compareAreas(mode = "history", metricId) {
      setColorKey(false);
      scopeSelect.value = "compare";
      if (pollutantMode() && !panel.hidden) {
        comparePollutants();
        return;
      }
      regionMode = mode;
      region.open = true;
      stop();
      if (panel.hidden) open(metricId, undefined, true);
      updateRegion();
      onSettings();
    }

    function analyzeRegion() {
      setColorKey(false);
      if (panel.hidden) {
        scopeSelect.value = scope.isFixed() ? scope.active() : "global";
        regionMode = "history";
        open(scopeSelect.value === "global" && isNetworkVisible("noaa") ? "noaa-ch4" : undefined, undefined, true);
      }
      region.open = true;
      updateRegion();
      onSettings();
    }

    function showGlobalMean(id, month, linkedBaseline) {
      const current = metric && isNetworkVisible(metric.network) ? metric.id : undefined;
      scopeSelect.value = "global";
      regionMode = "mean";
      region.open = true;
      baselineMonth = undefined;
      open(id || current || (isNetworkVisible("noaa") ? "noaa-ch4" : undefined), month, true, linkedBaseline);
    }

    function showGlobalGrowth(id, month) {
      scopeSelect.value = "global";
      regionMode = "growth";
      region.open = true;
      open(id || "noaa-ch4", month, true);
    }

    function hideGlobalMean() {
      if (regionMode !== "mean" || !region.open) return;
      region.open = false;
      updateRegion();
    }

    function analyzeGeometry(key, metricId, {history = false} = {}) {
      setColorKey(false);
      scopeSelect.value = key;
      if (!history && pollutantMode() && !panel.hidden) {
        comparePollutants();
        return;
      }
      if (history || (!historyMode() && !discoverMode())) regionMode = "history";
      region.open = true;
      stop();
      if (panel.hidden || metricId && metricId !== metric?.id) open(metricId, undefined, true);
      updateRegion();
      onSettings();
    }

    function restoreGeometry() {
      if (scope.comparisons().length && (!linkedScope || linkedScope === "regions")) {
        scopeSelect.value = "regions";
        region.open = true;
        return;
      }
      if (!selectedGeometry(linkedScope) && !(linkedScope === "compare" && scope.regions().length === 2)) return;
      scopeSelect.value = linkedScope;
      regionMode = regionModes.includes(linkedChart) ? linkedChart : "history";
      region.open = true;
    }

    function comparePollutants() {
      if (!commonYears.length) return;
      setColorKey(false);
      if (panel.hidden && scopeSelect.value === "auto") {
        scopeSelect.value = scope.comparisons().length ? "regions"
          : selectedGeometry("rectangle") ? "rectangle" : selectedGeometry("picked") ? "picked"
          : scope.regions().length === 2 ? "compare" : scope.active() || "global";
      }
      regionMode = "pollutants";
      region.open = true;
      stop();
      baselineMonth = undefined;
      const next = pollutants.includes(metric) ? metric : pollutants[0];
      const targetYear = commonYears.includes(year) ? year : commonYears[0];
      if (panel.hidden) open(next.id, stamp(targetYear, 0), true);
      else if (next !== metric || year !== targetYear || currentFrame?.baselineMonth) load(next, targetYear, Number(slider.value), true);
      else {
        updateRegion();
        onSettings();
      }
    }

    const coordinates = bounds => [bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast()];

    function exportAttribution(frame, contributors, {stations, sources, citations}) {
      const sourceIds = new Set([...contributors].map(code => stations[code][frame.metric.variable]));
      const sourceUrls = [...new Set([...sourceIds].map(id => sources[id][1]))].join(" | ");
      const sourceCredits = [...new Set([...sourceIds].map(id => sources[id][2]))].join(" | ");
      const sourceCitations = [...new Set([...contributors].flatMap(code => citations[code] || []))].join(" | ");
      return [sourceUrls, sourceCredits, sourceCitations];
    }

    function yearExport(frame, {bounds, sites}, summary, attribution) {
      const [sourceUrls, sourceCredits, sourceCitations] = exportAttribution(frame, summary.contributors, attribution);
      return summary.series.map((row, index) => [frame.metric.network, frame.metric.variable, row.date,
        frame.baselineMonth, frame.metric.unit, row.value, row.low, row.high, row.count, sites.length,
        ...coordinates(bounds), index === 0 ? sourceUrls : "", index === 0 ? sourceCredits : "",
        index === 0 ? sourceCitations : "", row.coverage]);
    }

    regionCsv.addEventListener("click", async () => {
      const frame = currentFrame;
      if (!frame) return;
      if (discoverMode()) {
        discover.exportSummary();
        return;
      }
      if (referenceScope(frame.metric)) {
        if (historyPlot?.reference?.csv.length) {
          downloadCsv(`obshub-${frame.metric.id}-${scopeSelect.value}-reference-growth.csv`,
            ["region", "year", "growth_rate", "unit", "uncertainty", "growth_method", "noaa_release", "source_url"],
            historyPlot.reference.csv);
        }
        return;
      }
      if (pollutantMode()) {
        const plot = pollutantPlot;
        if (!plot?.results || downloading) return;
        const view = pollutantView;
        const seasonal = view === "seasonal";
        const fields = seasonal ? ["calendar_month", "mean_of_monthly_medians", "minimum", "maximum", "months", "first", "last", "mapped"]
          : ["month", "median", "p25", "p75", "reporting", "mapped"];
        downloading = true;
        regionCsv.disabled = true;
        regionCsv.textContent = "Preparing CSV…";
        try {
          const rows = await Promise.all(plot.results.map(async ({seriesFrame, selections, results}) => {
            const network = networks.find(item => item.id === seriesFrame.metric.network);
            const labels = selections.map(areaLabel);
            const attribution = await fetchJSON(network.monthly_credits);
            return results.flatMap(({series, bins, contributors}, index) => {
              const selection = selections[index];
              const metadata = exportAttribution(seriesFrame, contributors, attribution);
              const values = seasonal ? bins.map(bin => [bin.month, bin.value, bin.low, bin.high, bin.count, bin.start, bin.end])
                : series.map(row => [row.date, row.value, row.low, row.high, row.count]);
              return values.map((row, i) => [seriesFrame.metric.variable, network.label, labels[index],
                ...row, selection.sites.length, seriesFrame.metric.unit,
                ...coordinates(selection.bounds), ...(i ? ["", "", ""] : metadata)]);
            });
          }));
          downloadCsv(`obshub-o3-pm25-${commonYears.at(-1)}-${commonYears[0]}-${view}.csv`, ["variable", "network", "region", ...fields,
            "unit", "south", "west", "north", "east",
            "source_urls", "credits", "citations"], rows.flat());
          regionCsv.textContent = "CSV";
        } catch (error) {
          regionCsv.textContent = "CSV unavailable · Retry";
        } finally {
          downloading = false;
          updateRegion();
        }
        return;
      }
      const yearly = yearlyMode();
      const selections = getSelections(frame, yearly);
      const history = historyMode() ? regionMode : "";
      const aggregation = history === "mean" ? meanPeriod.value : "monthly";
      const gaps = regionMode === "difference" ? summarizeDifferences(frame, selections) : null;
      const summaries = yearly && !gaps ? selections.map(selection => summarizeYear(frame, selection)) : [];
      const multiple = selections.length > 1;
      const addedScope = scopeSelect.value === "regions";
      const id = selections[0].id;
      const prefix = scopeSelect.value === "latitude" ? "latitude" : addedScope ? "added-regions"
        : multiple ? (id === "north" ? "hemispheres" : "areas-ab")
        : selections[0].key ? selections[0].key.replace(":", "-").toLowerCase()
        : ["A", "B"].includes(id) ? `area-${id.toLowerCase()}` : id ||
        (geographicBounds[scopeSelect.value] ? scopeSelect.value : "view");
      const url = networks.find(network => network.id === frame.metric.network).monthly_credits;
      downloading = true;
      regionCsv.disabled = true;
      regionCsv.textContent = "Preparing CSV…";
      try {
        if (!credits.has(url)) credits.set(url, fetchJSON(url));
        const attribution = await credits.get(url);
        if (history) {
          const useMean = history === "mean";
          const growth = history === "growth";
          const noaaGrowth = growth && frame.metric.network === "noaa";
          const unit = growth ? `${frame.metric.unit}/year` : frame.metric.unit;
          const results = await Promise.all(selections.map(selection => historicalSummary(frame, selection, {mode: history})));
          const {years} = results[0];
          const seasonal = history === "seasonal";
          const fields = growth ? ["year", "growth_rate", "p25", "p75", noaaGrowth ? "stations_with_fitted_rate" : "paired_stations"]
            : aggregation !== "monthly" ? ["year", "period", "mean", "months"]
            : seasonal ? ["calendar_month", "mean_of_monthly_medians", "minimum", "maximum", "months", "first", "last"]
            : ["month", useMean ? "mean" : "median", "p25", "p75", "reporting"];
          const chart = aggregation === "monthly" ? history : aggregation.toLowerCase();
          downloadCsv(`obshub-${prefix}-${frame.metric.id}-${years[0]}-${years.at(-1)}-${chart}.csv`, [
            ...(multiple || addedScope ? ["area", "region"] : []),
            ...fields, "unit", "baseline_month", ...(noaaGrowth ? ["growth_method"] : []),
            "south", "west", "north", "east", "source_urls", "credits", "citations",
          ], results.flatMap(({series, bins, contributors}, index) => {
            const selection = selections[index];
            const metadata = exportAttribution(frame, contributors, attribution);
            const values = aggregation !== "monthly" ? meanPeriodRows(series, aggregation).map(row => [row.date, aggregation, row.value, row.count])
              : seasonal ? bins.map(bin => [bin.month, bin.value, bin.low, bin.high, bin.count, bin.start, bin.end])
              : series.map(row => [row.date, row.value, row.low, row.high, row.count]);
            return values.map((row, offset) => [...(multiple || addedScope ? [selection.id, selection.name || ""] : []),
              ...row, unit, growth ? "" : frame.baselineMonth || "",
              ...(noaaGrowth ? ["station_deseasonalized_january_to_january"] : []), ...coordinates(selection.bounds),
              ...(offset ? ["", "", ""] : metadata)]);
          }));
        } else if (gaps) {
          const metadata = exportAttribution(frame, gaps.contributors, attribution);
          const [areaA, areaB] = selections;
          downloadCsv(`obshub-areas-ab-${frame.metric.id}-${frame.month.slice(0, 4)}-difference.csv`, [
            "network", "variable", "month", "unit", "median_a", "median_b", "median_difference",
            "reporting_a", "mapped_a", "reporting_b", "mapped_b", "coverage_percent_a", "coverage_percent_b", "coverage_difference_pp",
            "south_a", "west_a", "north_a", "east_a", "south_b", "west_b", "north_b", "east_b", "source_urls", "credits", "citations",
          ], gaps.rows.map(({date, a, b, medianGap, coverageGap}, index) => [
            frame.metric.network, frame.metric.variable, date, frame.metric.unit, a.value, b.value, medianGap,
            a.count, areaA.sites.length, b.count, areaB.sites.length, a.coverage, b.coverage, coverageGap,
            ...coordinates(areaA.bounds), ...coordinates(areaB.bounds), ...(index ? ["", "", ""] : metadata),
          ]));
        } else if (yearly) {
          const rows = selections.flatMap((selection, index) => yearExport(frame, selection, summaries[index], attribution)
            .map(row => addedScope ? [selection.id, selection.name, ...row] : multiple ? [selection.id, ...row] : row));
          downloadCsv(`obshub-${prefix}-${frame.metric.id}-${frame.month.slice(0, 4)}-trend.csv`, [
            ...(addedScope ? ["area", "region"] : multiple ? ["area"] : []),
            "network", "variable", "month", "baseline_month", "unit", "median", "p25", "p75", "reporting_or_paired",
            "stations_in_selection", "south", "west", "north", "east", "source_urls", "credits", "citations", "coverage_percent",
          ], rows);
        } else {
          const {stations, sources, citations} = attribution;
          const sites = selections[0].sites.filter(([code]) => Number.isFinite(frame.values[code]));
          const rows = sites.map(([code, site]) => {
            const [program, source, credit] = sources[stations[code][frame.metric.variable]];
            return [
              code, site.name, site.lat, site.lon, program, frame.metric.variable, frame.month,
              frame.observed[code], frame.metric.unit, frame.baselineMonth, frame.baseline?.[code],
              frame.baselineMonth ? frame.values[code] : "", source, credit, citations[code]?.join(" | "),
            ];
          });
          downloadCsv(`obshub-${prefix}-${frame.metric.id}-${frame.month}.csv`, [
            "station_id", "station_name", "lat", "lon", "network", "variable", "month", "value", "unit",
            "baseline_month", "baseline_value", "change", "source_url", "credit", "citations",
          ], rows);
        }
        regionCsv.textContent = "CSV";
      } catch (error) {
        credits.delete(url);
        regionCsv.textContent = "CSV unavailable · Retry";
      } finally {
        downloading = false;
        updateRegion();
      }
    });

    function paint() {
      renderRequest = undefined;
      if (!frames || panel.hidden) return;
      const index = loadedGrowth ? 0 : Number(slider.value);
      const month = stamp(year, index);
      const anomaly = discoverMode() && region.open;
      const observed = loadedGrowth ? Object.fromEntries(Object.entries(stationRates).flatMap(([code, rates]) => {
        const rate = rates.find(([date]) => date === year);
        return rate ? [[code, rate[1]]] : [];
      })) : frames[index];
      const values = anomaly ? discover.mapValues(metric, month) : baselineMonth ? Object.fromEntries(Object.entries(observed)
        .filter(([code]) => Number.isFinite(baseline?.[code]))
        .map(([code, value]) => [code, difference(value, baseline[code])])) : observed;
      const label = loadedGrowth ? year : labelMonth(month);
      const unit = loadedGrowth ? `${metric.unit}/year` : metric.unit;
      date.textContent = label;
      colorTitle.textContent = `${metric.name} · ${anomaly ? "Anomaly · " : loadedGrowth ? "Annual growth · " : ""}${label}`;
      slider.setAttribute("aria-valuetext", baselineMonth ? `${label}, compared with ${labelMonth(baselineMonth)}` : label);
      status.textContent = metric.reference_only ? "NOAA reference available for global and hemispheric growth. No mapped stations in this series."
        : anomaly ? `${label} · ${number.format(Object.keys(values).length)} station anomalies · ${unit}`
        : loadedGrowth ? `${label} · ${number.format(Object.keys(observed).length)} stations with fitted growth · ${unit}`
        : baselineMonth
        ? `${number.format(Object.keys(values).length)} paired · vs ${labelMonth(baselineMonth)} · ${metric.unit}`
        : `${number.format(Object.keys(values).length)} reporting · ${metric.unit}`;
      changeButton.disabled = loadedGrowth || (!baselineMonth && !Object.keys(observed).length);
      previousMonth.disabled = loadedGrowth || index === 0;
      nextMonth.disabled = loadedGrowth || index === 11;
      currentFrame = {metric, month, year, unit, values, observed, baselineMonth, baseline, growth: loadedGrowth, stationRates, anomaly,
        scale: scale(metric, Boolean(baselineMonth) || anomaly, loadedGrowth)};
      if (regionMode === "paired" && !baselineMonth) regionMode = "distribution";
      onFrame(currentFrame);
      updateRegion();
    }

    function schedulePaint() {
      if (renderRequest === undefined) renderRequest = requestAnimationFrame(paint);
    }

    function fetchReplayData(url) {
      if (!files.has(url)) files.set(url, fetchJSON(url).catch(error => {
        files.delete(url);
        throw error;
      }));
      return files.get(url);
    }

    function fetchYear(targetYear, targetMetric = metric) {
      if (targetMetric.reference_only) return Promise.resolve(Array.from({length: 12}, () => ({})));
      const data = fetchReplayData(targetMetric.years[targetYear]);
      if (!targetMetric.programStations) return data;
      const eligible = targetMetric.programStations;
      return data.then(frames => frames.map(frame =>
        Object.fromEntries(Object.entries(frame).filter(([code]) => eligible.has(code)))));
    }

    async function load(next, targetYear, targetMonth, keepStation = false, latest = false) {
      const request = ++revision;
      const previous = metric;
      metric = next;
      const referenceOnly = Boolean(metric.reference_only);
      if (referenceOnly) {
        baselineMonth = undefined;
        panel.removeAttribute("data-change");
        regionMode = "growth";
        setColorKey(false);
        region.open = true;
      }
      loadedGrowth = Boolean(noaaGrowthMode());
      if (loadedGrowth) {
        baselineMonth = undefined;
        setColorKey(false);
        region.open = true;
      }
      button.textContent = loadedGrowth ? "Growth map" : "Monthly map";
      yearList.closest(".replay-year-row").hidden = referenceOnly;
      slider.closest(".replay-controls").hidden = referenceOnly || loadedGrowth;
      byId("replay-year-label").textContent = loadedGrowth ? "Growth year" : "Year";
      legend.hidden = referenceOnly || (loadedGrowth && !metric.growth_breaks);
      missingLabel.hidden = referenceOnly;
      frames = undefined;
      stationRates = undefined;
      currentFrame = undefined;
      if (baselineMonth && !Object.hasOwn(metric.years, baselineMonth.slice(0, 4))) baselineMonth = undefined;
      baseline = undefined;
      stop();
      onFrame(null);
      slider.disabled = play.disabled = previousMonth.disabled = nextMonth.disabled = changeButton.disabled = true;
      date.textContent = "";
      colorTitle.textContent = metric.name;
      slider.removeAttribute("aria-valuetext");
      if (metric.network === "ndep") {
        depositionNetwork.value = metric.program || "";
        filterVariables(metric.network);
      }
      metricChoices(metric.id);
      metricMethod.hidden = !metric.method;
      metricMethod.textContent = metric.method || "";
      replayDataset.textContent = metric.program
        ? `${metric.program} · ${number.format(metric.stations.length)} stations`
        : `${networkLabels.get(metric.network)} · ${datasetSummary(metric.network)}`;
      const years = loadedGrowth && metric.growth_years?.length ? metric.growth_years
        : pollutantMode() ? commonYears : Object.keys(metric.years).sort((a, b) => Number(b) - Number(a));
      year = years.includes(targetYear) ? targetYear : years[0];
      yearSelect.replaceChildren(...years.map(value => new Option(value, value, false, value === year)));
      if (yearList.children.length !== years.length ||
          [...yearList.children].some((button, index) => button.dataset.year !== years[index])) {
        yearList.replaceChildren(...years.map(value => {
          const button = document.createElement("button");
          button.type = "button";
          button.dataset.year = button.textContent = value;
          return button;
        }));
      }
      markChoice(yearList, "year", year);
      status.textContent = loadedGrowth ? "Loading annual growth rates…" : "Loading monthly observations…";
      if (!legend.hidden) renderLegend();
      updateRegion();
      try {
        const pinned = baselineMonth;
        const [data, ready, comparison] = await Promise.all([
          loadedGrowth ? metric.annual_growth ? fetchReplayData(metric.annual_growth) : {} : fetchYear(year),
          onPrepare(metric, previous, keepStation), pinned && fetchYear(pinned.slice(0, 4)),
        ]);
        if (request !== revision) return;
        if (!ready) throw new Error("Station network unavailable");
        frames = loadedGrowth ? [] : data;
        stationRates = loadedGrowth ? data : undefined;
        baseline = pinned ? comparison[monthIndex(pinned)] : undefined;
        const defaultMonth = latest ? frames.findLastIndex(values => Object.keys(values).length)
          : frames.findIndex(values => Object.keys(values).length);
        slider.value = String(Number.isInteger(targetMonth) && targetMonth >= 0 && targetMonth < 12
          ? targetMonth : Math.max(0, defaultMonth));
        slider.disabled = play.disabled = loadedGrowth;
        paint();
      } catch (error) {
        if (request !== revision) return;
        status.textContent = loadedGrowth ? "Annual growth rates unavailable. Select the variable again to retry."
          : "Monthly observations unavailable. Reopen the monthly map to retry.";
      }
    }

    function setColorKey(show) {
      panel.toggleAttribute("data-color-key", show);
      colorKey.hidden = !show;
      if (show) region.open = false;
    }

    function open(id, month, keepStation = false, linkedBaseline, compact = false) {
      const requested = metrics.find(item => item.id === id);
      const preferred = metrics.find(item => item.id === preferredMetric());
      const previous = metric && isNetworkVisible(metric.network) ? metric : undefined;
      const next = pollutantMode() ? (pollutants.includes(requested) ? requested : pollutants[0])
        : requested || preferred || previous || metrics.find(item => isNetworkVisible(item.network)) || metrics[0];
      if (!next) return;
      const same = next === metric;
      if (!requested && metric && !previous) baselineMonth = undefined;
      const nextYear = validMonth(month) ? month.slice(0, 4) : same ? year : undefined;
      const nextMonth = validMonth(month) ? monthIndex(month) : same ? Number(slider.value) : undefined;
      if (validMonth(linkedBaseline) && !pollutantMode() && !discoverMode()) baselineMonth = linkedBaseline;
      setColorKey(compact);
      panel.hidden = false;
      button.setAttribute("aria-pressed", "true");
      load(next, nextYear, nextMonth, keepStation);
    }

    function showNetwork(network, compact) {
      filterVariables(network.id);
      const variants = rankedMetrics.filter(item => item.network === network.id && !item.program);
      const next = [network.default_map_variable, ...(network.preferred || [])]
        .map(variable => variants.find(item => item.variable === variable)).find(Boolean) || variants[0];
      if (!next) return;
      if (network.id === "noaa") {
        showGlobalGrowth(next.id);
        return;
      }
      if (pollutantMode() && (compact || !pollutants.includes(next))) regionMode = "history";
      baselineMonth = undefined;
      setColorKey(compact);
      panel.hidden = false;
      button.setAttribute("aria-pressed", "true");
      load(next, undefined, undefined, true, true);
    }

    function close() {
      revision += 1;
      chartFilterChange = undefined;
      stop();
      panel.hidden = true;
      setColorKey(false);
      button.setAttribute("aria-pressed", "false");
      currentFrame = undefined;
      metricChoices();
      regionChart.hidden = true;
      showRegionalChart(null, null);
      updateRegion();
      onFrame(null);
    }

    button.addEventListener("click", () => {
      if (panel.hidden) open();
      else if (!colorKey.hidden) {
        setColorKey(false);
        updateRegion();
        onSettings();
      } else close();
    });
    byId("replay-dismiss").addEventListener("click", () => {
      close();
      button.focus({preventScroll: true});
    });
    function chooseMetric(next) {
      if (!next) return;
      showMapCharts();
      if (!panel.hidden && next === metric) return;
      if (next.network !== metric?.network || next.program !== metric?.program) onDatasetChoice(next);
      if (pollutantMode() && !pollutants.includes(next)) regionMode = "history";
      if (panel.hidden || !colorKey.hidden) {
        setColorKey(true);
        panel.hidden = false;
        button.setAttribute("aria-pressed", "true");
        load(next, undefined, undefined, false, true);
        return;
      }
      const sharedYear = Object.hasOwn(next.years, year);
      load(next, year, sharedYear ? Number(slider.value) : undefined, pollutantMode());
    }
    depositionNetwork.addEventListener("change", () => {
      metricSearch.value = "";
      const options = metricChoices(metric?.id);
      const next = options.find(item => item.variable === metric?.variable) || options[0];
      if (next) chooseMetric(next);
    });
    metricSelect.addEventListener("change", () => {
      chooseMetric(metricsById.get(metricSelect.value));
    });
    metricSearch.addEventListener("input", () => metricChoices(panel.hidden ? undefined : metric?.id));
    metricSearch.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      chooseMetric(metricChoices(panel.hidden ? undefined : metric?.id)[0]);
    });
    yearSelect.addEventListener("change", () => load(metric, yearSelect.value, Number(slider.value)));
    yearList.addEventListener("click", event => {
      const next = event.target.closest("button")?.dataset.year;
      if (next && next !== year) load(metric, next, Number(slider.value));
    });
    changeButton.addEventListener("click", () => {
      if (!currentFrame || currentFrame.growth) return;
      stop();
      const pin = !baselineMonth;
      baselineMonth = pin ? currentFrame.month : undefined;
      baseline = pin ? currentFrame.observed : undefined;
      renderLegend();
      paint();
    });
    slider.addEventListener("input", () => { stop(); schedulePaint(); });
    function start() {
      if (Number(slider.value) === 11) {
        slider.value = String(Math.max(0, frames.findIndex(values => Object.keys(values).length)));
        schedulePaint();
      }
      play.textContent = "Pause";
      timer = setInterval(() => {
        slider.value = String(Number(slider.value) + 1);
        schedulePaint();
        if (Number(slider.value) === 11) stop();
      }, 900 / Number(speed.value));
    }
    play.addEventListener("click", () => {
      if (timer === undefined) start();
      else stop();
    });
    function selectMonth(index) {
      if (!frames || panel.hidden || !Number.isInteger(index) || index < 0 || index >= frames.length) return;
      stop();
      if (renderRequest !== undefined) cancelAnimationFrame(renderRequest);
      slider.value = String(index);
      paint();
    }
    for (const [button, delta] of [[previousMonth, -1], [nextMonth, 1]]) button.addEventListener("click", () => {
      selectMonth(Number(slider.value) + delta);
    });
    speed.addEventListener("change", () => {
      if (timer !== undefined) {
        stop();
        start();
      }
      onSettings();
    });
    document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); });

    return {open, close, showNetwork, filterVariables, pause: stop, updateRegion, compareAreas, compareRegions, comparePollutants,
      analyzeRegion, showGlobalMean, showGlobalGrowth, hideGlobalMean, analyzeGeometry, restoreGeometry,
      compact: () => !colorKey.hidden,
      labelMonth, color, format: formatValue, signed: formatChange,
      settings: () => ({region: region.open ? regionMode : "", speed: speed.value,
        coverage: coverageUnit.value, difference: differenceMeasure.value, regionScope: scopeSelect.value, pollutantView,
        meanPeriod: meanPeriod.value, discover: discoverMode() && region.open ? discover.settings() : undefined}),
      current: () => panel.hidden ? undefined : metric};
  };
})();
