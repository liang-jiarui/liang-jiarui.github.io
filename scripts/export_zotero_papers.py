#!/usr/bin/env python3
"""Export a read-only local Zotero catalog for the ResearchStarter paper library."""

import argparse
import json
import re
import sqlite3
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

PAPER_TYPES = (
    "journalArticle", "preprint", "conferencePaper", "thesis", "report",
    "bookSection", "book", "manuscript",
)
FIELDS = (
    "title", "date", "DOI", "url", "publicationTitle", "proceedingsTitle",
    "bookTitle", "repository", "university", "institution", "publisher",
)
VENUE_FIELDS = FIELDS[4:]
PUBLIC_FIELDS = ("itemType", "title", "date", *VENUE_FIELDS)
TITLE_SEARCH_TYPES = {"journalArticle", "book", "bookSection", "conferencePaper", "thesis"}
CREATOR_ROLES = {"author", "contributor", "editor"}
ARTICLE_PARAMS = {
    "kns.cnki.net": {"dbcode", "dbname", "filename"},
    "gb.global.cnki.net": {"dbcode", "dbname", "filename"},
    "www.scopus.com": {"eid"},
    "zzxx.cnjournals.com": {"file_no"},
}


def catalog(db):
    paper_items = """
        SELECT i.itemID FROM items i
        JOIN itemTypesCombined t USING (itemTypeID)
        WHERE i.libraryID = (SELECT libraryID FROM libraries WHERE type = 'user')
          AND i.itemID NOT IN (SELECT itemID FROM deletedItems)
          AND t.typeName IN ({})
    """.format(",".join("?" for _ in PAPER_TYPES))
    papers = {
        item_id: {"key": key, "itemType": kind, "dateAdded": added, "creators": [], "collections": []}
        for item_id, key, kind, added in db.execute(f"""
            SELECT i.itemID, i.key, t.typeName, i.dateAdded FROM items i
            JOIN itemTypesCombined t USING (itemTypeID)
            WHERE i.itemID IN ({paper_items}) ORDER BY i.itemID
        """, PAPER_TYPES)
    }

    fields = ",".join("?" for _ in FIELDS)
    for item_id, field, value in db.execute(f"""
        SELECT d.itemID, f.fieldName, v.value FROM itemData d
        JOIN fieldsCombined f USING (fieldID)
        JOIN itemDataValues v USING (valueID)
        WHERE d.itemID IN ({paper_items}) AND f.fieldName IN ({fields})
    """, PAPER_TYPES + FIELDS):
        if field == "date":
            # The local database prefixes the original date string with an ISO sort date.
            prefix = re.match(r"^\d{4}-\d{2}-\d{2}\s+(.+)$", value)
            value = prefix[1] if prefix else value
        papers[item_id][field] = value

    for item_id, role, first, last, single in db.execute(f"""
        SELECT ic.itemID, t.creatorType, c.firstName, c.lastName, c.fieldMode FROM itemCreators ic
        JOIN creators c USING (creatorID)
        JOIN creatorTypes t USING (creatorTypeID)
        WHERE ic.itemID IN ({paper_items}) ORDER BY ic.itemID, ic.orderIndex
    """, PAPER_TYPES):
        creator = {"name": last} if single else {"firstName": first, "lastName": last}
        papers[item_id]["creators"].append({"creatorType": role, **creator})

    collections = {}
    parents = {}
    for cid, key, name, parent in db.execute("""
        SELECT collectionID, key, collectionName, parentCollectionID FROM collections
        WHERE libraryID = (SELECT libraryID FROM libraries WHERE type = 'user')
          AND collectionID NOT IN (SELECT collectionID FROM deletedCollections)
        ORDER BY collectionID
    """):
        collections[cid] = {"key": key, "name": name}
        parents[cid] = parent
    for cid, parent in parents.items():
        if parent in collections:
            collections[cid]["parentCollection"] = collections[parent]["key"]
    for item_id, cid in db.execute(f"""
        SELECT itemID, collectionID FROM collectionItems
        WHERE itemID IN ({paper_items}) ORDER BY itemID, collectionID
    """, PAPER_TYPES):
        if cid in collections:
            papers[item_id]["collections"].append(collections[cid]["key"])

    return {
        "papers": [paper for paper in papers.values() if paper.get("title", "").strip()],
        "collections": list(collections.values()),
    }


