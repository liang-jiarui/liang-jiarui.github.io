import { FolderBrowser, normalizeTree } from './folders.js?v=collection-columns';

const PAGE_SIZE = 25;
const TYPES = {
  journalArticle: 'Journal article', preprint: 'Preprint', conferencePaper: 'Conference paper',
  thesis: 'Thesis', report: 'Report', bookSection: 'Book chapter', book: 'Book', manuscript: 'Manuscript',
  'article-journal': 'Journal article', article: 'Preprint', 'paper-conference': 'Conference paper',
  chapter: 'Book chapter', 'entry-encyclopedia': 'Reference entry'
};
const sourceLabels = {
  public: 'Zotero catalog',
  file: 'Imported Zotero library · This tab'
};
const $ = (id) => document.getElementById(id);
const state = { mode: 'public', papers: [], limit: PAGE_SIZE };
const folders = new FolderBrowser(() => {
  state.limit = PAGE_SIZE;
  renderResults();
});
let publishedCatalog;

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
  if (!isCSL && (!catalog || !Array.isArray(catalog.papers))) {
    throw new Error('Choose a ResearchStarter snapshot or a CSL JSON export.');
  }
  const records = isCSL ? catalog : catalog.papers;
  const collectionRecords = Array.isArray(catalog.collections) ? catalog.collections : [];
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
      record.repository || record.university || record.institution || record.publisher || record['container-title'] || '').trim();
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
  return { papers, collections: normalizeTree(collectionRecords) };
}

function setCatalog(catalog, mode, message) {
  const next = normalizeCatalog(catalog, mode);
  const modeChanged = state.mode !== mode;
  const selected = state.selected;
  Object.assign(state, { papers: next.papers, mode, limit: PAGE_SIZE });
  state.selected = modeChanged || !selected ? null : state.papers.find((paper) => paper.title === selected.title);
  if (modeChanged) $('paper-search').value = '';

  setOptions($('year'), [...new Set(state.papers.map((paper) => paper.year).filter(Boolean))].sort().reverse(), 'All years', modeChanged);
  setOptions($('type'), [...new Set(state.papers.map((paper) => paper.kind))].sort(), 'All types', modeChanged);
  const addedOption = $('sort').querySelector('[value="added"]');
  addedOption.hidden = !state.papers.some((paper) => paper.added);
  if (addedOption.hidden && $('sort').value === 'added') $('sort').value = 'year';
  $('source-name').textContent = sourceLabels[mode];
  $('sync-status').textContent = message;
  $('show-public').hidden = mode === 'public';
  $('retry').hidden = true;
  folders.load(next.collections, next.papers, Array.isArray(catalog.collections));
}

function setOptions(select, values, label, reset) {
  const previous = select.value;
  select.replaceChildren(new Option(label, ''), ...values.map((value) => new Option(value, value)));
  if (!reset && values.includes(previous)) select.value = previous;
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
    ['Collections', folders.names(paper.folders).join(', ')]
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
  const folderPapers = folders.selectedPapers();
  const order = $('sort').value;
  const visible = state.papers.filter((paper) =>
    (!folderPapers || folderPapers.has(paper.id)) && (!year || year === paper.year) &&
    (!type || paper.kind === type) && words.every((word) => paper.search.includes(word)));
  visible.sort((a, b) => {
    if (order === 'year' && b.year !== a.year) return b.year.localeCompare(a.year);
    if (order === 'added' && b.added !== a.added) return b.added.localeCompare(a.added);
    return a.title.localeCompare(b.title);
  });

  const shown = visible.slice(0, state.limit);
  state.selected = shown.includes(state.selected) ? state.selected : shown[0];
  const rows = document.createDocumentFragment();
  for (const paper of shown) {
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
      if (matchMedia('(max-width: 74rem)').matches) $('paper-details').focus();
    });
    const source = link(paper.linkLabel, paper.href);
    source.setAttribute('aria-label', paper.linkLabel + ' for ' + paper.title);
    row.append(pick, source);
    rows.append(row);
  }
  if (!visible.length) {
    const message = folderPapers?.size === 0 ? 'No papers in this collection.' : 'No papers match the current filters.';
    rows.append(element('li', message, 'notice'));
  }
  $('paper-list').replaceChildren(rows);
  const count = visible.length.toLocaleString();
  const total = state.papers.length.toLocaleString();
  $('paper-count').textContent = count + (visible.length === state.papers.length ? '' : ' of ' + total) +
    (visible.length === 1 && count === total ? ' paper' : ' papers');
  $('show-more').hidden = visible.length <= state.limit;
  renderDetails(state.selected);
}

async function showPublished() {
  const previousMode = state.mode;
  $('retry').hidden = true;
  $('sync-status').textContent = 'Loading papers…';
  try {
    if (!publishedCatalog) {
      const response = await fetch('catalog.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      publishedCatalog = await response.json();
    }
    if (state.mode !== previousMode) return;
    const date = new Date(publishedCatalog.exportedAt);
    const message = Number.isFinite(date.valueOf())
      ? 'Exported ' + new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
      : 'Published catalog';
    setCatalog(publishedCatalog, 'public', message);
  } catch {
    if (state.mode !== previousMode) return;
    publishedCatalog = null;
    $('sync-status').textContent = 'The published catalog could not load.';
    $('retry').hidden = false;
  }
}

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
$('open-source').addEventListener('click', () => $('import-file').click());
$('import-plan').addEventListener('click', () => $('import-file').click());
$('show-public').addEventListener('click', () => void showPublished());
$('retry').addEventListener('click', () => void showPublished());
$('import-file').addEventListener('change', async (event) => {
  const input = event.currentTarget;
  const file = input.files[0];
  if (!file) return;
  try {
    const catalog = JSON.parse(await file.text());
    if (!folders.importPlan(catalog)) setCatalog(catalog, 'file', 'Loaded from a local file.');
  } catch (error) {
    $('sync-status').textContent = 'Import failed. ' + error.message;
  } finally {
    input.value = '';
  }
});

void showPublished();
