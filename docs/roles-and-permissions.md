# Roles and permissions

Generated from `packages/contracts/src/permissions.ts` by `npm run docs:permissions -w @leadsmatics/api`. Administrators clone and edit roles in **Administration → Roles & permissions** (which also shows the full matrix and a role comparison); the API enforces every permission.

Scopes for scoped permissions: `own` (Own / assigned records), `team` (Own team), `campaign` (Own campaigns / clients), `global` (Everything). "Own campaigns" includes campaigns the person is assigned to on the campaign's **Team & access** tab. When a person holds several roles, each permission takes the widest scope among them.

## Permission catalogue

| Module | Key | What it allows | Scoped | Sensitive | Approval |
|---|---|---|---|---|---|
| Administration | `admin.users.manage` | Manage users |  | yes |  |
| Administration | `admin.roles.manage` | Manage roles and permissions |  | yes |  |
| Administration | `admin.settings.manage` | Manage system settings and reference data |  | yes |  |
| Administration | `audit.view` | View audit log |  |  |  |
| Administration | `teams.manage` | Create teams and manage team members and leaders |  |  |  |
| Dashboards | `dashboard.executive` | Executive dashboard |  |  |  |
| Dashboards | `dashboard.operations` | Operations dashboard |  |  |  |
| Clients | `clients.view` | View advertisers and end clients | yes |  |  |
| Clients | `clients.manage` | Create and edit advertisers, end clients and insertion orders |  |  |  |
| Commercial | `commercial.view` | See CPL, budget and campaign value |  | yes |  |
| Commercial | `commercial.edit` | Edit CPL, budget and commercial terms |  | yes |  |
| Campaigns | `campaigns.view` | View campaigns | yes |  |  |
| Campaigns | `campaigns.create` | Create campaigns |  |  |  |
| Campaigns | `campaigns.edit` | Edit campaigns, specs, assets and questions |  |  |  |
| Campaigns | `campaigns.approve` | Approve, reject or cancel campaigns |  |  | yes |
| Campaigns | `campaigns.golive` | Take campaigns live and complete them |  |  |  |
| Campaigns | `campaigns.pause` | Pause and resume campaigns |  |  |  |
| Campaigns | `campaigns.catalogue.manage` | Manage the campaign-type and qualification-model catalogues |  |  |  |
| Documents | `documents.view` | View operational documents |  |  |  |
| Documents | `documents.manage` | Upload and version documents |  |  |  |
| Documents | `documents.sensitive` | Open contracts and SOWs |  | yes |  |
| Delivery format | `delivery_schema.view` | View delivery formats |  |  |  |
| Delivery format | `delivery_schema.manage` | Build delivery formats and mappings |  |  |  |
| Distribution | `allocation.view` | View allocations |  |  |  |
| Distribution | `allocation.manage` | Allocate and reassign work | yes |  |  |
| Distribution | `allocation.exception.request` | Request allocation over target |  |  |  |
| Distribution | `allocation.exception.approve` | Approve allocation over target |  |  | yes |
| Leads | `leads.view` | View leads | yes |  |  |
| Leads | `leads.pii` | See unmasked email and phone |  | yes |  |
| Leads | `leads.import` | Import and verify leads |  |  |  |
| Leads | `leads.work` | Work leads (calls, dispositions, answers) |  |  |  |
| Leads | `leads.export` | Download delivery files with contact data |  | yes |  |
| Quality | `qa.review` | QA review of submitted leads (approve, rework, reject, escalate) |  |  | yes |
| Quality | `qa.assign` | Assign and reassign QA work; resolve escalations; see reviewer workload |  |  |  |
| Quality | `qa.reports.view` | QA reviewer performance and rejection trends |  |  |  |
| Quality | `validation.review` | Final validation before delivery |  |  | yes |
| Delivery | `delivery.view` | View delivery batches |  |  |  |
| Delivery | `delivery.batch.create` | Create delivery batches |  |  |  |
| Delivery | `delivery.batch.release` | Release batches to clients |  |  | yes |
| Delivery | `delivery.feedback` | Record client acceptance and rejection |  |  |  |
| Finance | `finance.view` | View financials | yes | yes |  |
| Finance | `finance.manage` | Reconcile completed campaigns |  |  | yes |
| Reports | `reports.view` | View reports | yes |  |  |
| Data Intelligence | `data_intelligence.view` | View data projects and records | yes |  |  |
| Data Intelligence | `data_intelligence.projects.create` | Create cleansing projects |  |  |  |
| Data Intelligence | `data_intelligence.projects.manage` | Edit and archive any cleansing project |  |  |  |
| Data Intelligence | `data_intelligence.import` | Upload databases into projects |  |  |  |
| Data Intelligence | `data_intelligence.mapping.manage` | Map fields and manage mapping templates |  |  |  |
| Data Intelligence | `data_intelligence.cleanse.run` | Run profiling and standardisation |  |  |  |
| Data Intelligence | `data_intelligence.validation.run` | Run email, phone and data validation |  |  |  |
| Data Intelligence | `data_intelligence.deduplication.manage` | Run duplicate detection and resolve groups |  |  |  |
| Data Intelligence | `data_intelligence.enrichment.run` | Run enrichment |  |  |  |
| Data Intelligence | `data_intelligence.enrichment.approve` | Approve or reject enrichment values |  |  | yes |
| Data Intelligence | `data_intelligence.screening.run` | Run suppression and DNC screening |  |  |  |
| Data Intelligence | `data_intelligence.qc.assign` | Assign data-QC reviewers to projects |  |  |  |
| Data Intelligence | `data_intelligence.qc.review` | Review records and recommend corrections |  |  |  |
| Data Intelligence | `data_intelligence.qc.approve` | Approve or reject records and promote them |  |  | yes |
| Data Intelligence | `data_intelligence.export` | Export cleansed records |  | yes |  |
| Data Intelligence | `data_intelligence.rules.manage` | Manage rules, thresholds and dictionaries |  |  |  |
| Data Intelligence | `data_intelligence.providers.manage` | Configure enrichment and AI providers |  | yes |  |
| Data Intelligence | `data_intelligence.audit.view` | View data processing audit trail |  |  |  |
| Compliance | `dnc.view` | View DNC vault entries (hashed) and match reports |  |  |  |
| Compliance | `dnc.manage` | Add and import DNC entries |  | yes |  |
| Compliance | `dnc.deactivate` | Request or approve deactivation of DNC entries (two people) |  | yes | yes |

