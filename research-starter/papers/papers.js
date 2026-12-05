import { FolderBrowser, normalizeTree } from './folders.js?v=library-redesign';

const PAGE_SIZE = 25;
const TYPES = {
  journalArticle: 'Journal article', preprint: 'Preprint', conferencePaper: 'Conference paper',
  thesis: 'Thesis', report: 'Report', bookSection: 'Book chapter', book: 'Book', manuscript: 'Manuscript',
  'article-journal': 'Journal article', article: 'Preprint', 'paper-conference': 'Conference paper',
  chapter: 'Book chapter', 'entry-encyclopedia': 'Reference entry'
};
const sourceLabels = {
  public: 'Published Zotero catalog',
  file: 'Imported Zotero library · This tab'
};
const $ = (id) => document.getElementById(id);
const state = { mode: 'public', papers: [], limit: PAGE_SIZE, ready: false, request: 0 };
const folders = new FolderBrowser(() => {
  state.limit = PAGE_SIZE;
  renderResults();
});
const collectionLayout = matchMedia('(max-width: 49rem)');
const paperSearch = $('paper-search');
const paperList = $('paper-list');
const details = $('paper-details');
const tools = $('library-tools');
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

function searchText(value) {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

function publicationOrder(date, year) {
  const parts = String(date || '').trim().match(/^(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?$/);
  return parts ? [parts[1], (parts[2] || '').padStart(2, '0'), (parts[3] || '').padStart(2, '0')].join('') : year.padEnd(8, '0');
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
      published: publicationOrder(date, year),
      abstract: String(record.abstractNote || record.abstract || '').trim(),
      added: String(record.dateAdded || ''), folders,
      href: sourceLink || 'https://scholar.google.com/scholar?q=' + encodeURIComponent(title),
      linkLabel: doiLink || sourceLink ? 'Open paper' : 'Find paper',
      zotero: hasLocalKey ? 'zotero://select/library/items/' + key : '',
      search: searchText([title, authors.join(' '), venue, doi, year, TYPES[type]].join(' '))
    }];
  });
  return { papers, collections: normalizeTree(collectionRecords) };
}

