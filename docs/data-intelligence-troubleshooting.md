# Troubleshooting Data Intelligence

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| Upload refused: "File type not accepted" / `FILE_REJECTED` | Executable, legacy `.xls`, macro workbook (`.xlsm`), ZIP that is not a workbook, abnormal compression ratio | Save as CSV (UTF-8) or XLSX without macros. If a genuine large XLSX is refused for ratio, export it to CSV |
| `FILE_TOO_LARGE` or HTTP 413 | Above `DATA_MAX_UPLOAD_MB` (API) or 210 MB (nginx) | Split the file, or raise both limits together |
| `DUPLICATE_IMPORT` | Same SHA-256 already imported in this project | Intended. Cancel/fail the earlier import first if you really need to re-import it |
| `NO_IDENTITY` when mapping | No email, phone, LinkedIn, or last name + company mapped | Map at least one of them |
| Many "values for columns" problems | Unquoted delimiter inside a value (e.g. `1,000-5,000`) | Fix the source file's quoting; rows are imported but flagged |
| Accented characters look wrong | File is not UTF-8/UTF-16/Windows-1252 (e.g. Shift-JIS) | Re-save as UTF-8 |
| Job stays `queued` | No worker running with Redis, or the tenant's concurrency slots are busy | `docker compose ps worker`; check `GET /data-intelligence/health`; wait for running jobs or raise `DATA_TENANT_CONCURRENCY` |
| Job `failed` with "Interrupted (worker stopped)" | Worker restarted mid-job | Retry; it resumes from the checkpoint |
| Job `dead` | Failed 3 attempts | Open the job in Processing History for the error; fix the cause; Retry |
| `JOB_RUNNING` (409) | Another job running on the project | Wait, or cancel it in Processing History |
| All emails stay "Valid syntax" after Validate | DNS unavailable; the job notes "DNS resolver unavailable" | Make sure the API/worker containers can reach a resolver; on air-gapped networks set `DATA_DNS_CANARY_DOMAINS` to domains your resolver answers |
| A real domain shows "Invalid" | It did not exist when checked (negative results are cached 1 day) | Re-run Validate the next day; the check never claims mailbox deliverability either way |
| Phone "Unknown" | Local number without country | Map a country column or fix numbers to international format |
| Record cannot be approved: `NOT_APPROVABLE` | DNC, suppressed, screening failed, or duplicate | Intended. Resolve the duplicate; compliance blocks cannot be overridden |
| `ACKNOWLEDGE_EXCEPTIONS` | Batch approval count did not match (records were re-screened) | Review and confirm the new count shown |
| Export has fewer rows than approved | Rows were re-screened at export and some are now blocked | Check Suppression Screening for the project |
| Download link says expired | Token older than 10 minutes, or file past retention (410) | Open the export again for a new link; re-export if past retention |
| Promotion created no leads | No `EXPORT_READY`/approved exported records, or all were blocked at pre-allocation screening | See the job result and Suppression Screening |
| Enrichment source shows "Unavailable" | AI without `OLLAMA_URL`, or an external API without an adapter | Configure Ollama, or implement and test an adapter (see `data-enrichment-providers.md`) |
| `ADAPTER_NOT_INSTALLED` | Trying to enable an external API source | Expected until an adapter exists |
| Agent sees "This contact is on a do-not-call list" | The number joined the DNC vault after assignment | Intended; the lead was closed |
| Calling queue unexpectedly empty | Screening failing (database error) — fail closed | API logs `screening failed (pre_call)`; fix the database issue |
| `DELETE /suppressions/:id` from a script fails | Database now refuses deletes | Use the API (it deactivates) or `UPDATE … SET status = 'inactive'` |
| Vault no longer matches after restore | `DATA_HASH_PEPPER` differs from the one used to hash entries | Restore the original pepper |

## Useful queries (read-only)

```sql
-- jobs in flight per tenant
select tenant_id, type, status, processed, total, started_at from data_jobs where status in ('queued','running');
-- why a record is blocked
select stage, result, matches, created_at from data_screenings where record_id = '<id>' order by id desc;
-- field history of a record
select field, previous_value, new_value, origin, provider, created_at from data_field_provenance where record_id = '<id>' order by id;
```

Logs: API and worker log job failures (`Worker`), screening failures (`Screening`) and export purges (`DataOutputs`).
