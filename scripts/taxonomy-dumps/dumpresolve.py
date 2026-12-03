"""Resolve a list of plant names against iNaturalist + COL XR dumps offline and compare with assignBNames output.
Usage: python3 -I dumpresolve.py <inat opendata taxa.csv> <col NameUsage.tsv> <assigned.csv> <outdir> [nameField]
"""
import csv, sys, re, collections, json, pickle, os

inatTaxa, colFile, assignedFile, outDir = sys.argv[1:5]
nameField = sys.argv[5] if len(sys.argv) > 5 else "scientificName"
csv.field_size_limit(10**9)
TRACH = "211194"

def sanitize(name):
    name = name.strip()
    for rem in [" sp.", " spp.", "?", " / ", " x "]:
        i = name.find(rem)
        if i != -1 and not re.search(r"sp\.[A-Z0-9]", name):
            name = name[:i]
    name = re.sub(r" (\(.*\))", "", name)
    for s in [" ssp.", " subs.", " subsp.", " grp.", " grp", " group", " var.", " ined.", " etc.", " aff.", " agg.",
              " s.lat.", " s. lat.", " f.", " species complex", " complex"]:
        name = name.replace(s, "", 1)
    name = name.replace(" nr ", " ").replace(" cf. ", " ").replace(" cf ", " ")
    name = re.sub(r"^x ", "× ", name)
    return name

def normCol(name):
    name = re.sub(r" (subsp\.|var\.|f\.|forma|subvar\.|nothosubsp\.|nothovar\.) ", " ", name)
    return name.replace("× ", "×").replace("×", "× ").replace("  ", " ")

def normKey(name):
    # Key for comparison tolerant of hybrid sign spacing
    return name.replace("× ", "×").replace("×", "× ").strip()

# ---- iNat
inatByName = collections.defaultdict(list)  # name -> [(id, rank, active)]
inatById = {}
with open(inatTaxa, newline="") as f:
    r = csv.reader(f, delimiter="\t")
    next(r)
    for tid, anc, rl, rank, name, active in r:
        anc_ids = anc.split("/")
        if TRACH in anc_ids or tid == TRACH:
            act = active == "true"
            inatByName[normKey(name)].append((tid, rank, act))
            inatById[tid] = (name, rank, act, anc)
print("iNat Tracheophyta taxa", len(inatById), "active", sum(1 for v in inatById.values() if v[2]))

# ---- COL
cache = os.path.join(outDir, "col_trach.pickle")
if os.path.exists(cache):
    colById, colByName = pickle.load(open(cache, "rb"))
else:
    parent = {}
    rows = []
    with open(colFile, newline="") as f:
        r = csv.reader(f, delimiter="\t", quoting=csv.QUOTE_NONE)
        hdr = next(r)
        for row in r:
            if len(row) < 6:
                continue
            cid, pid, status, rank, name, auth = row[:6]
            if status != "synonym" and status != "ambiguous synonym" and status != "misapplied":
                parent[cid] = pid
            rows.append((cid, pid, status, rank, name))
    trachId = [r for r in rows if r[4] == "Tracheophyta" and r[3] == "phylum"][0][0]
    memo = {trachId: True}
    def inTrach(cid):
        path = []
        res = False
        while cid and cid not in memo:
            path.append(cid)
            cid = parent.get(cid)
        res = memo.get(cid, False) if cid else False
        for p in path:
            memo[p] = res
        return res
    colById = {}
    colByName = collections.defaultdict(list)
    for cid, pid, status, rank, name in rows:
        acc = pid if "synonym" in status or status == "misapplied" else cid
        if inTrach(acc):
            colById[cid] = (name, status, rank, pid)
            colByName[normKey(normCol(name))].append(cid)
    colByName = dict(colByName)
    del rows, parent
    pickle.dump((colById, colByName), open(cache, "wb"))
print("COL Tracheophyta usages", len(colById))

colSynsOf = collections.defaultdict(list)
for cid, (name, status, rank, pid) in colById.items():
    if "synonym" in status:
        colSynsOf[pid].append(cid)

def colAccepted(cid):
    name, status, rank, pid = colById[cid]
    return pid if "synonym" in status or status == "misapplied" else cid

def activeInat(name, rank=None):
    c = [x for x in inatByName.get(normKey(name), []) if x[2]]
    if len(c) > 1 and rank:
        cr = [x for x in c if x[1] == rank]
        c = cr or c
    return c

def resolve(raw, rank):
    name = sanitize(raw)
    c = activeInat(name, rank)
    if len(c) == 1:
        return "inat-exact", c[0][0], name, ""
    if len(c) > 1:
        return "inat-ambiguous", "", name, ";".join(x[0] for x in c)
    inactive = [x for x in inatByName.get(normKey(name), []) if not x[2]]
    # COL synonymy: collect all names in the accepted clusters this name belongs to
    cids = colByName.get(normKey(name), [])
    accs = set(colAccepted(c) for c in cids if c in colById)
    cands = set()
    for a in accs:
        if a not in colById:
            continue
        for member in [a] + colSynsOf.get(a, []):
            for x in activeInat(normCol(colById[member][0])):
                cands.add(x[0])
    note = ("inactive-in-iNat " if inactive else "") + ("in-COL" if cids else "not-in-COL")
    if len(cands) > 1:
        # Rule 1: prefer the iNat taxon carrying COL's accepted name
        accNames = set(normKey(normCol(colById[a][0])) for a in accs if a in colById)
        pref = [c for c in cands if normKey(inatById[c][0]) in accNames]
        if len(pref) == 1:
            return "col-accepted-pref", pref[0], name, note
        # Rule 2: collapse to a candidate which is an ancestor of all the others
        for c in cands:
            if all(o == c or c in inatById[o][3].split("/") for o in cands):
                return "col-ancestor-collapse", c, name, note
    if len(cands) == 1:
        return "col-synonymy", cands.pop(), name, note
    if len(cands) > 1:
        return "col-ambiguous", "", name, note + " " + ";".join(sorted(cands))
    return "unresolved", "", name, note

rows = list(csv.DictReader(open(assignedFile, newline="", encoding="utf-8-sig")))
out = []
tally = collections.Counter()
for row in rows:
    raw = row[nameField]
    rank = row.get("taxonRank") or row.get("taxon_rank") or None
    method, tid, sane, note = resolve(raw, rank)
    truthId = row.get("iNaturalistTaxonId", "")
    truthStatus = row.get("nameStatus", "")
    if truthId in ("", "0"):
        truthId = ""
    if tid and tid == truthId:
        agree = "same"
    elif tid and truthId:
        agree = "different"
    elif tid and not truthId:
        agree = "dump-only"
    elif not tid and truthId:
        agree = "api-only"
    else:
        agree = "neither"
    tally[(method, truthStatus, agree)] += 1
    out.append({"name": raw, "sanitized": sane, "rank": rank or "", "method": method, "dumpId": tid,
                "dumpName": inatById[tid][0] if tid else "", "apiId": truthId,
                "apiName": inatById.get(truthId, ("",))[0] if truthId else "", "apiStatus": truthStatus,
                "agree": agree, "note": note})

base = os.path.splitext(os.path.basename(assignedFile))[0]
with open(os.path.join(outDir, base + "-dumpcompare.csv"), "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(out[0].keys()))
    w.writeheader()
    w.writerows(out)
for k, v in sorted(tally.items(), key=lambda kv: -kv[1]):
    print(v, *k)
