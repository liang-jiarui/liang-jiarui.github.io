(() => {
  "use strict";

  const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const minimumBaseline = (start, end) => Math.min(3, Number(end) - Number(start) + 1);
  const monthIndex = date => Number(date.slice(5)) - 1;
  const inYears = (year, first, last) => year >= first && year <= last;
  const stamp = (year, index) => `${year}-${String(index + 1).padStart(2, "0")}`;
  const precision = new Intl.NumberFormat("en", {maximumSignificantDigits: 5});
  const fmt = value => Number.isFinite(value) ? precision.format(value) : "—";

  function stationAnomalies(period, selections, snapshots) {
    const {baseStart, baseEnd, start, end} = period;
    const minimum = minimumBaseline(baseStart, baseEnd);
    const expectedYears = Number(end) - Number(start) + 1;
    const baseline = new Map();
    const required = new Set(selections.flatMap(selection => selection.sites.map(([code]) => code)));
    const frames = new Map();
    for (const [year, months] of snapshots) {
      if (inYears(year, start, end)) {
        for (const [index, frame] of months.entries()) frames.set(stamp(year, index), frame);
      }
      const inBaseline = inYears(year, baseStart, baseEnd);
      const inAnalysis = inYears(year, start, end);
      for (const [index, frame] of months.entries()) {
        for (const [code, value] of Object.entries(frame)) {
          if (!required.has(code) || !Number.isFinite(value)) continue;
          if (!baseline.has(code)) baseline.set(code, Array.from({length: 12}, () => ({sum: 0, count: 0, used: 0})));
          const bin = baseline.get(code)[index];
          if (inBaseline) {
            bin.sum += value;
            bin.count += 1;
          }
          if (inAnalysis) bin.used += 1;
        }
      }
    }

    function values(selection, date) {
      const frame = frames.get(date);
      if (!frame) return [];
      const index = monthIndex(date);
      return selection.sites.flatMap(([code, site]) => {
        const bin = baseline.get(code)?.[index];
        if (!bin || bin.count < minimum || !Number.isFinite(frame[code])) return [];
        const normal = bin.sum / bin.count;
        return [{code, site, normal, count: bin.count, observed: frame[code], anomaly: frame[code] - normal,
          shared: bin.used === expectedYears}];
      });
    }

    function summarize(date, rows) {
      const sorted = rows.map(row => row.anomaly).sort((a, b) => a - b);
      const quantile = fraction => {
        const at = (sorted.length - 1) * fraction;
        const low = Math.floor(at);
        return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low);
      };
      return sorted.length ? {date, value: mean(sorted), count: sorted.length, low: quantile(.25), high: quantile(.75)}
        : {date, count: 0};
    }

    const groups = selections.map(selection => {
      const all = [];
      const shared = [];
      for (const date of frames.keys()) {
        const rows = values(selection, date);
        all.push(summarize(date, rows));
        shared.push(summarize(date, rows.filter(row => row.shared)));
      }
      return {...selection, all, shared};
    });
    return {groups, values, frames, minimum};
  }

  function climateAnomalies(rows, {baseStart, baseEnd}) {
    const monthly = rows.filter(row => /^\d{4}-\d{2}$/.test(row.date) && Number.isFinite(row.value));
    const bins = Array.from({length: 12}, () => []);
    for (const row of monthly) {
      if (inYears(row.date.slice(0, 4), baseStart, baseEnd)) bins[monthIndex(row.date)].push(row.value);
    }
    const threshold = minimumBaseline(baseStart, baseEnd);
    return monthly.flatMap(({date, value}) => {
      const bin = bins[monthIndex(date)];
      return bin.length >= threshold ? [{date, value: value - mean(bin), count: bin.length}] : [];
    });
  }

  function pearson(points) {
    if (points.length < 3) return undefined;
    const x = mean(points.map(point => point.x));
    const y = mean(points.map(point => point.y));
    let xx = 0;
    let yy = 0;
    let xy = 0;
    for (const point of points) {
      const dx = point.x - x;
      const dy = point.y - y;
      xx += dx * dx;
      yy += dy * dy;
      xy += dx * dy;
    }
    return xx && yy ? xy / Math.sqrt(xx * yy) : undefined;
  }

  window.createObservationDiscover = ({metrics, indicators, fetchYear, fetchData, getSelections, labelMonth, showChart,
    onMapChange, onSettings, selectMonth, selectStation, downloadCsv, sourceFor, runMethane, showGrowth, setSummary, summaryCsv}) => {
    const byId = id => document.getElementById(id);
    const controls = byId("discover-controls");
    const baseStart = byId("discover-base-start");
    const baseEnd = byId("discover-base-end");
    const start = byId("discover-start");
    const end = byId("discover-end");
    const cohort = byId("discover-cohort");
    const pair = byId("discover-pair");
    const status = byId("discover-status");
    const events = byId("discover-event-list");
    const eventDetails = byId("discover-events");
    const stationDetails = byId("discover-stations");
    const stationList = byId("discover-station-list");
    const stationCsv = byId("discover-month-csv");
    const pairCsv = byId("discover-pair-csv");
    const growth = byId("discover-growth");
    let preferred = {};
    let configured;
    let request;
    let current;

    function settings() {
      return {baseStart: baseStart.value, baseEnd: baseEnd.value, start: start.value, end: end.value,
        cohort: cohort.value, pair: pair.value};
    }

    function configure(metric) {
      if (configured === metric) return;
      const from = configured ? settings() : preferred;
      configured = metric;
      const years = Object.keys(metric.years).sort();
      const latest = Number(years.at(-1));
      const firstAnalysis = years.find(year => Number(year) >= latest - 9) || years[0];
      const earlier = years.filter(year => year < firstAnalysis);
      const lastBase = earlier.at(-1) || years.at(-1);
      const firstBase = years.find(year => Number(year) >= Number(lastBase) - 29) || years[0];
      for (const [control, key, fallback] of [[baseStart, "baseStart", firstBase], [baseEnd, "baseEnd", lastBase],
        [start, "start", firstAnalysis], [end, "end", years.at(-1)]]) {
        const selected = years.includes(from[key]) ? from[key] : fallback;
        control.replaceChildren(...years.map(year => new Option(year, year, false, year === selected)));
      }
      cohort.value = ["available", "shared", "both"].includes(from.cohort) ? from.cohort : "available";
      const sameNetwork = metrics.filter(item => item !== metric && item.network === metric.network
        && item.program === metric.program && !item.reference_only);
      pair.replaceChildren(new Option("No paired variable", ""),
        ...sameNetwork.map(item => new Option(item.label, item.id)),
        ...indicators.map(item => new Option(item.label, item.id)));
      if ([...pair.options].some(option => option.value === from.pair)) pair.value = from.pair;
      growth.hidden = !(metric.network === "noaa" && metric.reference_growth);
    }

    const sample = plot => plot.period.cohort === "shared" ? "shared" : "all";
    const sampleLabel = key => key === "shared" ? "Shared stations" : "Available stations";
    const chosenSamples = plot => plot.period.cohort === "both" ? ["all", "shared"] : [sample(plot)];

    function traces(plot) {
      return plot.data.groups.flatMap((group, index) => chosenSamples(plot).map(key => ({
        label: plot.period.cohort === "both" ? `${group.label} · ${sampleLabel(key)}` : group.label,
        color: group.color, dashed: plot.period.cohort === "both" ? key === "shared" : index % 2 === 1,
        total: group.sites.length, series: group[key].map(row => ({
          ...row, coverage: group.sites.length ? row.count / group.sites.length * 100 : undefined,
        })),
      })));
    }

    function chartOptions(plot) {
      const {metric, period, data} = plot;
      const series = traces(plot);
      const options = {unit: metric.unit, time_controls: false};
      if (series.some(trace => trace.series.some(row => row.count))) options.area_comparison = {
        title: `Monthly anomalies · ${metric.name}`, traces: series, zero: true, valueLabel: "Mean anomaly",
        countLabel: "Stations", select: date => selectDate(plot, date),
        note: `${period.start}–${period.end} · Station values minus their ${period.baseStart}–${period.baseEnd} same-month mean (≥${data.minimum} observations). Equal station weights. Shading marks the station interquartile range.`,
      };
      const paired = plot.paired;
      if (paired?.points.length) options.paired = {
        title: `Paired monthly anomalies · ${paired.label}`, points: paired.points, select: id => {
          const point = paired.points[Number(id)];
          selectDate(plot, point.date, point.group);
        },
        base: paired.label, current: metric.name, baseUnit: paired.unit, independentAxes: true,
        note: `Matched calendar months · ${sampleLabel(sample(plot))} · Pearson r · ${paired.summary}`,
      };
      return options.area_comparison || options.paired ? options : null;
    }

    function selectDate(plot, date, group) {
      if (request !== plot || !plot.data.frames.has(date)) return;
      plot.group = group || plot.group;
      stationDetails.open = true;
      if (plot.month === date) showStations(plot, date);
      else selectMonth(date);
    }

    function renderEvents(plot) {
      const key = sample(plot);
      const ranked = plot.data.groups.flatMap(group => group[key].filter(row => row.count).map(row => ({row, group})))
        .sort((a, b) => Math.abs(b.row.value) - Math.abs(a.row.value)).slice(0, 12);
      events.replaceChildren(...ranked.map(({row, group}) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = `${labelMonth(row.date)} · ${group.label} · ${fmt(row.value)} ${plot.metric.unit} · n=${row.count}`;
        button.addEventListener("click", () => selectDate(plot, row.date, group.id));
        item.append(button);
        return item;
      }));
      eventDetails.hidden = !ranked.length;
    }

    function showStations(plot, date) {
      const group = plot.data.groups.find(item => item.id === plot.group) || plot.data.groups[0];
      const key = sample(plot);
      const rows = plot.data.values(group, date).filter(row => key !== "shared" || row.shared)
        .sort((a, b) => Math.abs(b.anomaly) - Math.abs(a.anomaly));
      plot.stationExport = {group, date, rows};
      stationCsv.disabled = !rows.length;
      const label = document.createElement("label");
      label.className = "sidebar-field";
      label.textContent = "Region";
      const select = document.createElement("select");
      select.append(...plot.data.groups.map(item => new Option(item.label, item.id, false, item === group)));
      select.addEventListener("change", () => {
        plot.group = select.value;
        showStations(plot, date);
        stationList.querySelector("select").focus();
      });
      label.append(select);
      const heading = document.createElement("p");
      heading.textContent = `${labelMonth(date)} · ${rows.length} / ${group.sites.length} stations · ${sampleLabel(key)}`;
      const list = document.createElement("ol");
      for (const row of rows.slice(0, 30)) {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = `${row.code} · ${row.site.name} · ${fmt(row.anomaly)} ${plot.metric.unit}`;
        button.addEventListener("click", () => selectStation(plot.metric.network, row.code));
        item.append(button);
        list.append(item);
      }
      if (rows.length > 30) heading.append(" · 30 largest shown");
      stationList.replaceChildren(label, heading, list);
      stationDetails.hidden = false;
    }

    async function loadData(metric, period, selections) {
      const years = Object.keys(metric.years).sort().filter(year => inYears(year, period.baseStart, period.baseEnd)
        || inYears(year, period.start, period.end));
      const snapshots = await Promise.all(years.map(async year => [year, await fetchYear(year, metric)]));
      return stationAnomalies(period, selections, snapshots);
    }

    async function loadPair(plot) {
      const {period, data} = plot;
      const metric = metrics.find(item => item.id === period.pair);
      const indicator = indicators.find(item => item.id === period.pair);
      const key = sample(plot);
      let indicatorRows;
      let series;
      let unit;
      if (indicator) {
        const variable = await fetchData(indicator.url);
        indicatorRows = climateAnomalies(variable.series || [], period);
        unit = variable.unit;
      } else if (metric) {
        series = (await loadData(metric, period, getSelections(metric))).groups;
        unit = metric.unit;
      } else return;
      const points = [];
      const summary = [];
      for (const group of data.groups) {
        const pairedRows = indicatorRows || series.find(item => item.id === group.id)?.[key] || [];
        const byDate = new Map(pairedRows.map(row => [row.date, row]));
        const matched = group[key].flatMap(row => {
          const other = byDate.get(row.date);
          if (!Number.isFinite(row.value) || !Number.isFinite(other?.value)) return [];
          return [{date: row.date, group: group.id, label: `${group.label} · ${labelMonth(row.date)}`, region: group.label,
            x: other.value, y: row.value, xCount: other.count, yCount: row.count, color: group.color}];
        });
        for (const point of matched) {
          point.id = String(points.length);
          points.push(point);
        }
        const r = pearson(matched);
        if (matched.length) summary.push(`${group.label}: n=${matched.length}${Number.isFinite(r) ? `, r=${r.toFixed(2)}` : ""}`);
      }
      return {points, unit, label: indicator?.label || metric.label, source: indicator?.source || sourceFor(metric),
        baselineCount: Boolean(indicator), summary: summary.join(" · ")};
    }

    function display(plot) {
      const {period, data} = plot;
      const scopeNote = `Shared stations have a baseline and report that calendar month in every analysis year.`;
      const mapNote = period.cohort === "both" ? "Map and stations show the available sample." : "";
      const paired = plot.pairStatus || (plot.paired?.points.length ? (plot.paired.baselineCount
        ? "The paired indicator uses its published geographic coverage."
        : "Each variable is aggregated within the selected region before pairing by date.") : "");
      status.textContent = [scopeNote, mapNote, paired].filter(Boolean).join(" ");
      showChart(plot, chartOptions(plot), "No station anomalies for these years and this station sample.");
      summaryCsv.disabled = !traces(plot).some(trace => trace.series.some(row => row.count));
      pairCsv.disabled = !plot.paired?.points.length;
      renderEvents(plot);
      showStations(plot, plot.month);
      setSummary(`${period.baseStart}–${period.baseEnd} baseline · ${period.start}–${period.end} analysis · ≥${data.minimum} baseline observations per calendar month`);
    }

    function invalidate() {
      request = current = undefined;
      eventDetails.hidden = stationDetails.hidden = true;
      stationCsv.disabled = pairCsv.disabled = summaryCsv.disabled = true;
    }

    async function update(metric, month) {
      configure(metric);
      const period = settings();
      const selections = getSelections(metric);
      const key = JSON.stringify([metric.id, period, selections.map(item => [item.id, item.label, item.sites.map(([code]) => code)])]);
      if (request?.key === key) {
        if (request.month !== month) {
          request.month = month;
          if (current === request) showStations(current, month);
        }
        return;
      }
      invalidate();
      const plot = {key, metric, period, month};
      request = plot;
      onMapChange();
      if (period.baseStart > period.baseEnd || period.start > period.end) {
        status.textContent = "Choose a start year on or before the end year.";
        showChart(null, null, status.textContent);
        return;
      }
      status.textContent = "Loading station climatology and monthly anomalies…";
      showChart(null, null, status.textContent);
      try {
        plot.data = await loadData(metric, period, selections);
        if (request !== plot) return;
        current = plot;
        if (period.pair) plot.pairStatus = "Loading paired monthly values…";
        display(plot);
        onMapChange();
        if (!period.pair) return;
      } catch (error) {
        if (request !== plot) return;
        status.textContent = "Station monthly data could not be loaded.";
        const retry = document.createElement("button");
        retry.type = "button";
        retry.textContent = "Retry";
        retry.addEventListener("click", () => { invalidate(); onSettings(); });
        status.append(" ", retry);
        showChart(null, null, "Station monthly data could not be loaded.");
        return;
      }
      try {
        plot.paired = await loadPair(plot);
        plot.pairStatus = plot.paired?.points.length ? "" : "No paired months with enough baseline observations.";
      } catch (error) {
        plot.pairStatus = "Paired data could not be loaded. Choose the variable again to retry.";
      }
      if (request === plot) display(plot);
    }

    function settingsColumns(plot) {
      const {baseStart, baseEnd, start, end} = plot.period;
      return [plot.metric.id, plot.metric.unit, baseStart, baseEnd, start, end, plot.data.minimum, sourceFor(plot.metric)];
    }
    const settingHeaders = ["variable", "unit", "baseline_start", "baseline_end", "analysis_start", "analysis_end", "minimum_baseline_months", "source"];
    const bounds = ({bounds: region}) => [region.getSouth(), region.getWest(), region.getNorth(), region.getEast()];
    const boundsHeaders = ["south", "west", "north", "east"];

    stationCsv.addEventListener("click", () => {
      if (!current?.stationExport?.rows.length) return;
      const {group, date, rows} = current.stationExport;
      downloadCsv(`obshub-${current.metric.id}-stations-${date}.csv`, [...settingHeaders, "region", "sample", "month", "station_id",
        "station_name", "lat", "lon", "observed", "same_month_baseline", "baseline_count", "anomaly", "shared_station"],
      rows.map(row => [...settingsColumns(current), group.label, sampleLabel(sample(current)), date, row.code, row.site.name, row.site.lat, row.site.lon,
        row.observed, row.normal, row.count, row.anomaly, row.shared]));
    });
    pairCsv.addEventListener("click", () => {
      const paired = current?.paired;
      if (!paired?.points.length) return;
      downloadCsv(`obshub-${current.metric.id}-paired-anomalies.csv`, [...settingHeaders, "paired_variable", "paired_unit",
        "paired_source", "region", "month", "sample", "paired_anomaly", paired.baselineCount ? "paired_baseline_count" : "paired_stations",
        "anomaly", "stations"], paired.points.map(point => [...settingsColumns(current), current.period.pair, paired.unit,
        paired.source, point.region, point.date, sampleLabel(sample(current)), point.x, point.xCount, point.y, point.yCount]));
    });
    function exportSummary() {
      if (!current) return;
      downloadCsv(`obshub-${current.metric.id}-anomalies.csv`, [...settingHeaders, "region", "sample", "month", "mean_anomaly",
        "p25", "p75", "stations", "mapped_stations", "coverage_percent", "region_key", ...boundsHeaders], current.data.groups.flatMap(group =>
        chosenSamples(current).flatMap(key => group[key].map(row => [...settingsColumns(current), group.label, sampleLabel(key),
          row.date, row.value, row.low, row.high, row.count, group.sites.length,
          group.sites.length ? row.count / group.sites.length * 100 : undefined, group.key || group.id, ...bounds(group)]))));
    }

    for (const control of [baseStart, baseEnd, start, end, cohort, pair]) control.addEventListener("change", onSettings);
    byId("discover-methane").addEventListener("click", () => {
      configured = undefined;
      preferred = {baseStart: "1990", baseEnd: "2019", start: "2019", end: "2020", cohort: "both"};
      runMethane();
    });
    growth.addEventListener("click", showGrowth);

    return {update, exportSummary, settings,
      restore(options) { preferred = options; },
      wait(metric) {
        if (request?.metric === metric) return;
        invalidate();
        status.textContent = "Waiting for monthly observations…";
        showChart(null, null, status.textContent);
      },
      setActive(active) {
        controls.hidden = !active;
        if (!active && request) invalidate();
      },
      mapValues(metric, date) {
        if (!current || current.metric !== metric) return {};
        const key = sample(current);
        return Object.fromEntries(current.data.groups.flatMap(group => current.data.values(group, date)
          .filter(row => key !== "shared" || row.shared).map(row => [row.code, row.anomaly])));
      },
    };
  };
})();