function setCatalog(catalog, mode, message) {
  const next = normalizeCatalog(catalog, mode);
  const modeChanged = state.mode !== mode;
  Object.assign(state, { papers: next.papers, mode, limit: PAGE_SIZE, ready: true });
  if (modeChanged) paperSearch.value = '';
  for (const id of ['year', 'type', 'sort']) $(id).disabled = false;
  $('paper-list').closest('.results').setAttribute('aria-busy', 'false');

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

function actionButton(label, action) {
  const button = element('button', label);
  button.type = 'button';
  button.addEventListener('click', action);
  return button;
}

function openDetails(paper) {
  const heading = element('h2', paper.title);
  heading.id = 'detail-title';
  const content = $('detail-content');
  content.replaceChildren(element('p', [paper.kind, paper.year].filter(Boolean).join(' · '), 'detail-kind'), heading);
  if (paper.authors.length) content.append(element('p', paper.authors.join(', '), 'detail-authors'));

  const fields = element('dl');
  for (const [label, value] of [
    ['Publication', paper.venue],
    ['Date', paper.date],
    ['DOI', paper.doi],
    ['Collections', folders.names(paper.folders).join(', ')]
  ]) {
    if (value) fields.append(element('dt', label), element('dd', value));
  }
  if (fields.childElementCount) content.append(fields);

  const actions = element('div', '', 'detail-links');
  const source = link(paper.linkLabel === 'Find paper' ? 'Find on Google Scholar' : 'Open paper', paper.href);
  source.className = 'detail-primary';
  const feedback = element('p', '', 'citation-feedback');
  feedback.setAttribute('role', 'status');
  const citationText = element('textarea');
  citationText.id = 'citation-text';
  citationText.rows = 4;
  citationText.readOnly = true;
  citationText.hidden = true;
  citationText.setAttribute('aria-label', 'Citation text');
  citationText.value = [
    paper.authors.join(', '), paper.year && '(' + paper.year + ')', paper.title, paper.venue,
    paper.doi && paper.href
  ].filter(Boolean).join(' · ');
  const copy = actionButton('Copy citation', async () => {
    try {
      await navigator.clipboard.writeText(citationText.value);
      feedback.textContent = 'Citation copied.';
    } catch {
      feedback.textContent = 'Select and copy the citation below.';
      citationText.hidden = false;
      citationText.focus();
      citationText.select();
    }
  });
  actions.append(source, copy);
  if (paper.zotero) {
    const zotero = link('Open in Zotero', paper.zotero);
    zotero.className = 'paper-source';
    actions.append(zotero);
  }
  content.append(actions, feedback, citationText);

  if (paper.abstract) {
    const abstract = element('section', '', 'detail-abstract');
    abstract.append(element('h3', 'Abstract'), element('p', paper.abstract));
    content.append(abstract);
  }
  details.showModal();
  details.scrollTop = 0;
}

function paperRow(paper) {
  const row = element('li', '', 'paper-row');
  const symbol = element('span', '', 'paper-symbol');
  symbol.setAttribute('aria-hidden', 'true');

  const info = element('div', '', 'paper-info');
  const heading = element('h3');
  const pick = actionButton(paper.title, (event) => {
    event.currentTarget.focus({ preventScroll: true });
    openDetails(paper);
  });
  pick.className = 'paper-select';
  pick.setAttribute('aria-haspopup', 'dialog');
  heading.append(pick);
  info.append(element('p', [paper.kind, paper.year].filter(Boolean).join(' · '), 'paper-kind'), heading);

  const byline = element('p', '', 'paper-byline');
  if (paper.authors.length) {
    const authors = paper.authors.slice(0, 2).join(', ') + (paper.authors.length > 2 ? ' et al.' : '');
    byline.append(element('span', authors));
  }
  if (paper.venue) byline.append(element('span', paper.venue, 'paper-venue'));
  if (byline.childElementCount) info.append(byline);

  const source = link(paper.linkLabel, paper.href);
  source.className = 'paper-source';
  source.setAttribute('aria-label', paper.linkLabel + ': ' + paper.title + ' (opens in a new tab)');
  const arrow = element('span', '↗');
  arrow.setAttribute('aria-hidden', 'true');
  source.append(arrow);
  row.append(symbol, info, source);
  return row;
}

function updateSearchControl() {
  $('clear-search').hidden = !paperSearch.value;
  $('search-shortcut').hidden = Boolean(paperSearch.value);
}

function updateResults() {
  state.limit = PAGE_SIZE;
  renderResults();
}

function clearSearch() {
  paperSearch.value = '';
  updateResults();
  paperSearch.focus();
}

function clearFilters() {
  paperSearch.value = '';
  $('year').value = '';
  $('type').value = '';
  updateResults();
  $('results-heading').focus({ preventScroll: true });
}

function showAllPapers() {
  $('collection-search').value = '';
  folders.selectFolder('');
  $('results-heading').focus({ preventScroll: true });
}

function renderActiveFilters(year, type, query) {
  const filters = $('active-filters');
  const buttons = [];
  for (const [id, value] of [['year', year], ['type', type]]) {
    if (!value) continue;
    const button = actionButton(value + ' ×', () => {
      $(id).value = '';
      updateResults();
      $(id).focus();
    });
    button.setAttribute('aria-label', 'Remove ' + value + ' filter');
    buttons.push(button);
  }
  if (buttons.length > 1 || (buttons.length && query)) {
    const reset = actionButton('Clear filters', clearFilters);
    reset.className = 'reset-button';
    buttons.push(reset);
  }
  filters.replaceChildren(...buttons);
  filters.hidden = !buttons.length;
}

function showNotice(title, message, ...actions) {
  $('notice-title').textContent = title;
  $('notice-message').textContent = message;
  $('notice-actions').replaceChildren(...actions);
  $('paper-notice').hidden = false;
}

function renderResults() {
  updateSearchControl();
  if (!state.ready) return;

  const year = $('year').value;
  const type = $('type').value;
  const query = searchText(paperSearch.value.trim()).replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/, '');
  const words = query.split(/\s+/).filter(Boolean);
  const folderPapers = folders.selectedPapers();
  const order = $('sort').value;
  const visible = state.papers.filter((paper) =>
    (!folderPapers || folderPapers.has(paper.id)) && (!year || year === paper.year) &&
    (!type || paper.kind === type) && words.every((word) => paper.search.includes(word)));
  visible.sort((a, b) => {
    if (order === 'year' && b.published !== a.published) return b.published.localeCompare(a.published);
    if (order === 'added' && b.added !== a.added) return b.added.localeCompare(a.added);
    return a.title.localeCompare(b.title);
  });

  const parentPath = folders.parentPath();
  $('folder-path').textContent = parentPath;
  $('folder-path').hidden = !parentPath;
  $('results-heading').textContent = folders.name();
  renderActiveFilters(year, type, query);

  const shown = visible.slice(0, state.limit);
  paperList.replaceChildren(...shown.map(paperRow));
  const count = visible.length.toLocaleString();
  const label = visible.length === 1 ? 'paper' : 'papers';
  $('paper-count').textContent = shown.length < visible.length
    ? 'Showing ' + shown.length.toLocaleString() + ' of ' + count + ' ' + label
    : count + ' ' + label;

  $('paper-notice').hidden = Boolean(visible.length);
  const more = $('show-more');
  more.hidden = shown.length === visible.length;
  more.textContent = 'Show ' + Math.min(PAGE_SIZE, visible.length - shown.length) + ' more papers';
  if (visible.length) return;

  const actions = [];
  if (query || year || type) actions.push(actionButton('Clear search and filters', clearFilters));
  if (folderPapers) actions.push(actionButton('Browse all papers', showAllPapers));
  if (!state.papers.length) {
    showNotice('No papers in this library', 'Import a Zotero file with bibliographic records or return to the published catalog.',
      actionButton('Import Zotero file', () => $('import-file').click()));
  } else if (folderPapers?.size === 0) {
    showNotice('No papers in this collection', 'Choose another collection or browse the full library.', ...actions);
  } else {
    showNotice('No matching papers', 'Try a different search or remove a filter.', ...actions);
  }
}