## Default roles

| Role | Key | Department | Default data scope | Permissions |
|---|---|---|---|---|
| Super Administrator | `super_admin` | Administration & IT | Global administration | 58 |
| Management | `management` | Management | Global reporting | 36 |
| Sales Manager | `sales_manager` | Sales & Business Development | Assigned clients | 17 |
| Account Manager | `account_manager` | Account Management | Assigned campaigns | 18 |
| Campaign Manager | `campaign_manager` | Campaign Operations | Assigned campaigns | 34 |
| Operations Manager | `operations_manager` | Campaign Operations | Assigned operations | 21 |
| Team Leader | `team_leader` | Telemarketing | Assigned team | 8 |
| Database Manager | `database_manager` | Database & Audience Development | Assigned campaigns and projects | 26 |
| Database Executive | `database_executive` | Database & Audience Development | Own projects | 13 |
| Email Marketing Executive | `email_executive` | Email Marketing | Assigned campaigns | 6 |
| Telemarketing Executive | `telemarketing_executive` | Telemarketing | Assigned leads | 5 |
| SDR | `sdr` | SDR / Lead Qualification | Assigned leads | 5 |
| QA Manager | `qa_manager` | Quality Assurance | Assigned campaigns and QA teams | 10 |
| QA Analyst | `qa_analyst` | Quality Assurance | Assigned QA queue | 6 |
| Data QC Analyst | `data_qc_analyst` | Quality Assurance | Assigned QC projects | 4 |
| QC Manager | `qc_manager` | Quality Assurance | Assigned QC projects | 14 |
| Data Validator | `data_validator` | Data Validation | Assigned validation queue | 6 |
| Finance | `finance` | Reporting & Finance | Authorised financial scope | 8 |
| Read-Only Auditor | `auditor` | Reporting & Finance | Read-only, global | 16 |

