(() => {
  "use strict";

  const number = new Intl.NumberFormat("en", {maximumFractionDigits: 1});
  const radians = Math.PI / 180;

  // Draw the shorter spherical path without connecting the two edges of the map.
  function greatCircle(start, end) {
    function vector({lat, lng}) {
      const longitude = lng * radians;
      const latitude = lat * radians;
      return [Math.cos(latitude) * Math.cos(longitude), Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude)];
    }
    const a = vector(start);
    const b = vector(end);
    const dot = Math.max(-1, Math.min(1, a.reduce((sum, value, i) => sum + value * b[i], 0)));
    let tangent = b.map((value, i) => value - dot * a[i]);
    if (Math.hypot(...tangent) < 1e-8) {
      if (dot > 0) return [[start.wrap(), end.wrap()]];
      const axis = Math.abs(a[2]) < 0.9 ? 2 : 0;
      tangent = a.map((value, i) => Number(i === axis) - a[axis] * value);
    }
    const length = Math.hypot(...tangent);
    const angle = Math.acos(dot);
    const steps = Math.max(1, Math.ceil(angle / (2 * radians)));
    const segments = [[start.wrap()]];
    for (let i = 1; i <= steps; i++) {
      const fraction = angle * i / steps;
      const [x, y, z] = a.map((value, j) => value * Math.cos(fraction) + tangent[j] / length * Math.sin(fraction));
      const next = i === steps ? end.wrap() : L.latLng(Math.atan2(z, Math.hypot(x, y)) / radians, Math.atan2(y, x) / radians);
      const segment = segments[segments.length - 1];
      const previous = segment[segment.length - 1];
      if (Math.abs(next.lng - previous.lng) > 180) {
        const edge = previous.lng > 0 ? 180 : -180;
        const width = next.lng + 2 * edge - previous.lng;
        const lat = width ? previous.lat + (next.lat - previous.lat) * (edge - previous.lng) / width : previous.lat;
        segment.push(L.latLng(lat, edge));
        segments.push([L.latLng(lat, -edge), next]);
      } else {
        segment.push(next);
      }
    }
    return segments;
  }

  window.createObservationMapTools = ({map, globe, registry, motion, getSelections, getViewLink, networkOnMap,
    getFrame, focusStation, selectStation, downloadCsv, stationKey, frameObservation, scope}) => {
    const byId = id => document.getElementById(id);
    function element(tag, label, className) {
      const node = document.createElement(tag);
      if (label != null) node.textContent = label;
      if (className) node.className = className;
      return node;
    }
    const flyout = byId("visible-stations");
    const showVisible = byId("show-visible");
    const fitSelection = byId("fit-selection");
    const fitNetworks = byId("fit-networks");
    const sort = byId("visible-sort");
    const list = byId("visible-list");
    const measure = byId("measure-strip");
    const measureButton = byId("measure-map");
    const measurePair = byId("measure-pair");
    const measureClear = byId("measure-clear");
    const locationOf = site => L.latLng(site.lat, site.lon);
    const surface = () => globe.active() ? globe.orbit : map.getContainer();
    const activeNetworks = () => [...registry.values()].filter(networkOnMap);
    const menus = [byId("map-layer-picker"), byId("region-shortcuts")];
    document.addEventListener("pointerdown", event => {
      for (const menu of menus) {
        if (menu.open && !menu.contains(event.target)) menu.open = false;
      }
    });
    for (const menu of menus) menu.addEventListener("keydown", event => {
      if (event.key !== "Escape" || !menu.open) return;
      menu.open = false;
      menu.querySelector("summary").focus({preventScroll: true});
      event.preventDefault();
    });
    const pane = map.createPane("measurement");
    pane.style.zIndex = "510";
    pane.style.pointerEvents = "none";
    const marks = L.layerGroup().addTo(map);
    const pageSize = 12;
    let visible = [];
    let page = 0;
    let endpoints = [];
    let doubleClickZoom;

    function fit(points) {
      if (points.length && globe.active()) return globe.fit(points);
      if (points.length) map.fitBounds(L.latLngBounds(points), {
        paddingTopLeft: [28, 90], paddingBottomRight: [28, 44], maxZoom: 5, animate: motion,
      });
    }

    fitSelection.addEventListener("click", () => {
      const selections = getSelections();
      const [station] = selections;
      if (selections.length === 1 && station.network.visible) focusStation(station.network, station.code, true);
      else fit(selections.map(({site}) => locationOf(site)));
      surface().focus({preventScroll: true});
      surface().scrollIntoView({block: "nearest"});
    });
    fitNetworks.addEventListener("click", () => {
      fit(activeNetworks().flatMap(network => [...network.markers.values()].map(marker => marker.getLatLng())));
      surface().focus({preventScroll: true});
      surface().scrollIntoView({block: "nearest"});
    });

    function renderStationList() {
      page = Math.max(0, Math.min(page, Math.ceil(visible.length / pageSize) - 1));
      const first = page * pageSize;
      const last = Math.min(first + pageSize, visible.length);
      const selected = getSelections()[0];
      const frame = getFrame();
      const focused = list.contains(document.activeElement) ? document.activeElement.dataset.station : undefined;
      list.replaceChildren(...visible.slice(first, last).map(entry => {
        const {network, site, code} = entry;
        const row = element("li");
        const button = element("button");
        button.type = "button";
        button.dataset.station = stationKey(entry);
        if (selected?.network === network && selected.code === code) button.setAttribute("aria-current", "true");
        const value = frame?.metric.network === network.id ? frameObservation(frame, code) : "";
        button.append(element("strong", code === site.name ? code : `${code} · ${site.name}`),
          element("small", value || [network.label, site.country].filter(Boolean).join(" · ")));
        button.addEventListener("click", () => {
          setVisible(false);
          selectStation(network, code);
          focusStation(network, code, true);
          surface().focus({preventScroll: true});
        });
        row.append(button);
        return row;
      }));
      if (focused) list.querySelector(`[data-station="${CSS.escape(focused)}"]`)?.focus({preventScroll: true});
      byId("visible-pages").hidden = visible.length <= pageSize;
      byId("visible-range").textContent = `${first + 1}–${last} of ${number.format(visible.length)}`;
      byId("visible-prev").disabled = page === 0;
      byId("visible-next").disabled = last >= visible.length;
    }

    function refreshVisible() {
      const bounds = globe.active() ? globe.bounds() : scope.bounds();
      const area = !globe.active() && scope.regions().find(region => region.id === scope.active());
      const center = globe.active() ? globe.center() : map.getCenter();
      const frame = getFrame();
      const networks = activeNetworks();
      const counts = networks.map(network => [network, [...network.markers].filter(([, marker]) =>
        area?.contains ? area.contains(marker.getLatLng()) : bounds.contains(marker.getLatLng()))]);
      visible = counts.flatMap(([network, stations]) => stations.map(([code, marker]) => ({
        network, code, site: network.data.stations[code],
        distance: map.distance(center, marker.getLatLng()),
        value: frame?.metric.network === network.id ? frame.values[code] : undefined,
      })));
      for (const option of [...sort.options].slice(1)) option.hidden = !frame;
      const direction = sort.value === "high" ? -1 : 1;
      visible.sort(!frame || sort.value === "near" ? (a, b) => a.distance - b.distance : (a, b) => {
        const aReported = Number.isFinite(a.value);
        const bReported = Number.isFinite(b.value);
        return Number(bReported) - Number(aReported) ||
          (aReported ? direction * (a.value - b.value) : 0) || a.distance - b.distance;
      });
      const total = visible.length;
      byId("visible-status").textContent = total ? `${number.format(total)} mapped ${total === 1 ? "station" : "stations"}`
        : networks.length ? "No mapped stations in this area." : "Turn on a station network.";
      byId("visible-networks").replaceChildren(...counts.map(([network, stations]) => {
        const row = element("li");
        const track = element("span", null, "visible-track");
        track.setAttribute("aria-hidden", "true");
        const fill = element("span");
        fill.style.width = `${total ? stations.length / total * 100 : 0}%`;
        fill.style.background = network.color;
        track.append(fill);
        row.append(element("span", network.label), track, element("span", number.format(stations.length)));
        return row;
      }));
      byId("visible-list-controls").hidden = !total || !frame;
      byId("visible-metric").textContent = frame
        ? `${frame.metric.label} · ${frame.growth ? "annual growth" : frame.baselineMonth ? "change" : "monthly values"}` : "";
      byId("visible-csv").disabled = !total;
      renderStationList();
    }

    function setVisible(open) {
      flyout.hidden = !open;
      showVisible.setAttribute("aria-expanded", String(open));
      if (open) {
        page = 0;
        setMeasure(false);
        surface().scrollIntoView({block: "nearest"});
        refreshVisible();
        byId("close-visible").focus({preventScroll: true});
      }
    }

    showVisible.addEventListener("click", () => setVisible(flyout.hidden));
    byId("close-visible").addEventListener("click", () => {
      setVisible(false);
      surface().focus({preventScroll: true});
    });
    sort.addEventListener("change", () => { page = 0; refreshVisible(); });
    byId("visible-prev").addEventListener("click", () => { page -= 1; renderStationList(); });
    byId("visible-next").addEventListener("click", () => { page += 1; renderStationList(); });
    byId("visible-csv").addEventListener("click", () => {
      const identified = scope.regions().length === 2 || scope.active() === "B";
      const label = globe.active() ? "globe" : identified ? `area-${scope.active().toLowerCase()}` : scope.isFixed() ? "area" : "view";
      const filename = `obshub-stations-in-${label}.csv`;
      downloadCsv(filename, ["station_id", "station_name", "network", "location", "latitude", "longitude"],
        visible.map(({network, code, site}) => [stationKey({network, code}), site.name, network.label, site.country, site.lat, site.lon]));
    });

    function renderMeasure() {
      marks.clearLayers();
      for (const point of endpoints) {
        L.circleMarker(point, {pane: "measurement", radius: 5, color: "#fff", weight: 2,
          fillColor: "#87471e", fillOpacity: 1, interactive: false}).addTo(marks);
      }
      const [start, end] = endpoints;
      let label = start ? "Choose the second point." : "Choose the first point.";
      if (end) {
        L.polyline(greatCircle(start, end), {pane: "measurement", color: "#87471e",
          weight: 3, dashArray: "7 5", interactive: false}).addTo(marks);
        const meters = map.distance(start, end);
        label = meters < 1000 ? `${number.format(meters)} m` : `${number.format(meters / 1000)} km`;
        label += " · Great-circle distance";
      }
      byId("measure-status").textContent = label;
      measureClear.disabled = !endpoints.length;
    }

    function setMeasure(open) {
      if (open === !measure.hidden) return;
      measure.hidden = !open;
      measureButton.setAttribute("aria-expanded", String(open));
      map.getContainer().classList.toggle("measuring", open);
      if (open) {
        map.fire("measurestart");
        setVisible(false);
        doubleClickZoom = map.doubleClickZoom.enabled();
        map.doubleClickZoom.disable();
        surface().scrollIntoView({block: "nearest"});
        surface().focus({preventScroll: true});
      } else {
        endpoints = [];
        if (doubleClickZoom) map.doubleClickZoom.enable();
      }
      renderMeasure();
    }

    function measurePoint(point) {
      if (measure.hidden) return false;
      if (Math.abs(point.lat) > 90) {
        byId("measure-status").textContent = "Choose a point between 90°S and 90°N.";
        return true;
      }
      const location = point.wrap();
      endpoints = endpoints.length === 2 ? [location] : [...endpoints, location];
      renderMeasure();
      return true;
    }

    measureButton.addEventListener("click", () => setMeasure(measure.hidden));
    byId("measure-center").addEventListener("click", () => measurePoint(map.getCenter()));
    measurePair.addEventListener("click", () => {
      endpoints = getSelections().map(({site}) => locationOf(site));
      renderMeasure();
    });
    measureClear.addEventListener("click", () => { endpoints = []; renderMeasure(); });
    byId("measure-done").addEventListener("click", () => {
      setMeasure(false);
      surface().focus({preventScroll: true});
    });
    map.on("click", event => measurePoint(event.latlng));
    map.on("studyareastart regionpickstart", () => setMeasure(false));

    byId("share-map").addEventListener("click", async () => {
      const url = getViewLink();
      const field = byId("share-url");
      const status = byId("share-status");
      byId("share-result").hidden = false;
      field.hidden = true;
      status.textContent = "";
      try {
        await navigator.clipboard.writeText(url);
        status.textContent = "View link copied.";
      } catch (error) {
        field.value = url;
        field.hidden = false;
        status.textContent = "Select and copy the view link.";
        field.select();
      }
    });

    const capture = byId("capture-map");
    const captureStatus = byId("capture-status");
    let captureRequest;
    function loadCapture() {
      if (window.html2canvas) return Promise.resolve(window.html2canvas);
      captureRequest ||= new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = capture.dataset.captureSrc;
        script.onload = () => resolve(window.html2canvas);
        script.onerror = () => {
          script.remove();
          reject(new Error("Screenshot library unavailable"));
        };
        document.head.append(script);
      }).catch(error => {
        captureRequest = undefined;
        throw error;
      });
      return captureRequest;
    }

    async function savePng(element, filename, options) {
      const render = await loadCapture();
      const canvas = await render(element, {logging: false, ...options});
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error("Screenshot could not be encoded");
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    }
    capture.addEventListener("click", async () => {
      capture.disabled = true;
      captureStatus.hidden = false;
      captureStatus.textContent = "Preparing screenshot…";
      try {
        await savePng(document.querySelector(".map-stage"), `observationhub-map-${new Date().toISOString().slice(0, 10)}.png`, {
          scale: Math.min(window.devicePixelRatio || 1, 2),
          onclone(document) {
            document.getElementById("map").style.zIndex = "0";
            if (document.body.hasAttribute("data-globe")) {
              document.getElementById("map-controls").hidden = true;
              document.querySelector(".map-toolbar").hidden = true;
              document.getElementById("globe-time").hidden = true;
              document.getElementById("globe-hint").textContent = "ObservationHub";
            }
            for (const child of document.querySelectorAll(".map-stage details:not([open]) > :not(summary)")) {
              child.style.display = "none";
            }
            for (const summary of document.querySelectorAll(".map-stage summary")) summary.style.listStyle = "none";
          },
        });
        captureStatus.textContent = "Screenshot downloaded.";
      } catch (error) {
        captureStatus.textContent = "Screenshot unavailable. Try again.";
      } finally {
        capture.disabled = false;
      }
    });
    const fullscreen = byId("fullscreen-map");
    fullscreen.disabled = !document.fullscreenEnabled;
    fullscreen.addEventListener("click", async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
        surface().focus({preventScroll: true});
      } catch (error) {
        byId("share-result").hidden = false;
        byId("share-status").textContent = "Full screen is unavailable in this browser.";
      }
    });
    document.addEventListener("fullscreenchange", () => {
      fullscreen.textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
    });

    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (!measure.hidden) setMeasure(false);
      else if (!flyout.hidden) setVisible(false);
      else return;
      event.preventDefault();
      surface().focus({preventScroll: true});
    });

    function refresh() {
      const selections = getSelections();
      fitSelection.disabled = !selections.length;
      fitNetworks.disabled = !activeNetworks().some(network => network.markers.size);
      measurePair.hidden = selections.length !== 2;
      const label = globe.active() ? "Stations in view"
        : scope.regions().length === 2 || scope.active() === "B" ? `Stations in Area ${scope.active()}`
        : scope.isFixed() ? "Stations in area" : "Stations in view";
      showVisible.textContent = byId("visible-title").textContent = label;
      if (!flyout.hidden) refreshVisible();
    }
    map.on("moveend observationnetworkchange studyareachange", refresh);
    return {refresh, measurePoint, savePng};
  };
})();
