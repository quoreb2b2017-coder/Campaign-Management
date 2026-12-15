# Enrichment sources

Enrichment fills **empty or conflicting company and role fields** from sources an administrator controls. It never
invents data and never touches emails or phone numbers (`business_email`, `direct_phone`, `mobile_phone`,
`alternate_phone` are not enrichable).

Enrichable fields: industry, sub-industry, employee size, revenue range, company description, company website,
company LinkedIn, company phone, seniority, department, job function, city, state, country, time zone.

## Sources that work today

| Kind | Key | What it does | Data leaves Leadsmatics? | Cost |
| --- | --- | --- | --- | --- |
| Leadsmatics contacts | `internal_contacts` (built in) | Matches by email to existing contacts and proposes their role fields | No | None |
| Leadsmatics accounts | `internal_accounts` (built in) | Matches by company domain to existing accounts and proposes firmographics | No | None |
| Customer-supplied file | any key, kind `customer_file` | A CSV/XLSX you load (by domain or email) with a column→field mapping, a confidence and an "as of" date | No | None |
| Manual research | `manual` | A person enters a value and where it came from, from the record sheet | No | None |
| Local AI (Ollama) | kind `ai_ollama` | Suggests seniority, department and job function from the job title only. Requires `OLLAMA_URL`. Results are marked AI-generated with the model name and **always** need approval | No (local server) | None |

## Sources that need work before use

| Kind | Status |
| --- | --- |
| External API (`http_adapter`) — e.g. ZoomInfo, Apollo, Clearbit, Lusha | **Not usable yet.** The provider interface exists, credentials can be stored encrypted, but no vendor adapter is implemented. The API refuses to enable such a source (`ADAPTER_NOT_INSTALLED`), so no placeholder or fake result can ever appear. Each vendor needs: a licensed account, an adapter implementing `EnrichmentProvider.enrich`, its terms reviewed (storage and re-use rights), and an integration test against the real API |

LinkedIn is never scraped, and no source may bypass logins, CAPTCHAs, robots rules or rate limits.

## How a run works

1. **Data Enrichment → Enrich this project**: choose sources and fields, and whether to fill only empty fields.
2. Disabled or unavailable sources are skipped with a job note; daily and per-project lookup limits stop a source
   when reached. Lookups are cached per source.
3. Each candidate is validated (format, length, recognised country/size/revenue values, no spreadsheet formulas,
   markup or script URLs), given a confidence — the source's confidence × a match-key factor (email or manual 1.0,
   file key 0.95, domain 0.9, name + company 0.75) × an age discount (older than 180 days 0.85, older than a year
   0.7) × 0.9 when it conflicts with an existing value — ranked (source priority, then confidence, then recency),
   and classified:
   * `fill_empty` — the field is empty;
   * `confirm` — same as the current value;
   * `conflict` — differs from a current value.
4. Candidates wait for review unless the rule version sets `requireApproval = false`, in which case only `fill_empty`
   candidates with confidence ≥ `autoApproveMinConfidence` that are not AI-generated are applied automatically.
5. **Approve / Reject / Unresolved** (permission `data_intelligence.enrichment.approve`). An approved value becomes an
   override on the record, with provenance (provider, version, source reference, retrieval date, confidence, actor);
   a superseded earlier value for the same field is marked superseded. The supplied value is unchanged.
6. Re-cleansing recomputes the score with approved values.

## Configuring a source (permission `data_intelligence.providers.manage`)

`PUT /api/v1/data-intelligence/enrichment/providers` or **Data Enrichment → Add source / Configure**:

* `enabled`, `priority` (lower runs first), `dailyLimit`, `perProjectLimit`;
* `sendsPersonalData` — must be true for any source that receives names, emails or phones; enabling such a source
  requires a recorded legal basis (`dataProcessingNote`);
* `credential` — write-only, stored with AES-256-GCM (`DATA_ENCRYPTION_KEY`), never returned (`credentialSet: true` only);
* `config.confidence` for customer files.

Loading a customer file: **Load file** on the source, or `POST …/enrichment/providers/:key/file` with `keyColumn`,
`keyType` (`domain`/`email`), `mapping` (JSON column→field) and optional `sourceDate`. A later row with the same key
replaces the earlier one.

## Writing a vendor adapter (for developers)

Implement `EnrichmentProvider` in `apps/api/src/modules/data-intelligence/enrichment.ts`:

```ts
metadata(): ProviderMetadata   // key, kind, version, available, unavailableReason, sendsPersonalData, fields
enrich(records, fields): Promise<{ candidates: ProviderCandidate[]; lookups: number; cacheHits: number }>
```

Return only values the vendor actually returned, with `sourceRef` and `sourceDate`. Respect vendor rate limits, use
`credentialFor(key)` to read the decrypted credential, and add the kind to `instantiate()`. Add an integration test
with a real (test) account before enabling it in production.
