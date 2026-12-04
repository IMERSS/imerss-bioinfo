# Which plants the seed mix evaluator lists

Written 2026-12-04. Describes the rule now in `src/client/sfc/bbea/hortis-seedMix.vue`. Figures are for the combined
Atlas, from obp-private's `tabular_data/plant-pollinators-Atlas-assigned-taxa.csv` and
`plant-pollinators-Atlas-labels.csv` as of that date.

## The rule in brief

A plant appears in the evaluator's list if all of the following hold:

1. **It was recorded with a bee** in at least one record passing the current filters, other than the filters
   selecting a place (Region, polygon, map cell). If a site is chosen, the records must also lie in the site's
   ecoregions. These records make up the evaluator's *network*: `hortis.seedMix.computeNetwork`, over `contextObs`.
2. **It is identified to species or below, or there is nothing more specific to stand in for it.** A plant
   identified only to a higher rank, such as a genus or a section, is hidden whenever the dataset records a species
   within it. See "Higher taxa" below. This depends only on the taxa table, not on the filters:
   `hortis.seedMix.hiddenHigherTaxa`.
3. **It is native, unless "All plants" is chosen.** A plant is *introduced* if its `establishment<STATE>` column
   says `introduced` for any state of the site's records, or of all the network's records if no site is chosen.
   Introduced plants are left out under "Native plants only", the default. Under "All plants" they are listed in a
   section of their own: `hortis.seedMix.computeIntroduced`.

A plant passing these tests is listed in one of three sections:

- **Already established on site**, ticked to begin with. These are plants recorded with a bee in the site's own
  records under every filter (`hortis.seedMix.computeEstablished`), which needs a site to be chosen.
- **Available for seed mixes**, unticked: every other native plant of the network.
- **Introduced plants**, only under "All plants".

Within each section, plants are ordered by the number of bee species recorded visiting them. Only the first few
are shown until "show all plants" is pressed or a search is typed.

Each record's plant is first mapped to its species by `hortis.speciesRowOf`, which looks for an ancestor of rank
`species`. A taxon with no such ancestor stands for itself. This affects infraspecific taxa, as described in "Taxa
below species" below.

## Higher taxa

The taxa table holds every taxon recorded and its ancestors, each with its `parentId`. Two passes decide which
higher taxa are hidden:

1. **Ancestors of a recorded species.** For every row of rank `species`, all of its ancestors are hidden: genus,
   family, order and so on.
2. **Subdivisions of a genus, judged by the genus.** A taxon of rank `subgenus`, `section`, `subsection` or
   `complex` is hidden if its genus was hidden by the first pass.

The second pass is needed because the taxa table never places a species under a section or subgenus. Every species
gives its *genus* as its parent. So the first pass finds no species beneath any section, and cannot tell which
sections the species belong to. The genus is the most specific level at which the table can answer whether a
species-level record exists.

Taxa below species (subspecies, varieties, forms) and hybrids are never hidden by this rule.

A hidden plant is left out of everything the evaluator computes. It is not listed and not counted in the mix. Bees
recorded only on it do not count towards "bee species supported".

### Effect on the Atlas

Of the 2,219 plant taxa recorded with a bee, 299 are hidden. They account for 22,431 of the 151,418 plant–bee
records, or 15%:

| Rank | Hidden | Listed |
|---|---|---|
| genus | 223 | 34 |
| section | 54 | 8 |
| subgenus | 12 | 0 |
| subsection | 9 | 0 |
| complex | 1 | 0 |
| species | — | 1,704 |
| subspecies | — | 51 |
| variety | — | 87 |
| hybrid | — | 36 |

The 34 genera still listed have no recorded species. The 8 sections still listed belong to genera with no recorded
species: Calendula, Crocus, Helianthemum, Helleborus, Hyacinthoides, Ludwigia, Pelargonium and Sempervivum.

## Examples

### Centaurea

The taxa table holds these Centaurea taxa. Every one gives the genus as its parent.

```
Centaurea (genus 48160)                      0 bee records    introduced in OR, WA, ID
├── Centaurea (section 972154)             372 bee records    no establishment means
├── C. stoebe (species)                    496                introduced
├── C. diffusa, C. cyanus, C. jacea, … (species, 9 more)
├── C. × moncktonii (hybrid)                58                introduced
└── C. stoebe australis (subspecies)         4                introduced
```

- **Genus Centaurea** is hidden, since species within it are recorded. It has no bee records of its own in any
  case.
- **Section Centaurea** is hidden by the second pass, since its genus is hidden. The first pass alone would have
  kept it, because no species gives the section as its parent. That was the case in the first version of the rule,
  on 2026-12-03, and is the case that prompted the second pass.

  Hiding it matters for more than tidiness. The section has no establishment means of its own, so it would
  otherwise have been listed as a *native* plant under "Native plants only", with 372 records. Yet every Centaurea
  in the region is introduced.
- **The species** are listed if any of their records pass the filters. All are introduced, so they appear only
  under "All plants", in the introduced section.
- **C. × moncktonii** and **C. stoebe australis** are listed as plants in their own right. The hybrid is right to
  stand alone. The subspecies is not merged into C. stoebe, as described below.

### Senecio

```
Senecio (genus 53207)                        0 bee records
├── S. integerrimus (species)              318 bee records    native
├── S. integerrimus exaltatus (variety)     12                native
├── S. integerrimus ochroleucus (variety)    2
├── S. serra (species)                     148                native
├── S. serra serra (variety)                13
├── S. triangularis, S. lividus, S. hydrophiloides, … (species, 8 more)
└── S. fremontii fremontii (variety)         1
```

- **Genus Senecio** would be hidden, but has no bee records of its own, so it would not appear anyway.
- **The species** are listed if their records pass the filters, among the native plants.
- **The varieties** are listed separately from their species. For example, "Senecio integerrimus exaltatus" appears
  beside "Senecio integerrimus", as the next section explains.

## Taxa below species

`hortis.speciesRowOf` is meant to count a subspecies or variety with its species. It finds the species by following
`parent` links. In the Atlas taxa table, every one of the 57 subspecies and 87 varieties gives its genus as its
parent, not its species. So none is mapped to its species. Each is listed as a plant of its own, with its own bee
count, and ticking the species does not cover it. This affects 138 listed plants and about 2,800 records.

This predates the higher-taxon rule and is not changed by it. It could be fixed in either of two ways:

- Give these taxa their species as parent in the taxa table. This is an obp-private build step.
- Map them to their species in the evaluator by the first two words of the name, as obp-private's
  `R/merge-nursery.R` already does for the nursery lists.

## History of the rule

- **2026-12-03, first version.** A higher taxon was hidden only if a recorded species lay beneath it by `parentId`.
  This hid 223 taxa but kept 84 sections, subgenera and the like, since no species is ever placed beneath them.
  Section Centaurea was among them.
- **2026-12-04, genus-level judgement.** Subdivisions of a genus were judged by their genus. The first cut of this
  applied to every taxon below genus that had no species ancestor. That wrongly hid every subspecies, variety and
  hybrid, since these too give the genus as their parent. They are about 2,800 records, including the Senecio
  varieties above.
- **2026-12-04, correction.** The genus-level judgement was confined to the ranks `subgenus`, `section`,
  `subsection` and `complex`. This is the rule described above. It is covered by the test "Seed mix evaluator hides
  plants identified only above species, unless no species within them is recorded" in
  `test/i6/js/BbeaViewsTests.js`.
