"""Compare the display fields of an assignBNames.js -assigned-taxa.csv (id, parentId, iNaturalistTaxonName, commonName,
rank, iNaturalistTaxonImage) with the iNaturalist dumps: taxa gone inactive, renamed or reparented, and how the cached
commonName stands against the DwC-A English vernaculars.
Usage: python3 -I compareDisplayFields.py <assigned-taxa.csv> <inat opendata taxa.csv> <DwC-A taxa.csv> <DwC-A VernacularNames-english.csv>
"""
import csv,sys,collections
taxaFile, opendata, dwcaTaxa, vern = sys.argv[1:5]
csv.field_size_limit(10**9)
rows=list(csv.DictReader(open(taxaFile)))
ids=set(r["id"] for r in rows)
od={}
with open(opendata) as f:
    r=csv.reader(f,delimiter="\t"); next(r)
    for tid,a,rl,rank,name,act in r:
        if tid in ids: od[tid]=(a.split("/"),rank,name,act=="true")
dw=set()
with open(dwcaTaxa) as f:
    for row in csv.DictReader(f):
        if row["id"] in ids: dw.add(row["id"])
vn=collections.defaultdict(list)
with open(vern) as f:
    for row in csv.DictReader(f):
        if row["id"] in ids: vn[row["id"]].append(row["vernacularName"])
c=collections.Counter()
for r in rows:
    t=r["id"]; o=od.get(t)
    if not o: c["missing from opendata"]+=1; continue
    if not o[3]: c["now inactive"]+=1; print("  inactive:",t,r["iNaturalistTaxonName"])
    if o[2]!=r["iNaturalistTaxonName"]: c["name changed"]+=1; print("  renamed:",t,r["iNaturalistTaxonName"],"->",o[2])
    if o[1]!=r["rank"]: c["rank changed"]+=1
    if r["parentId"] and r["parentId"] not in o[0]: c["parent no longer an ancestor"]+=1; print("  reparented:",t,r["iNaturalistTaxonName"])
    if t in dw: c["in DwCA taxa.csv"]+=1
    cn=r["commonName"]; v=vn.get(t,[])
    if not cn: c["no cached commonName"]+=1; c["no commonName, dump has one" if v else "no commonName either"]+=1
    elif not v: c["commonName but dump has none"]+=1
    elif v[0].lower()==cn.lower(): c["commonName = first dump vernacular"]+=1
    elif cn.lower() in [x.lower() for x in v]: c["commonName in dump but not first"]+=1
    else: c["commonName absent from dump"]+=1
    if r["iNaturalistTaxonImage"]: c["has image"]+=1
print(len(rows),"taxa"); [print(" ",k,v) for k,v in sorted(c.items())]
