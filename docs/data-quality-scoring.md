# Data quality scoring

Every record gets a transparent 0–100 score computed from its **current** values (supplied values after
standardisation, plus approved corrections and enrichment). Unapproved enrichment candidates never earn points.
The breakdown, with a reason per line, is stored on the record (`score_breakdown`) and shown on the record's
**Score** tab.

Suppression and DNC are **eligibility gates, not deductions**: a perfect-scoring record on a DNC list is still blocked.

## Categories (default weights)

| Category | Points | How they are earned |
| --- | --- | --- |
| Email | 25 | × factor from the email status (table below) |
| Phone | 25 | × factor from the phone status; half credit when only a company switchboard number exists |
| Contact | 15 | first name 40 %, last name 40 %, LinkedIn profile 20 % |
| Company | 15 | name 40 %, domain 30 %, industry 10 %, employee size 10 %, revenue 10 % |
| Job title | 10 | title 60 %, seniority 20 %, department or function 20 % |
| Location | 10 | recognised country 50 % (unrecognised 25 %), state 20 %, city 20 %, postal code 10 % |

If the weights in a rule version do not add up to 100, the total is scaled to 100.

### Email factors

| Status | Factor | Meaning (what was actually checked) |
| --- | --- | --- |
| `PROVIDER_VERIFIED` | 1.0 | A provider verified the mailbox (only when such a provider is installed) |
| `MX_AVAILABLE` | 0.9 | Valid syntax and the domain has a mail server. The mailbox itself is **not** verified |
| `VALID_DOMAIN` | 0.75 | Domain exists, no MX confirmation |
| `VALID_SYNTAX` | 0.6 | Syntax only; domain not checked |
| `UNKNOWN_DELIVERABILITY` | 0.6 | Syntax valid; the DNS lookup could not complete |
| `DUPLICATE` | 0.5 | Same address as another record |
| `FREE_PROVIDER` | 0.4 | gmail.com, outlook.com, … |
| `ROLE_BASED` / `RISKY` | 0.3 | info@, sales@ … / probable typo (e.g. gmial.com) or domain without mail server |
| `DISPOSABLE` / `INVALID` / `MISSING` | 0 | 121,570 known disposable domains / bad syntax or domain does not exist / empty |

### Phone factors

| Status | Factor | Meaning |
| --- | --- | --- |
| `VALID` | 1.0 | Matches a numbering plan for its country (libphonenumber). The line is **not** verified as active or as belonging to the person |
| `POSSIBLE` | 0.5 | Possible length, no plan match |
| `UNKNOWN` | 0.3 | Local number without a country to interpret it |
| `INVALID` / `MISSING` | 0 | |

## Grades

| Grade | Default threshold |
| --- | --- |
| Excellent | ≥ 90 |
| Good | ≥ 75 |
| Needs Improvement | ≥ 50 |
| Poor | < 50 |

## Other indicators

* **Verification confidence (0–1):** how much of the record is backed by an actual check rather than format alone
  (email 60 %, phone 30 %, domain looked up 10 %).
* **Enrichment completeness (0–1):** share of target firmographic/role fields that have a value.

## Campaign readiness

Readiness is separate from the score. A record is campaign-ready only when **all** of these hold:

1. Screened `clear` against suppression lists and the DNC vault (unscreened or failed screening is not clear).
2. QC-approved.
3. Not a duplicate or merged record.
4. Quality score ≥ `campaignReadyMin` (default 50).
5. Every field in `requiredFields` has a value (default: first name, last name, business email, job title, company, country).
6. If business email is required: email status is not `INVALID`, `DISPOSABLE` or `MISSING`.

The record sheet lists the reasons a record is not ready. QC approval sets `EXPORT_READY` when ready, otherwise
`APPROVED`. Promotion re-checks screening immediately before creating leads.

## Changing the rules

**Rules & Configuration** saves a new immutable rule version (weights, thresholds, required fields, duplicate
thresholds, enrichment approval policy, title and industry dictionaries). Projects keep the version they were created
with until moved to a newer one (`PATCH /data-intelligence/projects/:id {ruleVersionId}`); re-run cleansing after
moving a project. Validation refuses weights outside 0–100, grade thresholds that do not decrease, duplicate
thresholds outside 0.5–1, and invalid regular expressions.