### Super Administrator (`super_admin`)

Platform administration. No QA, validation or lead-working rights by default. Department: Administration & IT. Data scope: Global administration.

**Grants:** `admin.users.manage`, `admin.roles.manage`, `admin.settings.manage`, `audit.view`, `teams.manage`, `dashboard.executive`, `dashboard.operations`, `clients.view` (global), `clients.manage`, `commercial.view`, `commercial.edit`, `campaigns.view` (global), `campaigns.create`, `campaigns.edit`, `campaigns.approve`, `campaigns.golive`, `campaigns.pause`, `campaigns.catalogue.manage`, `documents.view`, `documents.manage`, `documents.sensitive`, `delivery_schema.view`, `delivery_schema.manage`, `allocation.view`, `allocation.manage` (global), `allocation.exception.approve`, `leads.view` (global), `leads.pii`, `leads.import`, `leads.export`, `delivery.view`, `delivery.batch.create`, `delivery.batch.release`, `delivery.feedback`, `finance.view` (global), `finance.manage`, `reports.view` (global), `data_intelligence.view` (global), `data_intelligence.projects.create`, `data_intelligence.projects.manage`, `data_intelligence.import`, `data_intelligence.mapping.manage`, `data_intelligence.cleanse.run`, `data_intelligence.validation.run`, `data_intelligence.deduplication.manage`, `data_intelligence.enrichment.run`, `data_intelligence.enrichment.approve`, `data_intelligence.screening.run`, `data_intelligence.qc.assign`, `data_intelligence.qc.review`, `data_intelligence.qc.approve`, `data_intelligence.export`, `data_intelligence.rules.manage`, `data_intelligence.providers.manage`, `data_intelligence.audit.view`, `dnc.view`, `dnc.manage`, `dnc.deactivate`

**Cannot:**
- No calling, QA or final-validation rights unless an operational role is added
- Cannot change their own roles
- Cannot bypass DNC or suppression screening

**Built-in separation-of-duties overlaps** (accepted by design; record-level checks still apply): Uploads data and approves it in data QC; Runs enrichment and approves the values; Builds delivery batches and releases them; Creates campaigns and approves them

### Management (`management`)

Approves campaigns and exceptions; full visibility of operations and money. Department: Management. Data scope: Global reporting.

**Grants:** `audit.view`, `dashboard.executive`, `dashboard.operations`, `clients.view` (global), `clients.manage`, `commercial.view`, `commercial.edit`, `campaigns.view` (global), `campaigns.create`, `campaigns.edit`, `campaigns.approve`, `campaigns.golive`, `campaigns.pause`, `campaigns.catalogue.manage`, `documents.view`, `documents.manage`, `documents.sensitive`, `delivery_schema.view`, `allocation.view`, `allocation.manage` (global), `allocation.exception.approve`, `leads.view` (global), `leads.pii`, `leads.export`, `delivery.view`, `delivery.batch.create`, `delivery.batch.release`, `delivery.feedback`, `finance.view` (global), `finance.manage`, `reports.view` (global), `qa.reports.view`, `data_intelligence.view` (global), `data_intelligence.audit.view`, `dnc.view`, `dnc.deactivate`

**Cannot:**
- No calling, QA or validation decisions
- Cannot approve a campaign they created alone (four-eyes)
- Cannot approve their own allocation exception or DNC deactivation request

**Built-in separation-of-duties overlaps** (accepted by design; record-level checks still apply): Builds delivery batches and releases them; Creates campaigns and approves them

### Sales Manager (`sales_manager`)

Owns client relationships and commercial terms for their clients. Department: Sales & Business Development. Data scope: Assigned clients.

