const PUBLIC_USER = '10843337';
const PAGE_SIZE = 25;
const TYPES = {
  journalArticle: 'Journal article', preprint: 'Preprint', conferencePaper: 'Conference paper',
  thesis: 'Thesis', report: 'Report', bookSection: 'Book chapter', book: 'Book', manuscript: 'Manuscript',
  'article-journal': 'Journal article', article: 'Preprint', 'paper-conference': 'Conference paper',
  chapter: 'Book chapter', 'entry-encyclopedia': 'Reference entry'
};
const sourceLabels = {
  public: 'Public Zotero publications',
  cloud: 'Personal Zotero library · This tab',
  file: 'Imported Zotero library · This tab'
};
const $ = (id) => document.getElementById(id);
const state = { mode: 'public', papers: [], collections: [], folder: '', limit: PAGE_SIZE, byFolder: new Map() };
let activeLoad;

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function external(value) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // Missing and malformed source URLs have a title-search fallback.
  }
  return '';
}

function link(label, href) {
  const node = element('a', label);
  node.href = href;
  if (!href.startsWith('zotero:')) {
    node.target = '_blank';
    node.rel = 'noopener noreferrer';
  }
  return node;
}

function normalizeCatalog(catalog, mode) {
  const isCSL = Array.isArray(catalog);
  if (!isCSL && (!catalog || !Array.isArray(catalog.papers) || !Array.isArray(catalog.collections))) {
    throw new Error('Choose a ResearchStarter snapshot or a CSL JSON export.');
  }
  const records = isCSL ? catalog : catalog.papers;
  const collectionRecords = isCSL ? [] : catalog.collections;
  const papers = records.flatMap((record, index) => {
    const title = typeof record?.title === 'string' ? record.title.trim() : '';
    const type = isCSL ? record?.type : record?.itemType;
    if (!title || !Object.hasOwn(TYPES, type)) return [];

    const people = isCSL ? (record.author || record.editor) : record.creators;
    const creators = Array.isArray(people) ? people : [];
    const authors = creators
      .filter((person) => person && (isCSL || ['author', 'contributor', 'editor'].includes(person.creatorType)))
      .map((person) => person.name || person.literal ||
        [person.firstName || person.given, person.lastName || person.family].filter(Boolean).join(' '))
      .filter(Boolean);
    const date = isCSL ? record.issued?.['date-parts']?.[0]?.join('-') : record.date;
    const year = String(date || '').match(/\b(?:1\d{3}|20\d{2}|21\d{2})\b/)?.[0] || '';
    const venue = String(record.publicationTitle || record.proceedingsTitle || record.bookTitle ||
      record.repository || record.university || record.institution || record.publisher || record['container-title'] || '');
    const doi = String(record.DOI || '').trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '');
    const doiLink = /^10\.\d{4,9}\/\S+$/i.test(doi)
      ? 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/')
      : '';
    const sourceLink = doiLink || external(record.url || record.URL);
    const key = isCSL ? String(record.id || '').match(/\/items\/([A-Z0-9]{8})$/)?.[1] : record.key;
    const hasLocalKey = /^[A-Z0-9]{8}$/.test(key || '') && mode !== 'public';
    const folders = Array.isArray(record.collections) ? record.collections : [];
    return [{
      id: index, title, kind: TYPES[type], authors, year, date, venue, doi: doiLink ? doi : '',
      added: String(record.dateAdded || ''), folders,
      href: sourceLink || 'https://scholar.google.com/scholar?q=' + encodeURIComponent(title),
      linkLabel: doiLink ? 'DOI' : sourceLink ? 'Source' : 'Find paper',
      zotero: hasLocalKey ? 'zotero://select/library/items/' + key : '',
      search: [title, authors.join(' '), venue, doi, year, TYPES[type]].join(' ').toLocaleLowerCase()
    }];
  });
  const collections = collectionRecords
    .filter((entry) => typeof entry?.key === 'string' && typeof entry.name === 'string')
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { papers, collections };
}

