"""Classify the disagreements in one or more -dumpcompare.csv files written by dumpresolve.py: a difference is
"rank-level" where one taxon is an iNaturalist ancestor of the other (e.g. species against autonym subspecies),
otherwise "taxonomic", which are listed.
Usage: python3 -I classifyDifferences.py <inat opendata taxa.csv> <dumpcompare.csv>...
"""
import csv, sys, collections

anc = {}
with open(sys.argv[1]) as f:
    r = csv.reader(f, delimiter="\t")
    next(r)
    for tid, a, rl, rank, name, act in r:
        anc[tid] = a.split("/")

def isRankLevel(x):
    d, a = x["dumpId"], x["apiId"]
    return d in anc.get(a, []) or a in anc.get(d, [])

for fn in sys.argv[2:]:
    rows = list(csv.DictReader(open(fn)))
    c = collections.Counter(x["agree"] for x in rows)
    print("##", fn.split("/")[-1], dict(c))
    different = [x for x in rows if x["agree"] == "different"]
    for x in different:
        if not isRankLevel(x):
            print("   TAXONOMIC:", x["name"], "| dump", x["dumpName"], "| api", x["apiName"], x["apiStatus"])
    print("  rank-level vs taxonomic:",
          collections.Counter("rank-level" if isRankLevel(x) else "taxonomic" for x in different))
    print("  needing API (api-only+neither):", c["api-only"] + c["neither"], "of", len(rows))