**Grants:** `dashboard.operations`, `clients.view` (campaign), `clients.manage`, `commercial.view`, `commercial.edit`, `campaigns.view` (campaign), `campaigns.create`, `documents.view`, `documents.manage`, `documents.sensitive`, `delivery_schema.view`, `leads.view` (campaign), `leads.pii`, `delivery.view`, `delivery.feedback`, `finance.view` (campaign), `reports.view` (campaign)

**Cannot:**
- Sees only advertisers they manage, created or run campaigns for
- No calling, QA or validation
- Cannot change suppression or DNC records

### Account Manager (`account_manager`)

Sets up campaigns from SOWs and manages client feedback. Department: Account Management. Data scope: Assigned campaigns.

**Grants:** `dashboard.operations`, `clients.view` (campaign), `clients.manage`, `commercial.view`, `commercial.edit`, `campaigns.view` (campaign), `campaigns.create`, `campaigns.edit`, `documents.view`, `documents.manage`, `documents.sensitive`, `delivery_schema.view`, `leads.view` (campaign), `leads.pii`, `delivery.view`, `delivery.feedback`, `finance.view` (campaign), `reports.view` (campaign)

**Cannot:**
- Cannot approve campaigns
- Cannot change calling submissions or QA decisions
- Cannot release delivery batches

### Campaign Manager (`campaign_manager`)

Configures and runs campaigns; builds delivery formats and batches. Department: Campaign Operations. Data scope: Assigned campaigns.

**Grants:** `dashboard.operations`, `clients.view` (global), `commercial.view`, `campaigns.view` (campaign), `campaigns.create`, `campaigns.edit`, `campaigns.golive`, `campaigns.pause`, `documents.view`, `documents.manage`, `delivery_schema.view`, `delivery_schema.manage`, `allocation.view`, `allocation.manage` (campaign), `allocation.exception.request`, `leads.view` (campaign), `leads.pii`, `leads.import`, `leads.export`, `delivery.view`, `delivery.batch.create`, `delivery.feedback`, `reports.view` (campaign), `data_intelligence.view` (campaign), `data_intelligence.projects.create`, `data_intelligence.import`, `data_intelligence.mapping.manage`, `data_intelligence.cleanse.run`, `data_intelligence.validation.run`, `data_intelligence.deduplication.manage`, `data_intelligence.enrichment.run`, `data_intelligence.screening.run`, `data_intelligence.export`, `dnc.view`

**Cannot:**
- Cannot approve campaigns
- Cannot bypass DNC or suppression screening
- Cannot change frozen lead submissions
- Exports only from projects and campaigns in scope

### Operations Manager (`operations_manager`)

Distributes work across teams, manages teams and keeps campaigns on pace. Department: Campaign Operations. Data scope: Assigned operations.

**Grants:** `dashboard.operations`, `clients.view` (campaign), `campaigns.view` (campaign), `campaigns.golive`, `campaigns.pause`, `documents.view`, `documents.manage`, `delivery_schema.view`, `allocation.view`, `allocation.manage` (campaign), `allocation.exception.request`, `leads.view` (campaign), `leads.pii`, `leads.import`, `reports.view` (campaign), `qa.reports.view`, `delivery.view`, `teams.manage`, `data_intelligence.view` (campaign), `dnc.view`, `dnc.manage`

**Cannot:**
- No QA or validation decisions
- Cannot release delivery batches
- Cannot manage roles or system settings

### Team Leader (`team_leader`)

Splits team allocations between team members and tracks their progress. Department: Telemarketing. Data scope: Assigned team.

**Grants:** `dashboard.operations`, `campaigns.view` (team), `documents.view`, `allocation.view`, `allocation.manage` (team), `leads.view` (team), `leads.pii`, `reports.view` (team)

**Cannot:**
- Sees only their own team
- Cannot change campaign qualification requirements
- No QA decisions

### Database Manager (`database_manager`)