function setCatalog(catalog, mode, message, credentials) {
  const next = normalizeCatalog(catalog, mode);
  const modeChanged = state.mode !== mode;
  const selected = state.selected;
  Object.assign(state, next, { mode, credentials, limit: PAGE_SIZE, folder: modeChanged ? '' : state.folder });
  state.byFolder = new Map(state.collections.map((folder) => [folder.key, { ...folder, ids: new Set() }]));
  for (const paper of state.papers) {
    for (const key of paper.folders) {
      let folder = state.byFolder.get(key);
      while (folder && !folder.ids.has(paper.id)) {
        folder.ids.add(paper.id);
        folder = state.byFolder.get(folder.parentCollection);
      }
    }
  }
  if (!state.byFolder.has(state.folder)) state.folder = '';
  state.selected = modeChanged || !selected ? null : state.papers.find((paper) => paper.title === selected.title);
  if (modeChanged) $('paper-search').value = '';

  setOptions($('year'), [...new Set(state.papers.map((paper) => paper.year).filter(Boolean))].sort().reverse(), 'All years', modeChanged);
  setOptions($('type'), [...new Set(state.papers.map((paper) => paper.kind))].sort(), 'All types', modeChanged);
  $('source-name').textContent = sourceLabels[mode];
  $('sync-status').textContent = message;
  $('show-public').hidden = mode === 'public';
  $('refresh').hidden = mode === 'file';
  renderCollections();
  renderResults();
}

function setOptions(select, values, label, reset) {
  const previous = select.value;
  select.replaceChildren(new Option(label, ''), ...values.map((value) => new Option(value, value)));
  if (!reset && values.includes(previous)) select.value = previous;
}

function renderCollections() {
  const tree = element('ul', '', 'collection-list');
  const children = new Map();
  const seen = new Set();

  function addFolder(list, key, name, count) {
    const item = element('li');
    const button = element('button', '', 'collection-button');
    button.type = 'button';
    button.dataset.folder = key;
    button.setAttribute('aria-pressed', String(state.folder === key));
    button.append(element('span', name), element('span', count.toLocaleString(), 'count'));
    item.append(button);
    list.append(item);
    return item;
  }

  function appendFolder(list, folder) {
    if (seen.has(folder.key)) return;
    seen.add(folder.key);
    const item = addFolder(list, folder.key, folder.name, folder.ids.size);
    if (!children.has(folder.key)) return;
    const branch = element('ul', '', 'collection-list');
    children.get(folder.key).forEach((child) => appendFolder(branch, child));
    if (branch.childElementCount) item.append(branch);
  }

  for (const folder of state.byFolder.values()) {
    if (!folder.ids.size) continue;
    const parent = state.byFolder.has(folder.parentCollection) ? folder.parentCollection : '';
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(folder);
  }
  addFolder(tree, '', 'All papers', state.papers.length);
  (children.get('') || []).forEach((folder) => appendFolder(tree, folder));
  for (const folder of state.byFolder.values()) {
    if (folder.ids.size && !seen.has(folder.key)) appendFolder(tree, folder);
  }
  $('collection-tree').replaceChildren(tree);
}

function renderDetails(paper) {
  const section = $('paper-details');
  section.replaceChildren();
  if (!paper) {
    section.append(element('p', 'Select a paper to see its details.', 'notice'));
    return;
  }
  section.append(
    element('p', [paper.kind, paper.year].filter(Boolean).join(' · '), 'detail-kind'),
    element('h2', paper.title)
  );
  if (paper.authors.length) section.append(element('p', paper.authors.join(', '), 'detail-authors'));
  const fields = element('dl');
  for (const [label, value] of [
    ['Publication', paper.venue],
    ['Date', paper.date],
    ['DOI', paper.doi],
    ['Collections', paper.folders.map((key) => state.byFolder.get(key)?.name).filter(Boolean).join(', ')]
  ]) {
    if (value) fields.append(element('dt', label), element('dd', value));
  }
  if (fields.childElementCount) section.append(fields);
  const actions = element('div', '', 'detail-links');
  const actionLabel = paper.linkLabel === 'DOI' ? 'Open DOI' : paper.linkLabel === 'Source' ? 'Open source' : 'Find on Google Scholar';
  actions.append(link(actionLabel, paper.href));
  if (paper.zotero) actions.append(link('Open in Zotero', paper.zotero));
  section.append(actions);
}

