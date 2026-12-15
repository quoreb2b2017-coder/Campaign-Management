# Deduplication

Run from the project pipeline or **Duplicate Management → Find duplicates**. It compares records inside the project
and against existing Leadsmatics contacts. It never merges anything on its own.

## How candidates are found

Comparing every pair is impossible at scale, so candidates come from indexed blocks:

| Level | Block | Result |
| --- | --- | --- |
| Exact | Same normalised email; same person LinkedIn URL | Exact group (confidence 1.0 / 0.99) |
| Probable | Shared E.164 phone (blocks larger than 200 records are skipped and counted) | Scored pair |
| Probable | Same company domain and similar surname (`pg_trgm` similarity ≥ 0.5, same first two letters) | Scored pair |
| Probable | Same surname, same first initial, similar company name (`pg_trgm`) | Scored pair |
| Existing contact | Same email or person LinkedIn as a contact already in Leadsmatics | Link |

Each candidate pair is scored by `compareRecords` (Jaro-Winkler on names, trigram similarity on company and title,
country, shared phone). Different full-name addresses at the same company count against a match (−0.15); an
initial-style address such as `jsmith@` does not, because it is a common alias of the same person. A shared direct or
mobile number with a matching surname raises the confidence to at least 0.92. Without any name evidence the
confidence is capped at 0.6.

## Bands (rule-version thresholds)

| Band | Default | Handling |
| --- | --- | --- |
| Exact | exact identity | Classified automatically: the highest-scoring record is the survivor, the others are marked `duplicate` (email status `DUPLICATE`). **Not merged.** |
| Strong | ≥ 0.90 | Review queue |
| Review | ≥ 0.75 | Review queue |
| Separate | < 0.75 | Treated as different people; no group |

Exact and uncertain links are kept in **separate groups**, so resolving an uncertain match never touches an exact
decision and vice versa.

## Reviewer actions

| Action | Effect |
| --- | --- |
| Not duplicates | Records marked `separate` (only those whose status came from this match) |
| Mark duplicate | Chosen record survives; others marked `duplicate` (kept, excluded from approval/export/promotion) |
| Merge… | Choose the survivor and, field by field, which record's value it takes. Chosen values become overrides with provenance; the other records become `MERGED` (kept). A before-snapshot of every record is stored |
| Undo merge | Restores every record from its snapshot and reopens the group |
| Link to existing contact | Promotion updates that contact instead of creating a new one |
| Escalate | Stays open, flagged for a second opinion |

Approved, exported, promoted or already merged records cannot be merged. Every decision is audited.

## Scale notes

The 100k/500k benchmarks (see `data-intelligence-operations.md`) show deduplication is the slowest stage because the
synthetic benchmark data deliberately repeats a small set of names across companies. Real files with more varied
names produce fewer candidate pairs. If a project produces very large candidate sets, raise `reviewMin` in a new rule
version or split the file.
