# Oregon establishment means from OregonFlora

Written 2026-12-04. At the request of the OregonFlora team, a plant's establishment means in Oregon (`establishmentOR`)
now comes from OregonFlora's checklist, `Oregon_Checklist_ForWeb_2.4.csv` (version 2.4, May 26, 2026), in
`data/b-team/Oregon Nursery Native Plants`. The checklist is used wherever it can be aligned with the plant's
iNaturalist name; elsewhere iNaturalist's means is kept. The other states are unchanged. See
`notes/establishment-means-experiments.md` for how iNaturalist's means were obtained.

The full inventories are written by each run, in obp-private's `tabular_data`:

- `plant-pollinators-Atlas-establishmentOR-changes.csv`: every plant whose Oregon means changed.
- `plant-pollinators-Atlas-establishmentOR-unaligned.csv`: every plant recorded in Oregon that could not be aligned.

## How it is done

obp-private's `R/merge-establishment.R` merges iNaturalist's means as before, then overrides Oregon's using
`R/oregon-flora-establishment.R`. The override runs in the same step, so it is applied whenever the iNaturalist means
are merged again.

### Mapping OregonFlora's Origin

Only rows whose `Name_Status` is "Accepted" carry an Origin. It is mapped as follows:

| OregonFlora's Origin | Accepted names | Means |
|---|---|---|
| native | 4,033 | native |
| native and exotic | 29 | native |
| exotic, naturalized | 745 | introduced |
| exotic, not naturalized | 631 | introduced |
| exotic | 1 | introduced |
| uncertain | 60 | iNaturalist's means kept |

Where iNaturalist says "endemic" and OregonFlora says native, "endemic" is kept, since it is the finer of the two.

"Native and exotic" (plants with both native and introduced populations in Oregon) is mapped to native. That choice
causes 5 of the 6 changes from introduced to native below. Mapping it instead to "keep iNaturalist's means" would
leave those as introduced.

### Aligning names

iNaturalist writes infraspecific names without a rank marker, e.g. "Senecio serra serra". So names are compared after
lowercasing and dropping "var.", "ssp.", "subsp.", "f." and the hybrid sign. Each plant taxon of species rank or below
is tried against, in order:

1. the checklist's accepted names (1,285 of the plants recorded in Oregon)
2. its synonyms, which carry their accepted name's Origin (65)
3. its misapplied names, i.e. names wrongly used in Oregon for the plants of an accepted name (6)
4. OregonFlora's accepted name for the taxon, as found by OregonFlora's own search (12). This catches synonyms the
   checklist does not list, e.g. "Frangula californica" for "Rhamnus californica". The search results are cached in
   `data/b-team/Oregon Nursery Native Plants/OregonFlora-names.csv` by `src/oregonFloraNames.js`, which reuses the
   lookup of `src/oregonFloraLookup.js`. It resolved 1,553 of the Atlas's 1,898 plant taxa in about 2 minutes.

A synonym or misapplied name standing for several accepted names is used only if they all have the same Origin.

Of the 1,690 plant taxa recorded in Oregon, 1,368 align, 4 of them with "uncertain" origin.

## Plants whose status changes

43 taxa change, 31 of them recorded in Oregon. In the seed mix evaluator a plant with no status is treated as
native, so only the first three groups change what the evaluator shows. The last group changes the data only.

### Introduced to native (6)

| Plant (iNaturalist name) | Oregon records | iNaturalist | Now | OregonFlora's Origin | Aligned by |
|---|---|---|---|---|---|
| *Urtica dioica* | 11 | introduced | native | native and exotic | accepted |
| *Poa pratensis* | 8 | introduced | native | native and exotic | accepted |
| *Veronica serpyllifolia* | 7 | introduced | native | native and exotic | accepted |
| *Potentilla norvegica* | 6 | introduced | native | native and exotic | accepted |
| *Drymocallis arguta* | 4 | introduced | native | native | misapplied (Drymocallis convallaria) |
| *Polygonum aviculare* | 0 | introduced | native | native and exotic | accepted |

### Native to introduced (1)