function renderResults() {
  const words = $('paper-search').value.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const year = $('year').value;
  const type = $('type').value;
  const folder = state.byFolder.get(state.folder);
  const order = $('sort').value;
  const visible = state.papers.filter((paper) =>
    (!folder || folder.ids.has(paper.id)) && (!year || year === paper.year) &&
    (!type || paper.kind === type) && words.every((word) => paper.search.includes(word)));
  visible.sort((a, b) => {
    if (order === 'year' && b.year !== a.year) return b.year.localeCompare(a.year);
    if (order === 'added' && b.added !== a.added) return b.added.localeCompare(a.added);
    return a.title.localeCompare(b.title);
  });

  state.selected = visible.includes(state.selected) ? state.selected : visible[0];
  const rows = document.createDocumentFragment();
  for (const paper of visible.slice(0, state.limit)) {
    const row = element('li', '', 'paper-row');
    const pick = element('button', '', 'paper-select');
    pick.type = 'button';
    pick.setAttribute('aria-pressed', String(paper === state.selected));
    const authors = paper.authors.slice(0, 2).join(', ') + (paper.authors.length > 2 ? ' et al.' : '');
    pick.append(element('strong', paper.title), element('span', [authors, paper.year, paper.venue || paper.kind].filter(Boolean).join(' · ')));
    pick.addEventListener('click', () => {
      state.selected = paper;
      $('paper-list').querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
      pick.setAttribute('aria-pressed', 'true');
      renderDetails(paper);
      if (matchMedia('(max-width: 62rem)').matches) $('paper-details').focus();
    });
    const source = link(paper.linkLabel, paper.href);
    source.setAttribute('aria-label', paper.linkLabel + ' for ' + paper.title);
    row.append(pick, source);
    rows.append(row);
  }
  if (!visible.length) rows.append(element('li', 'No papers match the current filters.', 'notice'));
  $('paper-list').replaceChildren(rows);
  const count = visible.length.toLocaleString();
  const total = state.papers.length.toLocaleString();
  $('paper-count').textContent = count + (visible.length === state.papers.length ? '' : ' of ' + total) +
    (visible.length === 1 && count === total ? ' paper' : ' papers');
  $('show-more').hidden = visible.length <= state.limit;
  renderDetails(state.selected);
}

async function getZotero(user, endpoint, key, signal) {
  const items = [];
  const base = new URL('https://api.zotero.org/users/' + user + '/' + endpoint);
  const headers = { 'Zotero-API-Version': '3' };
  if (key) headers['Zotero-API-Key'] = key;
  if (endpoint === 'items/top') {
    base.searchParams.set('itemType', 'journalArticle || preprint || conferencePaper || thesis || report || bookSection || book || manuscript');
  }
  const limit = 100;
  base.searchParams.set('limit', limit);
  let page = [];
  do {
    base.searchParams.set('start', items.length);
    const response = await fetch(base, { headers, signal, cache: 'no-store' });
    if (response.status === 401 || response.status === 403) throw new Error('Check the Zotero user ID and the key’s library read permission.');
    if (response.status === 429) throw new Error('Zotero is rate limiting requests. Try again shortly.');
    if (!response.ok) throw new Error('Zotero returned HTTP ' + response.status + '.');
    page = await response.json();
    if (!Array.isArray(page)) throw new Error('Zotero returned an unexpected library format.');
    items.push(...page.map(({ data }) => data));
    if (!response.headers.get('Link')?.includes('rel="next"')) break;
    const backoff = Number(response.headers.get('Backoff'));
    if (backoff > 0) throw new Error('Zotero asked the browser to wait ' + backoff + ' seconds. Try again then.');
  } while (page.length);
  return items;
}

function beginLoad() {
  activeLoad?.abort();
  activeLoad = new AbortController();
  return activeLoad;
}