async function showPublished() {
  const request = ++state.request;
  $('retry').hidden = true;
  $('sync-status').textContent = 'Loading papers…';
  if (!state.ready) {
    $('paper-notice').hidden = true;
    paperList.closest('.results').setAttribute('aria-busy', 'true');
  }
  try {
    if (!publishedCatalog) {
      const response = await fetch('catalog.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      publishedCatalog = await response.json();
    }
    if (request !== state.request) return;
    const date = new Date(publishedCatalog.exportedAt);
    const message = Number.isFinite(date.valueOf())
      ? 'Exported ' + new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
      : 'Published catalog';
    setCatalog(publishedCatalog, 'public', message);
  } catch {
    if (request !== state.request) return;
    publishedCatalog = null;
    $('sync-status').textContent = 'The published catalog could not load.';
    if (state.ready) {
      $('retry').hidden = false;
    } else {
      paperList.closest('.results').setAttribute('aria-busy', 'false');
      showNotice('The library could not load', 'Try loading the published catalog again or import a Zotero file.',
        actionButton('Retry', () => void showPublished()),
        actionButton('Import Zotero file', () => $('import-file').click()));
    }
  }
}

function openCollections(open) {
  $('collections').classList.toggle('is-open', open);
  $('toggle-collections').setAttribute('aria-expanded', String(open));
}

function revealEditor() {
  if ($('folder-editor').hidden) return;
  openCollections(true);
  $('folder-editor-heading').focus();
}

for (const id of ['paper-search', 'year', 'type', 'sort']) {
  $(id).addEventListener(id === 'paper-search' ? 'input' : 'change', updateResults);
}
$('clear-search').addEventListener('click', clearSearch);
$('toggle-collections').addEventListener('click', (event) => {
  openCollections(event.currentTarget.getAttribute('aria-expanded') !== 'true');
});
$('collection-browser').addEventListener('click', (event) => {
  if (!collectionLayout.matches || !$('folder-editor').hidden || !event.target.closest('[data-folder], [data-group]')) return;
  openCollections(false);
  $('results-heading').focus();
});
document.addEventListener('keydown', (event) => {
  if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented ||
      event.target.closest?.('input, textarea, select, [contenteditable]') || details.open) return;
  event.preventDefault();
  paperSearch.focus();
});
details.addEventListener('click', (event) => {
  if (event.target !== details) return;
  const { left, right, top, bottom } = details.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) details.close();
});
$('show-more').addEventListener('click', () => {
  const previous = state.limit;
  state.limit += PAGE_SIZE;
  renderResults();
  paperList.children[previous]?.querySelector('.paper-select')?.focus();
});
$('open-source').addEventListener('click', () => $('import-file').click());
$('organize-folders').addEventListener('click', () => {
  tools.open = false;
  if ($('folder-editor').hidden) tools.querySelector('summary').focus();
  else revealEditor();
});
$('close-folder-editor').addEventListener('click', () => {
  folders.toggleEditor(false);
  tools.querySelector('summary').focus();
});
$('import-plan').addEventListener('click', () => $('import-file').click());
$('show-public').addEventListener('click', () => void showPublished());
$('retry').addEventListener('click', () => void showPublished());
$('import-file').addEventListener('change', async (event) => {
  const input = event.currentTarget;
  const file = input.files[0];
  if (!file) return;
  try {
    const catalog = JSON.parse(await file.text());
    if (folders.importPlan(catalog)) {
      revealEditor();
    } else {
      setCatalog(catalog, 'file', 'Loaded from a local file.');
      state.request++;
      $('results-heading').focus({ preventScroll: true });
    }
    tools.open = false;
  } catch (error) {
    $('sync-status').textContent = 'Import failed. ' + error.message;
  } finally {
    input.value = '';
  }
});

void showPublished();