Runs the database team: cleansing projects, imports, deduplication, enrichment and exports. Department: Database & Audience Development. Data scope: Assigned campaigns and projects.

**Grants:** `dashboard.operations`, `campaigns.view` (campaign), `documents.view`, `delivery_schema.view`, `leads.view` (campaign), `leads.pii`, `leads.import`, `leads.export`, `allocation.view`, `reports.view` (campaign), `dnc.view`, `data_intelligence.view` (campaign), `data_intelligence.projects.create`, `data_intelligence.projects.manage`, `data_intelligence.import`, `data_intelligence.mapping.manage`, `data_intelligence.cleanse.run`, `data_intelligence.validation.run`, `data_intelligence.deduplication.manage`, `data_intelligence.enrichment.run`, `data_intelligence.enrichment.approve`, `data_intelligence.screening.run`, `data_intelligence.qc.assign`, `data_intelligence.qc.review`, `data_intelligence.export`, `data_intelligence.audit.view`

**Cannot:**
- Cannot approve enrichment, corrections or records they uploaded, processed or proposed
- Cannot change DNC policy or deactivate DNC entries

**Built-in separation-of-duties overlaps** (accepted by design; record-level checks still apply): Runs enrichment and approves the values

### Database Executive (`database_executive`)

Builds audiences, imports and cleanses data, and submits it for data QC. Department: Database & Audience Development. Data scope: Own projects.

**Grants:** `campaigns.view` (own), `documents.view`, `leads.view` (own), `leads.pii`, `leads.work`, `leads.import`, `data_intelligence.view` (own), `data_intelligence.projects.create`, `data_intelligence.import`, `data_intelligence.mapping.manage`, `data_intelligence.cleanse.run`, `data_intelligence.validation.run`, `data_intelligence.screening.run`

**Cannot:**
- Cannot approve their own data, enrichment or merges
- Cannot change cleansing rules or providers
- Cannot open other people's projects

### Email Marketing Executive (`email_executive`)

Runs email touches and verification for assigned campaigns. Department: Email Marketing. Data scope: Assigned campaigns.

**Grants:** `campaigns.view` (own), `documents.view`, `leads.view` (own), `leads.pii`, `leads.work`, `leads.import`

**Cannot:**
- Assigned campaigns and leads only
- Cannot bypass DNC or suppression screening
- No bulk export

### Telemarketing Executive (`telemarketing_executive`)

Works the calling queue. Department: Telemarketing. Data scope: Assigned leads.

**Grants:** `campaigns.view` (own), `documents.view`, `leads.view` (own), `leads.pii`, `leads.work`

**Cannot:**
- Assigned leads only
- Cannot QA or validate a lead they submitted
- Cannot change a submission after it is frozen
- Cannot bypass DNC or suppression screening
- No bulk export

### SDR (`sdr`)

Qualifies leads against campaign criteria. Department: SDR / Lead Qualification. Data scope: Assigned leads.

**Grants:** `campaigns.view` (own), `documents.view`, `leads.view` (own), `leads.pii`, `leads.work`

**Cannot:**
- Assigned leads only
- Cannot QA or validate a lead they submitted
- Cannot change qualification rules or validated records

### QA Manager (`qa_manager`)

Runs lead QA: assigns and reassigns reviews, resolves escalations, tracks reviewer workload and rejection trends. Department: Quality Assurance. Data scope: Assigned campaigns and QA teams.

**Grants:** `dashboard.operations`, `campaigns.view` (campaign), `documents.view`, `delivery_schema.view`, `leads.view` (campaign), `leads.pii`, `qa.review`, `qa.assign`, `qa.reports.view`, `reports.view` (campaign)

**Cannot:**
- Cannot resolve an escalation they raised
- Cannot change an existing QA decision (a new review is recorded instead)
- Cannot edit original submissions
- Cannot change DNC records

### QA Analyst (`qa_analyst`)

Reviews submitted leads for assigned campaigns; cannot edit original submissions. Department: Quality Assurance. Data scope: Assigned QA queue.