| Plant (iNaturalist name) | Oregon records | iNaturalist | Now | OregonFlora's Origin | Aligned by |
|---|---|---|---|---|---|
| *Clinopodium vulgare* | 3 | native | introduced | exotic, naturalized | accepted |

### No status to introduced (13)

| Plant (iNaturalist name) | Oregon records | iNaturalist | Now | OregonFlora's Origin | Aligned by |
|---|---|---|---|---|---|
| *Rubus bifrons* | 869 | none | introduced | exotic, naturalized | misapplied (Rubus armeniacus; Rubus procerus) |
| *Glebionis segetum* | 64 | none | introduced | exotic, not naturalized | accepted |
| *Vaccinium corymbosum* | 47 | none | introduced | exotic, not naturalized | accepted |
| *Brassica rapa rapa* | 12 | none | introduced | exotic, naturalized | search (Brassica rapa) |
| *Styrax redivivus* | 12 | none | introduced | exotic, not naturalized | synonym (Styrax officinalis var. redivivus) |
| *Trichostema lanatum* | 7 | none | introduced | exotic, not naturalized | accepted |
| *Linaria maroccana* | 6 | none | introduced | exotic, naturalized | accepted |
| *Castilleja exserta* | 4 | none | introduced | exotic, not naturalized | accepted |
| *Echinocystis lobata* | 2 | none | introduced | exotic, not naturalized | accepted |
| *Opuntia humifusa* | 2 | none | introduced | exotic, not naturalized | accepted |
| *Thymus praecox* | 1 | none | introduced | exotic, not naturalized | search (Thymus serpyllum) |
| *Valerianella dentata* | 1 | none | introduced | exotic, naturalized | accepted |
| *Arenaria montana* | 0 | none | introduced | exotic, not naturalized | accepted |

### No status to native (23)

| Plant (iNaturalist name) | Oregon records | iNaturalist | Now | OregonFlora's Origin | Aligned by |
|---|---|---|---|---|---|
| *Solidago canadensis* | 1853 | none | native | native | misapplied (Solidago elongata; Solidago lepida) |
| *Prunella vulgaris* | 413 | none | native | native and exotic | accepted |
| *Penstemon venustus* | 221 | none | native | native | accepted |
| *Collinsia torreyi* | 15 | none | native | native | synonym (Collinsia latifolia) |
| *Lomatium triternatum brevifolium* | 10 | none | native | native | synonym (Lomatium triternatum) |
| *Thermopsis rhombifolia* | 8 | none | native | native | synonym (Thermopsis montana) |
| *Crataegus gaylussacia* | 7 | none | native | native | misapplied (Crataegus × suksdorfii; Crataegus rhodamae-loveae) |
| *Astragalus lentiginosus salinus* | 6 | none | native | native | accepted (Astragalus lentiginosus var. salinus) |
| *Lupinus arboreus* | 6 | none | native | native and exotic | accepted |
| *Salix lucida* | 3 | none | native | native | synonym (Salix lasiandra var. caudata; Salix lasiandra var. lasiandra) |
| *Cuscuta salina* | 2 | none | native | native | misapplied (Cuscuta pacifica var. pacifica) |
| *Limnanthes alba* | 2 | none | native | native and exotic | accepted |
| *Boechera rollei* | 1 | none | native | native | accepted |
| *Astragalus lyallii* | 0 | none | native | native | misapplied (Astragalus caricinus) |
| *Astragalus miser* | 0 | none | native | native | misapplied (Astragalus obscurus) |
| *Astragalus reventiformis* | 0 | none | native | native | accepted |
| *Campanula rotundifolia* | 0 | none | native | native | accepted |
| *Grindelia camporum* | 0 | none | native | native | misapplied (Grindelia hirsutula) |
| *Phacelia leptosepala* | 0 | none | native | native | synonym (Phacelia hastata var. hastata) |
| *Phalaris arundinacea* | 0 | none | native | native and exotic | accepted |
| *Solidago spathulata glutinosa* | 0 | none | native | native | synonym (Solidago simplex var. simplex) |
| *Solidago spectabilis* | 0 | none | native | native | accepted |
| *Toxicoscordion venenosum gramineum* | 0 | none | native | native | synonym (Toxicoscordion venenosum) |

Points to check with OregonFlora:

- *Solidago canadensis* and *Rubus bifrons*, the two most recorded plants here, are aligned only through misapplied
  names. In both cases every accepted name involved has the same Origin, so the result is unambiguous.
- Five plants move from introduced to native only because OregonFlora calls them "native and exotic": *Urtica
  dioica*, *Poa pratensis*, *Veronica serpyllifolia*, *Potentilla norvegica* and *Polygonum aviculare*.

## Plants that could not be aligned

322 plant taxa recorded in Oregon, with 3,658 records, could not be aligned. They keep iNaturalist's means: 173
introduced, 16 native and 133 with no status, which the evaluator treats as native. By rank: 281 species, 22 hybrids,
10 subspecies and 9 varieties.

Most are garden and crop plants that the checklist does not include, e.g. *Salvia rosmarinus* and *Cucurbita pepo*.
Some are not:

- **Native plants whose names don't align**, e.g. *Acmispon decumbens* (174 records). The checklist lists eight
  other *Acmispon* species, but not this one under any name, and OregonFlora's search finds nothing for it. The
  *Cleomella* species are similar. The checklist knows *Cleomella lutea* only as the synonym "Cleome lutea", whose
  accepted name *Peritoma lutea* has no row of its own, and so no Origin.
- **Hybrids and infraspecific taxa** missing from the checklist, e.g. *Abies grandis × concolor* and
  *Prunus subcordata rubicunda*.
- **Plants with no status that may not be native**, e.g. *Collinsia heterophylla*, *Helianthus exilis*, *Senecio
  lividus* and *Ericameria linearifolia*, which are mostly Californian. The evaluator lists them as native.

The 40 most recorded:

| Plant (iNaturalist name) | Rank | Oregon records | iNaturalist |
|---|---|---|---|
| *Acmispon decumbens* | species | 174 | native |
| *Collinsia heterophylla* | species | 119 | none |
| *Salvia rosmarinus* | species | 118 | introduced |
| *Salvia officinalis* | species | 113 | introduced |
| *Helianthus exilis* | species | 95 | none |
| *Senecio lividus* | species | 88 | none |
| *Rubus rolfei* | species | 83 | introduced |
| *Salvia yangii* | species | 78 | introduced |
| *Penstemon strictus* | species | 72 | introduced |
| *Raphanus raphanistrum sativus* | subspecies | 72 | introduced |
| *Ericameria linearifolia* | species | 70 | none |
| *Lotus pedunculatus pedunculatus* | subspecies | 65 | introduced |
| *Cleomella lutea* | species | 59 | native |
| *Aurinia saxatilis* | species | 51 | introduced |
| *Kolkwitzia amabilis* | species | 45 | introduced |
| *Nepeta racemosa* | species | 44 | introduced |
| *Cucurbita pepo* | species | 43 | introduced |
| *Oenothera stricta* | species | 43 | introduced |
| *Petroselinum crispum* | species | 43 | introduced |
| *Calendula arvensis* | species | 38 | introduced |
| *Mutarda nigra* | species | 38 | introduced |
| *Spiraea japonica* | species | 38 | introduced |
| *Caragana arborescens* | species | 37 | introduced |
| *Nepeta × faassenii* | hybrid | 37 | none |
| *Philadelphus coronarius* | species | 35 | introduced |
| *Agapanthus praecox orientalis* | subspecies | 33 | none |
| *Satureja montana* | species | 32 | introduced |
| *Spiraea thunbergii* | species | 31 | introduced |
| *Teucrium chamaedrys* | species | 31 | none |
| *Echinacea purpurea* | species | 30 | introduced |
| *Heterotheca vespertina* | species | 30 | native |
| *Thymus vulgaris* | species | 30 | none |
| *Cleomella platycarpa* | species | 29 | native |
| *Coreopsis verticillata* | species | 29 | none |
| *Prunus subcordata rubicunda* | variety | 29 | native |
| *Thermopsis villosa* | species | 28 | none |
| *Arnica montana* | species | 27 | none |
| *Pieris japonica* | species | 27 | introduced |
| *Cleomella serrulata* | species | 26 | native |
| *Physocarpus opulifolius* | species | 24 | introduced |
