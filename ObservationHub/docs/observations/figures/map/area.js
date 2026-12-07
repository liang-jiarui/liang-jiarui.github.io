(() => {
  "use strict";

  window.createStudyArea = ({map, motion, initial, initialB, initialBox, initialFocus}) => {
    const byId = id => document.getElementById(id);
    const strip = byId("area-strip");
    const badge = byId("area-badge");
    const status = byId("area-status");
    const container = map.getContainer();
    const surface = L.DomUtil.create("div", "area-draw-surface", container);
    surface.hidden = true;
    const pane = map.createPane("study-area");
    pane.style.zIndex = "380";
    pane.style.pointerEvents = "none";
    const slots = [
      {id: "A", color: "#285b84", chip: byId("area-chip-a"), draw: byId("draw-area"), fit: byId("fit-area"),
        clear: byId("clear-area"), lock: byId("lock-view")},
      {id: "B", color: "#9f4d26", chip: byId("area-chip-b"), draw: byId("draw-area-b"), fit: byId("fit-area-b"),
        clear: byId("clear-area-b"), lock: byId("lock-view-b")},
    ];
    const box = {id: "rectangle", name: "Drawn rectangle", color: "#245e78", chip: byId("analysis-box-badge")};
    const boxButtons = [byId("draw-analysis-box"), byId("draw-chart-box")];
    const comparisonDraw = {draw: byId("draw-comparison-region"), color: "#245e78"};
    const comparisonList = byId("comparison-regions");
    const comparisonStatus = byId("comparison-region-status");
    const clearComparisonButtons = [
      [byId("clear-comparison-regions"), byId("add-from-regions")],
      [byId("clear-regions-menu"), byId("regions-add-mode")],
    ];
    const comparisons = [];
    const comparisonColors = ["#245e78", "#a04c22", "#506823", "#7952a0", "#a43b58", "#16746e", "#6b5330", "#4057a3", "#76596f", "#258050"];
    let nextComparison = 1;
    let active;
    let drawing;
    let drag;
    let preview;
    let suspended = [];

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

    function viewBounds() {
      const bounds = map.getBounds();
      return readBounds([Math.max(-90, bounds.getSouth()), Math.max(-180, bounds.getWest()),
        Math.min(90, bounds.getNorth()), Math.min(180, bounds.getEast())]);
    }

    function drawShape(slot) {
      slot.chip.hidden = !slot.bounds;
      if (slot.bounds) {
        const style = {pane: "study-area", interactive: false, color: slot.color, fillOpacity: 0.13,
          weight: 2, dashArray: slot === box ? "9 3 2 3" : slot.id === "B" ? "2 4" : "7 4"};
        slot.shape ||= slot.geometry ? L.geoJSON(slot.geometry.features, style) : L.rectangle(slot.bounds, style);
        if (!slot.geometry) slot.shape.setBounds(slot.bounds);
        slot.shape.addTo(map);
      } else slot.shape?.remove();
    }

    function refresh() {
      if (!active?.bounds) active = slots.find(slot => slot.bounds);
      const both = slots.every(slot => slot.bounds);
      for (const slot of slots) {
        drawShape(slot);
        slot.fit.textContent = slot.geometry ? `Area ${slot.id} · ${slot.geometry.name}` : `Area ${slot.id}`;
        slot.fit.setAttribute("aria-pressed", String(slot === active));
      }
      badge.hidden = !active;
      const add = byId("add-area");
      add.hidden = !active || both;
      if (!add.hidden) add.textContent = `Draw Area ${slots.find(slot => !slot.bounds).id}`;
      byId("area-comparison-status").textContent = slots.map(slot => `${slot.id} · ${slot.geometry?.name || (slot.bounds ? "Rectangle" : "Select a region")}`).join("   /   ");
      byId("compare-areas").disabled = !both;
      byId("fit-areas").disabled = byId("swap-areas").disabled = !both;
      byId("clear-areas").disabled = !active;
      map.fire("studyareachange");
    }

    function fit(bounds = active?.bounds) {
      if (bounds) map.fitBounds(bounds, {padding: [26, 40], maxZoom: 6, animate: motion});
    }

    function updateComparisons(added) {
      const count = comparisons.length;
      comparisonStatus.textContent = count ? `${count} ${count === 1 ? "region" : "regions"} in the comparison.` : "No regions added.";
      byId("show-comparison-regions").disabled = byId("fit-comparison-regions").disabled = !count;
      for (const [button] of clearComparisonButtons) button.disabled = !count;
      map.fire("comparisonchange", {added});
    }

    for (const [button, focusTarget] of clearComparisonButtons) {
      button.addEventListener("click", () => {
        if (document.activeElement === button) focusTarget.focus({preventScroll: true});
        if (drawing === comparisonDraw) {
          clearDrag();
          instruction();
        }
        for (const region of comparisons) region.shape.remove();
        comparisons.length = 0;
        comparisonList.replaceChildren();
        nextComparison = 1;
        map.fire("comparisonclear");
        updateComparisons(false);
      });
    }

    function addComparison(bounds, geometry) {
      if (!bounds) return;
      const key = geometry?.key || `rect:${coordinates(bounds).map(value => value.toFixed(5)).join(",")}`;
      const duplicate = comparisons.find(region => region.key === key);
      if (duplicate) {
        comparisonStatus.textContent = `${duplicate.name} is already in the comparison.`;
        return;
      }
      const number = nextComparison++;
      const color = comparisonColors[(number - 1) % comparisonColors.length];
      const name = geometry?.type === "gfed" ? `${geometry.name} · GFED ${key.slice("gfed:".length)}`
        : geometry?.name || `Rectangle ${number}`;
      const style = {pane: "study-area", interactive: false, color, weight: 2, fillOpacity: .08};
      const shape = (geometry ? L.geoJSON(geometry.features, style) : L.rectangle(bounds, style)).addTo(map);
      const region = {id: `R${number}`, key, name, bounds, color, contains: geometry?.contains, shape};
      const item = document.createElement("li");
      item.className = "comparison-region";
      const zoom = document.createElement("button");
      zoom.type = "button";
      zoom.className = "comparison-region-name";
      zoom.style.setProperty("--region-color", color);
      zoom.textContent = name;
      zoom.title = `Zoom to ${name}`;
      zoom.addEventListener("click", () => fit(bounds));
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Remove ${name} from comparison`);
      remove.addEventListener("click", () => {
        comparisons.splice(comparisons.indexOf(region), 1);
        shape.remove();
        item.remove();
        updateComparisons(false);
      });
      item.append(zoom, remove);
      comparisons.push(region);
      comparisonList.append(item);
      updateComparisons(true);
    }

    function fitBoth() {
      const bounds = L.latLngBounds([]);
      for (const slot of slots) if (slot.bounds) bounds.extend(slot.bounds);
      if (bounds.isValid()) fit(bounds);
    }

    function update(slot, bounds, geometry) {
      if (slot.geometry !== geometry) {
        slot.shape?.remove();
        slot.shape = undefined;
      }
      slot.bounds = bounds;
      slot.geometry = geometry;
      if (slot === box) {
        drawShape(box);
        map.fire("analysisboxchange", {bounds});
      } else {
        if (bounds) active = slot;
        refresh();
      }
    }

    function setDrawingControls(slot, pressed) {
      for (const button of slot === box ? boxButtons : [slot.draw]) {
        button.setAttribute("aria-expanded", String(pressed));
      }
    }

    function drawingLabel() {
      return drawing === comparisonDraw ? "Add to comparison" : drawing === box ? "Rectangle" : `Area ${drawing.id}`;
    }

    function stop() {
      if (!drawing) return;
      strip.hidden = true;
      surface.hidden = true;
      setDrawingControls(drawing, false);
      drawing = undefined;
      clearDrag();
      for (const interaction of suspended) interaction.enable();
      suspended = [];
    }

    function start(slot) {
      stop();
      map.fire("studyareastart");
      map.stop();
      strip.hidden = false;
      surface.hidden = false;
      drawing = slot;
      byId("cancel-area").textContent = slot === comparisonDraw ? "Done" : "Cancel";
      setDrawingControls(slot, true);
      instruction();
      suspended = [map.dragging, map.boxZoom, map.doubleClickZoom, map.touchZoom].filter(handler => handler?.enabled());
      for (const interaction of suspended) interaction.disable();
      container.scrollIntoView({block: "nearest"});
      container.focus({preventScroll: true});
    }

    function instruction() {
      status.textContent = `${drawingLabel()} · Drag on the map to draw a rectangle.`;
    }

    function clearDrag() {
      const pointerId = drag?.id;
      drag = undefined;
      if (pointerId !== undefined && surface.hasPointerCapture(pointerId)) surface.releasePointerCapture(pointerId);
      preview?.remove();
      preview = undefined;
    }

    function position(point) {
      const size = map.getSize();
      const {lat, lng} = map.containerPointToLatLng([
        Math.max(0, Math.min(size.x, point.x)), Math.max(0, Math.min(size.y, point.y)),
      ]);
      return L.latLng(Math.max(-90, Math.min(90, lat)), Math.max(-180, Math.min(180, lng)));
    }

    function dragBounds(event) {
      const next = map.mouseEventToContainerPoint(event);
      if (Math.abs(next.x - drag.point.x) < 5 || Math.abs(next.y - drag.point.y) < 5) return;
      return readBounds(coordinates(L.latLngBounds(position(drag.point), position(next))));
    }

    surface.addEventListener("pointerdown", event => {
      if (drag || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      drag = {id: event.pointerId, point: map.mouseEventToContainerPoint(event)};
      surface.setPointerCapture(event.pointerId);
      status.textContent = `${drawingLabel()} · Release to fix the selection.`;
    });
    document.addEventListener("pointermove", event => {
      if (drag?.id !== event.pointerId) return;
      if (!(event.buttons & 1)) {
        clearDrag();
        instruction();
        return;
      }
      const bounds = dragBounds(event);
      if (!bounds) {
        preview?.remove();
        return;
      }
      preview ||= L.rectangle(bounds, {pane: "study-area", interactive: false, color: drawing.color,
        fillOpacity: 0.15, weight: 1.8});
      preview.setBounds(bounds).addTo(map);
    }, true);
    document.addEventListener("pointerup", event => {
      if (drag?.id !== event.pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = dragBounds(event);
      if (!bounds) {
        clearDrag();
        instruction();
        return;
      }
      const slot = drawing;
      if (slot === comparisonDraw) {
        clearDrag();
        addComparison(bounds);
        instruction();
        return;
      }
      stop();
      update(slot, bounds);
      container.focus({preventScroll: true});
    }, true);
    document.addEventListener("pointercancel", event => {
      if (drag?.id !== event.pointerId) return;
      clearDrag();
      instruction();
    }, true);
    L.DomEvent.disableClickPropagation(surface);

    function lock(slot) {
      stop();
      const visible = viewBounds();
      if (!visible) {
        start(slot);
        status.textContent = "Move the map over land or ocean to choose an area.";
        return;
      }
      update(slot, visible);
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
    for (const button of boxButtons) button.addEventListener("click", () => start(box));
    comparisonDraw.draw.addEventListener("click", () => start(comparisonDraw));
    byId("add-view-comparison").addEventListener("click", () => {
      const bounds = viewBounds();
      if (bounds) addComparison(bounds);
      else comparisonStatus.textContent = "Move the map into the world to add the visible area.";
    });
    byId("fit-comparison-regions").addEventListener("click", () => {
      const bounds = L.latLngBounds([]);
      for (const region of comparisons) bounds.extend(region.bounds);
      if (bounds.isValid()) fit(bounds);
    });
    byId("fit-analysis-box").addEventListener("click", () => fit(box.bounds));
    byId("clear-analysis-box").addEventListener("click", () => {
      stop();
      update(box, undefined);
      container.focus({preventScroll: true});
    });
    byId("add-area").addEventListener("click", () => {
      const slot = slots.find(slot => !slot.bounds);
      if (slot) start(slot);
    });
    byId("fit-areas").addEventListener("click", () => {
      fitBoth();
      map.getContainer().focus({preventScroll: true});
    });
    byId("clear-areas").addEventListener("click", () => {
      if (slots.includes(drawing)) stop();
      for (const slot of slots) {
        slot.shape?.remove();
        slot.shape = undefined;
        slot.bounds = undefined;
        slot.geometry = undefined;
      }
      refresh();
      byId("pick-region-pair").focus({preventScroll: true});
    });
    byId("swap-areas").addEventListener("click", () => {
      const [areaA, areaB] = slots;
      [areaA.bounds, areaB.bounds] = [areaB.bounds, areaA.bounds];
      [areaA.geometry, areaB.geometry] = [areaB.geometry, areaA.geometry];
      for (const slot of slots) {
        slot.shape?.remove();
        slot.shape = undefined;
      }
      refresh();
      map.getContainer().focus({preventScroll: true});
    });
    byId("cancel-area").addEventListener("click", () => {
      stop();
      container.focus({preventScroll: true});
    });
    map.on("measurestart regionpickstart", stop);
    document.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.defaultPrevented || strip.hidden ||
          byId("station-finder").open) return;
      stop();
      event.preventDefault();
      container.focus({preventScroll: true});
    });

    slots[0].bounds = readBounds(initial?.split(","));
    slots[1].bounds = readBounds(initialB?.split(","));
    box.bounds = readBounds(initialBox?.split(","));
    drawShape(box);
    active = slots.find(slot => slot.id === initialFocus);
    refresh();
    return {
      bounds: () => active?.bounds || map.getBounds(),
      isFixed: () => Boolean(active),
      active: () => active?.id,
      regions: () => slots.filter(slot => slot.bounds).map(({id, bounds, color, geometry}) => ({
        id, bounds, color, name: geometry?.name, key: geometry?.key, contains: geometry?.contains,
      })),
      comparisons: () => comparisons.slice(),
      addComparison(key, geometry) {
        if (geometry) addComparison(geometry.bounds, geometry);
        else if (key?.startsWith("rect:")) addComparison(readBounds(key.slice(5).split(",")));
      },
      assign(id, geometry) {
        const slot = slots.find(item => item.id === id);
        if (slot && geometry) update(slot, geometry.bounds, geometry);
      },
      rectangle: () => box.bounds ? {key: box.id, name: box.name, bounds: box.bounds, color: box.color} : undefined,
      value(id) {
        const slot = id === box.id ? box : slots.find(item => item.id === id);
        const bounds = slot?.geometry ? undefined : slot?.bounds;
        return bounds ? coordinates(bounds).map(value => value.toFixed(5)).join(",") : "";
      },
      fit: fitBoth,
      isDrawing: () => Boolean(drawing),
    };
  };
})();