**Grants:** `campaigns.view` (campaign), `documents.view`, `delivery_schema.view`, `leads.view` (campaign), `leads.pii`, `qa.review`

**Cannot:**
- Assigned campaigns only
- Original submission is read-only
- No final validation
- Cannot resolve an escalation they raised

### Data QC Analyst (`data_qc_analyst`)

Reviews records prepared in Data Intelligence: mappings, standardised values, duplicates, enrichment evidence. Recommends approval or correction. Department: Quality Assurance. Data scope: Assigned QC projects.

**Grants:** `documents.view`, `data_intelligence.view` (own), `data_intelligence.qc.review`, `leads.pii`

**Cannot:**
- Cannot approve records (recommends only)
- Cannot change cleansing rules or providers
- Cannot deactivate DNC entries
- Cannot promote records into campaigns

### QC Manager (`qc_manager`)

Runs data quality control: assigns QC work, approves or rejects records and enrichment, resolves duplicates. Department: Quality Assurance. Data scope: Assigned QC projects.

**Grants:** `dashboard.operations`, `campaigns.view` (campaign), `documents.view`, `delivery_schema.view`, `reports.view` (campaign), `dnc.view`, `leads.pii`, `data_intelligence.view` (campaign), `data_intelligence.qc.assign`, `data_intelligence.qc.review`, `data_intelligence.qc.approve`, `data_intelligence.enrichment.approve`, `data_intelligence.deduplication.manage`, `data_intelligence.audit.view`

**Cannot:**
- Cannot approve data they uploaded, processed or proposed
- Approval re-runs DNC and suppression screening; blocks cannot be overridden
- Cannot deactivate DNC entries alone

### Data Validator (`data_validator`)

Final validation before delivery for assigned campaigns; separate from QA. Department: Data Validation. Data scope: Assigned validation queue.

**Grants:** `campaigns.view` (campaign), `documents.view`, `delivery_schema.view`, `leads.view` (campaign), `leads.pii`, `validation.review`

**Cannot:**
- Cannot validate a lead they submitted or QA-reviewed
- Cannot release delivery batches
- Validation re-runs DNC and suppression screening

### Finance (`finance`)

Revenue, reconciliation and invoicing. Department: Reporting & Finance. Data scope: Authorised financial scope.

**Grants:** `dashboard.executive`, `clients.view` (global), `commercial.view`, `campaigns.view` (global), `delivery.view`, `finance.view` (global), `finance.manage`, `reports.view` (global)

**Cannot:**
- No calling, lead editing, QA or validation
- No personal data (masked)
- No role administration

### Read-Only Auditor (`auditor`)

Reads everything, changes nothing; personal data masked. Department: Reporting & Finance. Data scope: Read-only, global.

**Grants:** `audit.view`, `dashboard.executive`, `clients.view` (global), `commercial.view`, `campaigns.view` (global), `documents.view`, `delivery_schema.view`, `allocation.view`, `leads.view` (global), `delivery.view`, `finance.view` (global), `reports.view` (global), `qa.reports.view`, `data_intelligence.view` (global), `data_intelligence.audit.view`, `dnc.view`

**Cannot:**
- No create, update, delete or approval rights
- Personal data masked
- No exports

## Separation-of-duties conflicts

Assigning roles that together create one of these needs an explicit acknowledgement (`acknowledgeConflicts`), which is audited. Overlaps inside a single default role are listed with that role above.

- Works leads and reviews them in QA: `leads.work` + `qa.review`
- Works leads and validates them: `leads.work` + `validation.review`
- Reviews leads in QA and in final validation: `qa.review` + `validation.review`
- Uploads data and approves it in data QC: `data_intelligence.import` + `data_intelligence.qc.approve`
- Runs enrichment and approves the values: `data_intelligence.enrichment.run` + `data_intelligence.enrichment.approve`
- Builds delivery batches and releases them: `delivery.batch.create` + `delivery.batch.release`
- Creates campaigns and approves them: `campaigns.create` + `campaigns.approve`