async function loadCloud(credentials, { initial = false, connecting = false } = {}) {
  const controller = beginLoad();
  const status = $(connecting ? 'source-status' : 'sync-status');
  const submit = $('connect-form').querySelector('button[type="submit"]');
  const refresh = $('refresh');
  const { user, key } = credentials;
  submit.disabled = connecting;
  refresh.disabled = true;
  status.textContent = key ? 'Reading Zotero papers and collections…' : 'Checking Zotero for updates…';
  const timeout = setTimeout(() => controller.abort('timeout'), 120000);

  try {
    const [papers, collections] = await Promise.all([
      getZotero(user, key ? 'items/top' : 'publications/items/top', key, controller.signal),
      key ? getZotero(user, 'collections', key, controller.signal) : []
    ]);
    if (activeLoad !== controller) return;
    setCatalog({ papers, collections }, key ? 'cloud' : 'public',
      'Synced ' + new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date()), credentials);
    if (connecting) $('source-dialog').close();
  } catch (error) {
    if (activeLoad !== controller) return;
    controller.abort();
    if (initial && state.papers.length) {
      status.textContent = 'Showing the saved public catalog. Refresh to retry Zotero.';
    } else {
      const detail = controller.signal.reason === 'timeout' ? ' Zotero took too long to respond.' : ' ' + error.message;
      status.textContent = 'Sync failed.' + detail;
    }
  } finally {
    clearTimeout(timeout);
    if (activeLoad === controller) {
      refresh.disabled = false;
      submit.disabled = false;
    }
  }
}

$('collection-tree').addEventListener('click', (event) => {
  const button = event.target.closest('[data-folder]');
  if (!button) return;
  $('collection-tree').querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-pressed', 'true');
  state.folder = button.dataset.folder;
  state.limit = PAGE_SIZE;
  renderResults();
});

for (const id of ['paper-search', 'year', 'type', 'sort']) {
  $(id).addEventListener(id === 'paper-search' ? 'input' : 'change', () => {
    state.limit = PAGE_SIZE;
    renderResults();
  });
}
$('show-more').addEventListener('click', () => {
  const previous = state.limit;
  state.limit += PAGE_SIZE;
  renderResults();
  $('paper-list').children[previous]?.querySelector('button')?.focus();
});
$('open-source').addEventListener('click', () => {
  $('source-status').textContent = '';
  $('source-dialog').showModal();
});
$('close-source').addEventListener('click', () => $('source-dialog').close());
$('source-dialog').addEventListener('close', () => {
  $('connect-form').elements.key.value = '';
  if ($('connect-form').querySelector('button[type="submit"]').disabled) {
    beginLoad();
    $('connect-form').querySelector('button[type="submit"]').disabled = false;
    $('refresh').disabled = false;
  }
});
$('connect-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const { user, key } = event.currentTarget.elements;
  const secret = key.value.trim();
  if (!secret) {
    $('source-status').textContent = 'Enter a Zotero API key.';
    return;
  }
  void loadCloud({ user: user.value, key: secret }, { connecting: true });
});
$('refresh').addEventListener('click', () => void loadCloud(state.credentials || { user: PUBLIC_USER }));
$('show-public').addEventListener('click', () => {
  setCatalog(publicSnapshot, 'public', 'Showing the saved public catalog.');
  void loadCloud({ user: PUBLIC_USER }, { initial: true });
});
$('import-file').addEventListener('change', async (event) => {
  const input = event.currentTarget;
  const file = input.files[0];
  if (!file) return;
  try {
    const catalog = JSON.parse(await file.text());
    setCatalog(catalog, 'file', 'Loaded from a local file.');
    beginLoad();
    $('refresh').disabled = false;
    $('connect-form').querySelector('button[type="submit"]').disabled = false;
    $('source-dialog').close();
  } catch (error) {
    $('source-status').textContent = 'Import failed. ' + error.message;
  } finally {
    input.value = '';
  }
});

let publicSnapshot = { papers: [], collections: [] };
try {
  const response = await fetch('publications.json');
  if (response.ok) publicSnapshot = await response.json();
} catch {
  // The public Zotero feed can still load if the saved catalog is unavailable.
}
if (!activeLoad) {
  setCatalog(publicSnapshot, 'public', 'Showing the saved public catalog.');
  void loadCloud({ user: PUBLIC_USER }, { initial: true });
}