def public_url(value):
    try:
        url = urlsplit(value.strip())
    except ValueError:
        return ""
    host = url.hostname or ""
    if (url.scheme not in {"http", "https"} or url.netloc.lower() != host
            or not re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,}", host)
            or host.endswith((".local", ".localhost", ".internal", ".test", ".invalid", ".lan", ".example"))):
        return ""
    params = {
        name.lower(): value
        for name, value in parse_qsl(url.query)
        if name.lower() in ARTICLE_PARAMS.get(host, ())
        and re.fullmatch(r"[a-zA-Z0-9_.-]{1,80}", value)
    }
    if url.query and not params:
        return ""
    return urlunsplit((url.scheme, host, url.path, urlencode(params), ""))


def public_catalog(data):
    papers = []
    for item in data["papers"]:
        doi = re.sub(r"^(?:https?://(?:dx\.)?doi\.org/|doi:\s*)", "", item.get("DOI", "").strip(), flags=re.I)
        doi = doi if re.fullmatch(r"10\.\d{4,9}/[^\s?#]+", doi) else ""
        url = "" if doi else public_url(item.get("url", ""))
        has_publication = (
            item["itemType"] in TITLE_SEARCH_TYPES
            and any(item.get(field, "").strip() for field in VENUE_FIELDS)
            and re.search(r"\b(?:1\d{3}|2[01]\d{2})\b", item.get("date", ""))
        )
        if not (doi or url or has_publication):
            continue
        paper = {field: item[field].strip() for field in PUBLIC_FIELDS if item.get(field, "").strip()}
        if doi:
            paper["DOI"] = doi
        if url:
            paper["url"] = url
        paper["creators"] = [
            person for person in item["creators"] if person["creatorType"] in CREATOR_ROLES
        ]
        paper["collections"] = item["collections"]
        papers.append(paper)
    return papers


def export(output, data, *, public):
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=output.parent, delete=False
    ) as snapshot:
        pending = Path(snapshot.name)
        try:
            if public:
                snapshot.write('{"exportedAt": ' + json.dumps(data["exportedAt"]) + ', "papers": [\n')
                snapshot.write(",\n".join(json.dumps(paper, ensure_ascii=False) for paper in data["papers"]))
                snapshot.write('\n], "collections": [\n')
                snapshot.write(",\n".join(json.dumps(folder, ensure_ascii=False) for folder in data["collections"]))
                snapshot.write("\n]}\n")
            else:
                json.dump(data, snapshot, ensure_ascii=False, separators=(",", ":"))
                snapshot.write("\n")
            snapshot.close()
            pending.replace(output)
        finally:
            pending.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=Path.home() / "Zotero" / "zotero.sqlite")
    parser.add_argument("--public", action="store_true", help="Write the GitHub Pages catalog instead of a private snapshot")
    args = parser.parse_args()
    database = args.database.expanduser().resolve(strict=True)
    with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as db:
        db.execute("BEGIN")
        data = catalog(db)
    output = database.with_name("researchstarter-library.json")
    if args.public:
        output = Path(__file__).resolve().parents[1] / "research-starter/papers/catalog.json"
        papers = public_catalog(data)
        if not papers:
            parser.exit(1, "No publishable records found. The published catalog was left intact.\n")
        current = json.loads(output.read_text(encoding="utf-8")) if output.is_file() else {}
        if papers == current.get("papers") and data["collections"] == current.get("collections"):
            print(f"The public catalog already contains these {len(papers):,} records and their collections.")
            return
        print(f"Selected {len(papers):,} public bibliographic records from {len(data['papers']):,} local records.")
        data = {
            "exportedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "papers": papers,
            "collections": data["collections"],
        }
    export(output, data, public=args.public)
    print(f"Exported {len(data['papers']):,} papers to {output}")


if __name__ == "__main__":
    main()
