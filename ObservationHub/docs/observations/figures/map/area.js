(() => {
  "use strict";

  window.createStudyArea = ({map, motion, initial, initialB, initialFocus}) => {
    const byId = id => document.getElementById(id);
    const tools = byId("map-tools");
    const summary = tools.querySelector("summary");
    const strip = byId("area-strip");
    const badge = byId("area-badge");
    const status = byId("area-status");
    const pane = map.createPane("study-area");
    pane.style.zIndex = "380";
    pane.style.pointerEvents = "none";
    const slots = [
      {id: "A", color: "#285b84", chip: byId("area-chip-a"), draw: byId("draw-area"), fit: byId("fit-area"),
        clear: byId("clear-area"), lock: byId("lock-view")},
      {id: "B", color: "#9f4d26", chip: byId("area-chip-b"), draw: byId("draw-area-b"), fit: byId("fit-area-b"),
        clear: byId("clear-area-b"), lock: byId("lock-view-b")},
    ];
    let active;
    let drawing;
    let corner;
    let crosshair;
    let doubleClickZoom;

    function coordinates(bounds) {
      return [bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast()];
    }

    function readBounds(parts) {
      if (parts?.length !== 4 || parts.some(part => !String(part).trim())) return;
      const [south, west, north, east] = parts.map(part => Number(Number(part).toFixed(5)));
      if (south >= -90 && north <= 90 && west >= -180 && east <= 180 && south < north && west < east) {
        return L.latLngBounds([south, west], [north, east]);
      }
    }

    function refresh() {
      if (!active?.bounds) active = slots.find(slot => slot.bounds);
      const both = slots.every(slot => slot.bounds);
      for (const slot of slots) {
        slot.chip.hidden = !slot.bounds;
        slot.fit.setAttribute("aria-pressed", String(slot === active));
        if (slot.bounds) {
          slot.shape ||= L.rectangle(slot.bounds, {pane: "study-area", interactive: false, color: slot.color,
            fillOpacity: 0.13, weight: 2, dashArray: slot.id === "B" ? "2 4" : "7 4"});
          slot.shape.setBounds(slot.bounds).addTo(map);
        } else slot.shape?.remove();
      }
      badge.hidden = !active;
      const add = byId("add-area");
      add.hidden = !active || both;
      if (!add.hidden) add.textContent = `Draw Area ${slots.find(slot => !slot.bounds).id}`;
      byId("compare-areas").hidden = byId("fit-areas").hidden = byId("swap-areas").hidden = !both;
      map.fire("studyareachange");
    }

    function fit(bounds = active?.bounds) {
      if (bounds) map.fitBounds(bounds, {padding: [26, 40], maxZoom: 6, animate: motion});
    }

    function fitBoth() {
      const bounds = L.latLngBounds([]);
      for (const slot of slots) if (slot.bounds) bounds.extend(slot.bounds);
      if (bounds.isValid()) fit(bounds);
    }

    function update(slot, bounds) {
      slot.bounds = bounds;
      if (bounds) active = slot;
      refresh();
    }

    function stop() {
      if (strip.hidden) return;
      strip.hidden = true;
      drawing.draw.setAttribute("aria-expanded", "false");
      drawing = undefined;
      map.getContainer().classList.remove("selecting-area");
      crosshair?.remove();
      crosshair = undefined;
      corner = undefined;
      if (doubleClickZoom) map.doubleClickZoom.enable();
    }

    function start(slot) {
      stop();
      map.fire("studyareastart");
      tools.open = false;
      strip.hidden = false;
      drawing = slot;
      slot.draw.setAttribute("aria-expanded", "true");
      map.getContainer().classList.add("selecting-area");
      status.textContent = `Area ${slot.id} · Choose the first corner.`;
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
        crosshair = L.circleMarker(point, {pane: "study-area", interactive: false, color: drawing.color,
          radius: 5, weight: 2, fillColor: "#fff", fillOpacity: 1}).addTo(map);
        status.textContent = `Area ${drawing.id} · Choose the opposite corner.`;
      } else {
        const bounds = readBounds(coordinates(L.latLngBounds(corner, point)));
        if (!bounds) {
          status.textContent = "Choose a corner with a different latitude and longitude.";
          return true;
        }
        const slot = drawing;
        stop();
        update(slot, bounds);
        map.getContainer().focus({preventScroll: true});
      }
      return true;
    }

    function lock(slot) {
      stop();
      const bounds = map.getBounds();
      const visible = readBounds([Math.max(-90, bounds.getSouth()), Math.max(-180, bounds.getWest()),
        Math.min(90, bounds.getNorth()), Math.min(180, bounds.getEast())]);
      if (!visible) {
        start(slot);
        status.textContent = "Move the map over land or ocean to choose an area.";
        return;
      }
      update(slot, visible);
      tools.open = false;
      map.getContainer().focus({preventScroll: true});
    }

    for (const slot of slots) {
      slot.draw.addEventListener("click", () => start(slot));
      slot.lock.addEventListener("click", () => lock(slot));
      slot.fit.addEventListener("click", () => {
        active = slot;
        refresh();
        fit();
      });
      slot.clear.addEventListener("click", () => {
        stop();
        update(slot, undefined);
        map.getContainer().focus({preventScroll: true});
      });
    }
    byId("add-area").addEventListener("click", () => {
      const slot = slots.find(slot => !slot.bounds);
      if (slot) start(slot);
    });
    byId("fit-areas").addEventListener("click", () => {
      tools.open = false;
      fitBoth();
      map.getContainer().focus({preventScroll: true});
    });
    byId("swap-areas").addEventListener("click", () => {
      [slots[0].bounds, slots[1].bounds] = [slots[1].bounds, slots[0].bounds];
      refresh();
      tools.open = false;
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

    slots[0].bounds = readBounds(initial?.split(","));
    slots[1].bounds = readBounds(initialB?.split(","));
    active = slots.find(slot => slot.id === initialFocus);
    refresh();
    return {
      bounds: () => active?.bounds || map.getBounds(),
      isFixed: () => Boolean(active),
      active: () => active?.id,
      regions: () => slots.filter(slot => slot.bounds).map(({id, bounds, color}) => ({id, bounds, color})),
      value(id) {
        const bounds = slots.find(slot => slot.id === id)?.bounds;
        return bounds ? coordinates(bounds).map(value => value.toFixed(5)).join(",") : "";
      },
      fit: fitBoth,
      pick,
    };
  };
})();
