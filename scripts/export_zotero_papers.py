#!/usr/bin/env python3
"""Export a read-only local Zotero catalog for the ResearchStarter paper library."""

import argparse
import json
import re
import sqlite3
import tempfile
from pathlib import Path

PAPER_TYPES = (
    "journalArticle", "preprint", "conferencePaper", "thesis", "report",
    "bookSection", "book", "manuscript",
)
FIELDS = (
    "title", "date", "DOI", "url", "publicationTitle", "proceedingsTitle",
    "bookTitle", "repository", "university", "institution", "publisher",
)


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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", type=Path, default=Path.home() / "Zotero" / "zotero.sqlite")
    args = parser.parse_args()
    database = args.database.expanduser().resolve(strict=True)
    output = database.with_name("researchstarter-library.json")
    with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as db:
        db.execute("BEGIN")
        data = catalog(db)
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=output.parent, delete=False
    ) as snapshot:
        pending = Path(snapshot.name)
        try:
            json.dump(data, snapshot, ensure_ascii=False, separators=(",", ":"))
            snapshot.write("\n")
            snapshot.close()
            pending.replace(output)
        finally:
            pending.unlink(missing_ok=True)
    print(f"Exported {len(data['papers']):,} papers to {output}")


if __name__ == "__main__":
    main()
