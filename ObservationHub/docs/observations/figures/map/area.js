(() => {
  "use strict";

  window.createStudyArea = ({map, motion, initial}) => {
    const byId = id => document.getElementById(id);
    const tools = byId("map-tools");
    const summary = tools.querySelector("summary");
    const strip = byId("area-strip");
    const draw = byId("draw-area");
    const badge = byId("area-badge");
    const status = byId("area-status");
    const pane = map.createPane("study-area");
    pane.style.zIndex = "380";
    pane.style.pointerEvents = "none";
    let shape;
    let area;
    let corner;
    let crosshair;
    let doubleClickZoom;

    function coordinates(bounds) {
      return [bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast()];
    }

    function update(bounds) {
      if (bounds) {
        const [south, west, north, east] = coordinates(bounds).map(value => Number(value.toFixed(5)));
        area = south < north && west < east ? L.latLngBounds([south, west], [north, east]) : undefined;
      } else {
        area = undefined;
      }
      if (area) {
        shape ||= L.rectangle(area, {pane: "study-area", interactive: false, color: "#285b84",
          fillColor: "#5787b5", fillOpacity: 0.13, weight: 2, dashArray: "6 4"});
        shape.setBounds(area).addTo(map);
      } else shape?.remove();
      badge.hidden = !area;
      map.fire("studyareachange");
    }

    function fit() {
      if (area) map.fitBounds(area, {padding: [26, 40], maxZoom: 6, animate: motion});
    }

    function stop() {
      if (strip.hidden) return;
      strip.hidden = true;
      draw.setAttribute("aria-expanded", "false");
      map.getContainer().classList.remove("selecting-area");
      crosshair?.remove();
      crosshair = undefined;
      corner = undefined;
      if (doubleClickZoom) map.doubleClickZoom.enable();
    }

    function start() {
      if (!strip.hidden) return;
      map.fire("studyareastart");
      tools.open = false;
      strip.hidden = false;
      draw.setAttribute("aria-expanded", "true");
      map.getContainer().classList.add("selecting-area");
      status.textContent = "Choose the first corner.";
      doubleClickZoom = map.doubleClickZoom.enabled();
      map.doubleClickZoom.disable();
      map.getContainer().focus({preventScroll: true});
    }

    function pick(point) {
      if (strip.hidden) return false;
      if (Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180) {
        status.textContent = "Choose a corner within the world map.";
        return true;
      }
      if (!corner) {
        corner = point;
        crosshair = L.circleMarker(point, {pane: "study-area", interactive: false, color: "#285b84",
          radius: 5, weight: 2, fillColor: "#fff", fillOpacity: 1}).addTo(map);
        status.textContent = "Choose the opposite corner.";
      } else {
        const bounds = L.latLngBounds(corner, point);
        if (bounds.getNorth() - bounds.getSouth() < 0.00001 || bounds.getEast() - bounds.getWest() < 0.00001) {
          status.textContent = "Choose a corner with a different latitude and longitude.";
          return true;
        }
        stop();
        update(bounds);
        map.getContainer().focus({preventScroll: true});
      }
      return true;
    }

    draw.addEventListener("click", start);
    byId("lock-view").addEventListener("click", () => {
      stop();
      const bounds = map.getBounds();
      const south = Math.max(-90, bounds.getSouth());
      const west = Math.max(-180, bounds.getWest());
      const north = Math.min(90, bounds.getNorth());
      const east = Math.min(180, bounds.getEast());
      if (south >= north || west >= east) {
        start();
        status.textContent = "Move the map over land or ocean to choose an area.";
        return;
      }
      update(L.latLngBounds([south, west], [north, east]));
      tools.open = false;
      map.getContainer().focus({preventScroll: true});
    });
    byId("fit-area").addEventListener("click", fit);
    byId("clear-area").addEventListener("click", () => {
      stop();
      update(undefined);
      map.getContainer().focus({preventScroll: true});
    });
    byId("area-center").addEventListener("click", () => pick(map.getCenter()));
    byId("cancel-area").addEventListener("click", () => {
      stop();
      summary.focus({preventScroll: true});
    });
    map.on("click", event => pick(event.latlng));
    map.on("measurestart", stop);
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented || strip.hidden || tools.open ||
          byId("station-finder").open) return;
      stop();
      event.preventDefault();
      summary.focus({preventScroll: true});
    });

    const parts = initial?.split(",");
    if (parts?.length === 4 && parts.every(part => part.trim())) {
      const [south, west, north, east] = parts.map(Number);
      if (south >= -90 && north <= 90 && west >= -180 && east <= 180 && south < north && west < east) {
        update(L.latLngBounds([south, west], [north, east]));
      }
    }
    return {
      bounds: () => area || map.getBounds(),
      isFixed: () => Boolean(area),
      value: () => area ? coordinates(area).map(value => value.toFixed(5)).join(",") : "",
      fit,
      pick,
    };
  };
})();
