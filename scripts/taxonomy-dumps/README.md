# Trial resolver: names against taxonomy dumps

These trial scripts are in Python and aren't part of the build. They produced the measurements in
`notes/taxonomy-dumps-and-name-service.md`, and will be ported to JavaScript as `src/iNaturalist/dumpResolver.js`
(see that note). They read only the dumps and CSVs named on their command lines.

The dumps are kept in `/mnt/e/data/taxonomy-dumps/` (see the note for their sources).

1. **`dumpresolve.py`** resolves every name in an `assignBNames.js` `-assigned.csv`.
   - It works in this order: an exact match to an active iNaturalist Tracheophyta taxon, then COL XR synonymy, then
     "unresolved".
   - It writes `<input>-dumpcompare.csv` to `<outdir>`, setting each name's method and id beside the API's.
   - It caches the Tracheophyta subset of COL as `col_trach.pickle` in `<outdir>`.
   ```
   python3 -I dumpresolve.py $D/inat-opendata-taxa-2026-11-27/taxa.csv $D/col-xr-2026-11-20/NameUsage.tsv \
       "/mnt/e/data/Saanich 2026/Saanich_GBIF_And_iNat_2026_10_11-reduced-assigned.csv" <outdir>
   ```
2. **`classifyDifferences.py`** splits the disagreements into rank-level and taxonomic.
   ```
   python3 -I classifyDifferences.py $D/inat-opendata-taxa-2026-11-27/taxa.csv <outdir>/*-dumpcompare.csv
   ```
3. **`compareDisplayFields.py`** checks an `-assigned-taxa.csv` against the dumps. It reports taxa gone inactive,
   renamed or reparented, and how the common names match.
   ```
   python3 -I compareDisplayFields.py <assigned-taxa.csv> $D/inat-opendata-taxa-2026-11-27/taxa.csv \
       $D/inat-dwca-2026-12-01/taxa.csv $D/inat-dwca-2026-12-01/VernacularNames-english.csv
   ```
