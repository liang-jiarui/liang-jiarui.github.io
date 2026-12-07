(() => {
  "use strict";

  const asset = new URL(".", document.currentScript.src);
  const databaseName = "ObservationHub charts";
  let database;
  let captureRequest;
  let library;
  let published;
  let previewUrl;

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, action) {
    const node = element("button", text);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }

  function sameSite(value) {
    if (!value) return;
    try {
      const url = new URL(value, asset);
      if (url.origin === asset.origin && url.protocol === asset.protocol) return url.href;
    } catch {}
  }

  function download(url, name) {
    const link = element("a");
    link.href = url;
    link.download = name;
    link.click();
  }

  function filename(label, suffix) {
    const slug = label.trim().replace(/[^\p{Letter}\p{Number}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 70);
    return `observationhub-${slug || "chart"}.${suffix}`;
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    download(url, name);
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function store(mode, action) {
    database ||= new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("charts", {keyPath: "id", autoIncrement: true});
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return database.then(db => new Promise((resolve, reject) => {
      const transaction = db.transaction("charts", mode);
      const request = action(transaction.objectStore("charts"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    }));
  }

  function loadCapture() {
    if (window.html2canvas) return Promise.resolve(window.html2canvas);
    captureRequest ||= new Promise((resolve, reject) => {
      const script = element("script");
      script.src = new URL("figures/map/html2canvas.js", asset);
      script.onload = () => resolve(window.html2canvas);
      script.onerror = () => {
        script.remove();
        reject(new Error("Chart capture unavailable"));
      };
      document.head.append(script);
    }).catch(error => {
      captureRequest = undefined;
      throw error;
    });
    return captureRequest;
  }

  async function chartImage(figure) {
    const width = figure.getBoundingClientRect().width;
    if (!width) throw new Error("The chart is hidden");
    const copy = figure.cloneNode(true);
    copy.removeAttribute("id");
    for (const item of copy.querySelectorAll("details, .chart-tooltip, .chart-month-picker")) item.remove();
    const originals = figure.querySelectorAll("canvas");
    for (const [index, canvas] of [...copy.querySelectorAll("canvas")].entries()) {
      const original = originals[index];
      canvas.width = original.width;
      canvas.height = original.height;
      canvas.style.height = `${original.getBoundingClientRect().height}px`;
      canvas.getContext("2d").drawImage(original, 0, 0);
    }
    copy.style.cssText = `position:fixed; left:-20000px; top:0; width:${width}px; box-sizing:content-box; padding:16px; background:#fff`;
    document.body.append(copy);
    try {
      const capture = await loadCapture();
      return await capture(copy, {
        backgroundColor: "#fff", logging: false, scale: 2,
        onclone(document, target) { target.style.left = "0px"; },
      });
    } finally {
      copy.remove();
    }
  }

  function showSaved(entry) {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = entry.png instanceof Blob ? URL.createObjectURL(entry.png) : undefined;
    const imageUrl = previewUrl || (/^data:image\/png;base64,/.test(entry.image || "") ? entry.image : sameSite(entry.image));
    const image = element("img");
    image.alt = entry.label;
    if (imageUrl) image.src = imageUrl;
    const controls = element("div", null, "chart-save-buttons");
    if (imageUrl) controls.append(button("Download PNG", () => download(imageUrl, filename(entry.label, "png"))));
    const source = sameSite(entry.source);
    if (source) {
      const link = element("a", "Open source view");
      link.href = source;
      controls.append(link);
    }
    library.preview.replaceChildren(element("h3", entry.label), controls, ...(imageUrl ? [image] : []));
    library.preview.scrollIntoView({block: "nearest"});
  }

  async function updateLibrary(selected) {
    const savedList = library.list;
    savedList.replaceChildren(element("li", "Loading saved charts…"));
    published ||= fetch(new URL("chart-presets.json", asset)).then(response => response.ok ? response.json() : []).catch(() => []);
    let saved = [];
    try {
      saved = await store("readonly", records => records.getAll());
    } catch {
      library.status.textContent = "This browser cannot read saved charts.";
    }
    const configured = await published;
    const entries = [...saved.reverse(), ...(Array.isArray(configured) ? configured.filter(entry => typeof entry?.label === "string") : [])];
    savedList.replaceChildren(...entries.map(entry => {
      const row = element("li");
      row.append(button(entry.label, () => showSaved(entry)));
      if (entry.id != null) {
        const remove = button("×", async () => {
          try {
            await store("readwrite", records => records.delete(entry.id));
            library.preview.replaceChildren();
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            previewUrl = undefined;
            updateLibrary();
            library.status.textContent = "Saved chart removed.";
          } catch {
            library.status.textContent = "Could not remove the saved chart.";
          }
        });
        remove.setAttribute("aria-label", `Remove ${entry.label}`);
        row.append(remove);
      }
      return row;
    }));
    if (!entries.length) savedList.append(element("li", "Save a chart to reopen it here."));
    if (selected) showSaved(selected);
  }

  function openLibrary(entry) {
    if (!library) {
      const dialog = element("dialog", null, "chart-saved-library");
      const title = element("h2", "Saved charts");
      title.id = "saved-charts-heading";
      dialog.setAttribute("aria-labelledby", title.id);
      const status = element("p");
      status.setAttribute("role", "status");
      const header = element("header");
      header.append(title, button("Close", () => dialog.close()));
      const list = element("ul");
      const preview = element("section");
      dialog.append(header, status, list, preview);
      document.body.append(dialog);
      dialog.addEventListener("close", () => {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = undefined;
        preview.replaceChildren();
        status.textContent = "";
      });
      library = {dialog, list, preview, status};
    }
    if (!library.dialog.open) library.dialog.showModal();
    updateLibrary(entry);
  }

  function attachLibraryButton() {
    const header = document.querySelector("header.masthead");
    if (!header) return;
    const open = button("Saved charts", () => openLibrary());
    open.className = "chart-library-trigger";
    open.setAttribute("aria-haspopup", "dialog");
    header.append(open);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", attachLibraryButton, {once: true});
  else attachLibraryButton();

  window.observationChartSaver = {
    attach(figure, title) {
      const menu = element("details", null, "chart-save-menu");
      const input = element("input");
      input.type = "text";
      input.maxLength = 100;
      input.placeholder = title;
      input.setAttribute("aria-label", "Saved chart name");
      const status = element("p");
      status.setAttribute("role", "status");
      const buttons = element("div", null, "chart-save-buttons");
      let source = () => location.href;
      let busy = false;
      function action(label, done) {
        return button(label, async () => {
          if (busy) return;
          busy = true;
          for (const control of buttons.children) control.disabled = true;
          status.textContent = "Preparing chart…";
          try {
            const record = {label: input.value.trim() || title, source: sameSite(source())};
            const image = await chartImage(figure);
            await done(record, image);
          } catch {
            status.textContent = "Could not save the chart. Make sure the chart is visible and retry.";
          } finally {
            busy = false;
            for (const control of buttons.children) control.disabled = false;
          }
        });
      }
      const png = image => new Promise(resolve => image.toBlob(resolve, "image/png"));
      buttons.append(
        action("Download PNG", async (record, image) => {
          const blob = await png(image);
          if (!blob) throw new Error("PNG unavailable");
          downloadBlob(blob, filename(record.label, "png"));
          status.textContent = "Chart PNG downloaded.";
        }),
        action("Save view", async (record, image) => {
          record.png = await png(image);
          if (!record.png) throw new Error("PNG unavailable");
          record.id = await store("readwrite", records => records.add(record));
          status.textContent = "Chart saved in this browser.";
          openLibrary(record);
        }),
        action("Export preset JSON", (record, image) => {
          const blob = new Blob([JSON.stringify({...record, image: image.toDataURL("image/png")}, null, 2) + "\n"], {type: "application/json"});
          downloadBlob(blob, filename(record.label, "json"));
          status.textContent = "Chart preset downloaded.";
        }),
        button("Saved charts", () => openLibrary()),
      );
      menu.append(element("summary", "Save chart"), input, buttons, status);
      figure.append(menu);
      return {setSource(getUrl) { source = getUrl; }};
    },
  };
})();
