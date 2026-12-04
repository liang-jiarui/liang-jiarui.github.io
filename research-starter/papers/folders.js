const PLAN_FORMAT = 'researchstarter-zotero-collections';
const ALL = '';
const UNFILED = 'unfiled';
const FOLDER_COLORS = 8;
const collator = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' });
const $ = (id) => document.getElementById(id);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function normalizeTree(records) {
  if (!Array.isArray(records)) throw new Error('The collection tree must be a list.');
  const nodes = new Map();
  for (const record of records) {
    const key = record?.key;
    const parentCollection = record?.parentCollection || null;
    if (typeof key !== 'string' || !key || key === UNFILED || nodes.has(key) ||
        typeof record.name !== 'string' || !record.name.trim() ||
        (parentCollection !== null && typeof parentCollection !== 'string')) {
      throw new Error('The collection tree contains an invalid folder.');
    }
    nodes.set(key, { key, name: record.name, parentCollection });
  }
  for (const node of nodes.values()) {
    const seen = new Set([node.key]);
    let parent = node.parentCollection;
    while (parent) {
      if (seen.has(parent) || !nodes.has(parent)) throw new Error('The collection tree has an invalid parent.');
      seen.add(parent);
      parent = nodes.get(parent).parentCollection;
    }
  }
  return [...nodes.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function baselineKey(baseline) {
  let hash = 2166136261;
  for (const char of JSON.stringify(baseline)) hash = Math.imul(hash ^ char.codePointAt(0), 16777619);
  return 'researchstarter-zotero-folders-v1-' + (hash >>> 0).toString(16);
}

export class FolderBrowser {
  constructor(onSelectionChange) {
    this.onSelectionChange = onSelectionChange;
    this.base = [];
    this.editable = false;
    this.papers = [];
    this.selected = ALL;
    this.expanded = new Set();
    this.nodes = new Map();
    this.form = $('folder-form');
    this.parent = this.form.elements.parent;

    $('collection-tree').addEventListener('click', (event) => {
      const toggle = event.target.closest('[data-toggle]');
      if (toggle) {
        const key = toggle.dataset.toggle;
        if (!this.expanded.delete(key)) this.expanded.add(key);
        this.renderTree();
        this.focusTreeButton('toggle', key);
        return;
      }
      const button = event.target.closest('[data-folder]');
      if (button) this.selectFolder(button.dataset.folder, 'collection-tree', 'folder');
    });
    $('collection-roots').addEventListener('click', (event) => {
      const button = event.target.closest('[data-group]');
      if (button) {
        $('collection-search').value = '';
        this.selectFolder(button.dataset.group, 'collection-roots', 'group');
      }
    });
    $('collection-search').addEventListener('input', () => this.renderTree());
    $('include-subcollections').addEventListener('change', () => this.refreshSelection());
    $('expand-collections').addEventListener('click', () => {
      const root = this.root(this.selected);
      const branches = this.branches(root);
      const collapse = branches.every((key) => this.expanded.has(key));
      for (const key of branches) {
        if (collapse && this.nodes.get(key).parentCollection) this.expanded.delete(key);
        else this.expanded.add(key);
      }
      this.renderTree();
    });
    $('organize-folders').addEventListener('click', () => this.toggleEditor($('folder-editor').hidden));
    $('new-folder').addEventListener('click', () => {
      this.createFolder = true;
      this.renderEditor();
      this.form.elements.name.focus();
    });
    $('cancel-new-folder').addEventListener('click', () => {
      this.createFolder = false;
      this.renderEditor();
      $('new-folder').focus();
    });
    $('parent-filter').addEventListener('input', () => this.renderParentOptions(this.parent.value));
    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.saveForm();
    });
    $('download-plan').addEventListener('click', () => this.downloadPlan());
    $('reset-draft').addEventListener('click', () => {
      if (confirm('Reset the folder draft in this browser?')) {
        this.useDraft(this.base, 'Folder draft reset.');
      }
    });
  }

  load(base, papers, editable) {
    const sameSource = JSON.stringify(base) === JSON.stringify(this.base);
    this.base = base;
    const originalRoots = base.filter((folder) => !folder.parentCollection)
      .sort((a, b) => collator.compare(a.name, b.name));
    this.colors = new Map(originalRoots.map((folder, index) => [folder.key, index % FOLDER_COLORS]));
    this.papers = papers;
    this.editable = editable;
    this.createFolder = false;
    if (!sameSource) {
      this.selected = ALL;
      this.expanded.clear();
      $('collection-search').value = '';
    }
    let folders = this.base;
    if (editable) {
      try {
        const saved = JSON.parse(localStorage.getItem(baselineKey(this.base)));
        if (saved) folders = this.readPlan(saved);
      } catch {
        // The exported collection tree remains available if the browser draft cannot be loaded.
      }
    }
    this.setTree(folders);
    if (!sameSource) this.expanded = new Set((this.children.get(null) || []).map((folder) => folder.key));
    const organize = $('organize-folders');
    organize.disabled = !editable;
    if (!editable) this.toggleEditor(false);
    $('folder-draft-status').textContent = this.changes().length ? 'Draft loaded from this browser.' : '';
    this.refreshSelection();
  }

  setTree(folders) {
    this.folders = folders;
    this.nodes = new Map(folders.map((entry) => [entry.key, { ...entry, own: new Set(), nested: new Set() }]));
    this.children = new Map();
    this.unfiled = new Set();
    for (const folder of this.nodes.values()) {
      if (!this.children.has(folder.parentCollection)) this.children.set(folder.parentCollection, []);
      this.children.get(folder.parentCollection).push(folder);
    }
    for (const children of this.children.values()) children.sort((a, b) => collator.compare(a.name, b.name));
    for (const paper of this.papers) {
      const assigned = paper.folders.map((key) => this.nodes.get(key)).filter(Boolean);
      if (!assigned.length) this.unfiled.add(paper.id);
      for (const folder of assigned) {
        folder.own.add(paper.id);
        let ancestor = folder;
        while (ancestor && !ancestor.nested.has(paper.id)) {
          ancestor.nested.add(paper.id);
          ancestor = this.nodes.get(ancestor.parentCollection);
        }
      }
    }
    if (!this.nodes.has(this.selected) && this.selected !== UNFILED) this.selected = ALL;
  }

  branches(root) {
    return [...this.children.keys()].filter((key) => key && (!root || this.root(key) === root));
  }

  root(key) {
    let folder = this.nodes.get(key);
    while (folder?.parentCollection) folder = this.nodes.get(folder.parentCollection);
    return folder;
  }

  path(key) {
    if (key === UNFILED) return 'Unfiled Items';
    const names = [];
    let folder = this.nodes.get(key);
    while (folder) {
      names.unshift(folder.name);
      folder = this.nodes.get(folder.parentCollection);
    }
    return names.join(' › ');
  }

  names(keys) {
    return keys.map((key) => this.nodes.get(key)?.name).filter(Boolean);
  }

  selectedPapers() {
    if (this.selected === UNFILED) return this.unfiled;
    return this.members(this.nodes.get(this.selected));
  }

  members(folder) {
    return $('include-subcollections').checked ? folder?.nested : folder?.own;
  }

  refreshSelection() {
    const path = $('folder-path');
    path.textContent = this.path(this.selected);
    path.hidden = !this.selected;
    $('folder-draft-indicator').hidden = !this.changes().length;
    this.renderTree();
    this.renderEditor();
    this.onSelectionChange();
  }

  selectFolder(key, panel, attribute) {
    const oldRoot = this.root(this.selected);
    this.selected = key;
    this.createFolder = false;
    let folder = this.nodes.get(key);
    while (folder) {
      if (this.children.has(folder.key)) this.expanded.add(folder.key);
      folder = this.nodes.get(folder.parentCollection);
    }
    const tree = $('collection-tree');
    if (this.root(key) !== oldRoot) tree.scrollTop = 0;
    this.refreshSelection();
    const active = $('collection-roots').querySelector('[aria-pressed="true"]');
    if (active) {
      const scroller = active.closest('.collection-groups');
      const viewport = scroller.getBoundingClientRect();
      const button = active.getBoundingClientRect();
      if (button.left < viewport.left) scroller.scrollLeft += button.left - viewport.left;
      else if (button.right > viewport.right) scroller.scrollLeft += button.right - viewport.right;
    }
    this.focusTreeButton(attribute, key, panel);
  }

  focusTreeButton(attribute, key, panel = 'collection-tree') {
    $(panel).querySelector(`[data-${attribute}="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  renderTree() {
    if (!this.children) return;
    const terms = $('collection-search').value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const matching = new Set();
    if (terms.length) {
      for (const folder of this.nodes.values()) {
        if (!terms.every((term) => this.path(folder.key).toLocaleLowerCase().includes(term))) continue;
        let ancestor = folder;
        while (ancestor && !matching.has(ancestor.key)) {
          matching.add(ancestor.key);
          ancestor = this.nodes.get(ancestor.parentCollection);
        }
      }
    }
    const roots = this.children.get(null) || [];
    const selectedRoot = this.root(this.selected);
    const groups = element('ul', '', 'collection-list collection-groups');
    groups.append(this.groupRow(ALL, 'My Library', this.papers.length, this.selected === ALL));
    const tree = element('ul', '', 'collection-list directory-groups');
    const visibleRoot = terms.length ? undefined : selectedRoot;
    for (const [index, folder] of roots.entries()) {
      const color = this.colors.get(folder.key) ?? index % FOLDER_COLORS;
      const group = this.groupRow(folder.key, folder.name, this.members(folder).size, selectedRoot === folder, color);
      groups.append(group);
      if (visibleRoot && visibleRoot !== folder) continue;
      const item = this.renderBranch(folder, terms.length ? matching : null);
      if (item) {
        item.dataset.folderColor = color;
        item.classList.add('directory-group');
        tree.append(item);
      }
    }
    if (terms.length && !matching.size) tree.append(element('li', 'No matching collections.', 'notice'));
    if (!roots.length && !terms.length) tree.append(element('li', 'No collections in this library.', 'notice'));
    groups.append(this.groupRow(UNFILED, 'Unfiled Items', this.unfiled.size, this.selected === UNFILED));
    const rootPanel = $('collection-roots');
    const groupScroll = rootPanel.firstElementChild?.scrollLeft || 0;
    rootPanel.replaceChildren(groups);
    groups.scrollLeft = groupScroll;
    $('collection-tree').replaceChildren(tree);
    $('collection-count').textContent = this.nodes.size.toLocaleString();
    const expand = $('expand-collections');
    const branches = this.branches(visibleRoot);
    expand.disabled = !branches.length || Boolean(terms.length);
    const deeper = branches.filter((key) => this.nodes.get(key).parentCollection);
    expand.disabled ||= !deeper.length && branches.every((key) => this.expanded.has(key));
    expand.textContent = deeper.length && branches.every((key) => this.expanded.has(key)) ? 'Collapse branches' : 'Expand all';
  }

  groupRow(key, name, count, selected, color) {
    const item = element('li', '', 'collection-group');
    if (color !== undefined) item.dataset.folderColor = color;
    const button = element('button', '', 'collection-button');
    button.type = 'button';
    button.dataset.group = key;
    button.setAttribute('aria-pressed', String(selected));
    button.append(element('span', name), element('span', count.toLocaleString(), 'count'));
    item.append(button);
    return item;
  }

  folderRow(key, name, count, toggle) {
    const item = element('li');
    const row = element('div', '', 'collection-line');
    const button = element('button', '', 'collection-button');
    button.type = 'button';
    button.dataset.folder = key;
    button.setAttribute('aria-pressed', String(this.selected === key));
    button.append(element('span', name), element('span', count.toLocaleString(), 'count'));
    row.append(toggle || element('span'), button);
    item.append(row);
    return item;
  }

  renderBranch(folder, matching) {
    if (matching && !matching.has(folder.key)) return null;
    const children = (this.children.get(folder.key) || []).filter((child) => !matching || matching.has(child.key));
    const expanded = Boolean(matching || this.expanded.has(folder.key));
    const toggle = children.length ? element('button', '', 'collection-toggle') : null;
    if (toggle) {
      toggle.type = 'button';
      toggle.dataset.toggle = folder.key;
      toggle.disabled = Boolean(matching);
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.setAttribute('aria-label', (expanded ? 'Collapse ' : 'Expand ') + folder.name);
    }
    const item = this.folderRow(folder.key, folder.name, this.members(folder).size, toggle);
    if (toggle && expanded) {
      const list = element('ul', '', 'collection-list');
      for (const child of children) list.append(this.renderBranch(child, matching));
      item.append(list);
    }
    return item;
  }

  toggleEditor(open) {
    $('folder-editor').hidden = !open;
    $('organize-folders').setAttribute('aria-expanded', String(open));
    this.createFolder = false;
    if (open) this.renderEditor();
  }

  changes() {
    if (!this.folders) return [];
    const base = new Map(this.base.map((folder) => [folder.key, folder]));
    return this.folders.flatMap((folder) => {
      const original = base.get(folder.key);
      if (!original) return [{ action: 'create', key: folder.key, after: folder }];
      if (folder.name === original.name && folder.parentCollection === original.parentCollection) return [];
      return [{ action: 'update', key: folder.key, before: original, after: folder }];
    });
  }

  renderEditor() {
    if ($('folder-editor').hidden) return;
    const changes = this.changes();
    $('download-plan').disabled = !changes.length;
    $('reset-draft').disabled = !changes.length;
    $('folder-changes').hidden = !changes.length;
    $('folder-change-count').textContent = changes.length + (changes.length === 1 ? ' pending change' : ' pending changes');
    const labels = changes.map((change) => {
      const oldName = change.before?.name;
      const path = this.path(change.key);
      return element('li', change.action === 'create' ? 'Create ' + path : 'Update ' + oldName + ' to ' + path);
    });
    $('folder-change-list').replaceChildren(...labels);

    const selected = this.nodes.get(this.selected);
    this.form.hidden = !this.createFolder && !selected;
    $('folder-editor-hint').hidden = !this.form.hidden;
    if (this.form.hidden) return;
    $('folder-form-heading').textContent = this.createFolder ? 'New folder' : 'Rename or move selected folder';
    $('cancel-new-folder').hidden = !this.createFolder;
    this.form.elements.name.value = this.createFolder ? '' : selected.name;
    $('parent-filter').value = '';
    this.renderParentOptions(this.createFolder ? selected?.key : selected.parentCollection);
  }

  renderParentOptions(current) {
    const selectedKey = this.createFolder ? null : this.selected;
    const terms = $('parent-filter').value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const options = [new Option('My Library', '')];
    const candidates = [];
    for (const folder of this.nodes.values()) {
      let ancestor = folder;
      while (ancestor && ancestor.key !== selectedKey) ancestor = this.nodes.get(ancestor.parentCollection);
      if (ancestor) continue;
      const path = this.path(folder.key);
      if (folder.key === current || terms.every((term) => path.toLocaleLowerCase().includes(term))) {
        candidates.push({ key: folder.key, path });
      }
    }
    candidates.sort((a, b) => collator.compare(a.path, b.path));
    this.parent.replaceChildren(...options, ...candidates.map((folder) => new Option(folder.path, folder.key)));
    this.parent.value = current || '';
  }

  saveForm() {
    const name = this.form.elements.name.value.trim();
    if (!name) {
      $('folder-draft-status').textContent = 'Enter a folder name.';
      return;
    }
    const key = this.createFolder ? 'draft-' + crypto.randomUUID() : this.selected;
    const update = { key, name, parentCollection: this.parent.value || null };
    const folders = this.createFolder ? [...this.folders, update]
      : this.folders.map((folder) => folder.key === key ? update : folder);
    this.createFolder = false;
    this.selected = key;
    $('collection-search').value = '';
    this.useDraft(normalizeTree(folders), 'Draft saved in this browser.');
  }

  makePlan() {
    return {
      format: PLAN_FORMAT,
      version: 1,
      base: this.base,
      collections: this.folders,
      changes: this.changes()
    };
  }

  readPlan(plan) {
    if (plan?.format !== PLAN_FORMAT || plan.version !== 1 ||
        JSON.stringify(normalizeTree(plan.base)) !== JSON.stringify(this.base)) {
      throw new Error('This plan belongs to a different Zotero collection tree.');
    }
    const folders = normalizeTree(plan.collections);
    const baseline = new Set(this.base.map((folder) => folder.key));
    const proposed = new Set(folders.map((folder) => folder.key));
    if (this.base.some((folder) => !proposed.has(folder.key)) ||
        folders.some((folder) => !baseline.has(folder.key) && !folder.key.startsWith('draft-'))) {
      throw new Error('This plan must preserve existing collection identifiers.');
    }
    return folders;
  }

  importPlan(plan) {
    if (plan?.format !== PLAN_FORMAT) return false;
    this.useDraft(this.readPlan(plan), 'Folder plan loaded in this browser.');
    this.toggleEditor(true);
    return true;
  }

  useDraft(folders, message) {
    this.setTree(folders);
    let selected = this.nodes.get(this.selected);
    while (selected?.parentCollection) {
      this.expanded.add(selected.parentCollection);
      selected = this.nodes.get(selected.parentCollection);
    }
    try {
      const key = baselineKey(this.base);
      if (this.changes().length) localStorage.setItem(key, JSON.stringify(this.makePlan()));
      else localStorage.removeItem(key);
    } catch {
      message = 'Draft available in this tab. Download the plan to keep it.';
    }
    $('folder-draft-status').textContent = message;
    this.refreshSelection();
  }

  downloadPlan() {
    const blob = new Blob([JSON.stringify(this.makePlan(), null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = element('a');
    link.href = url;
    link.download = 'zotero-collection-plan.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
