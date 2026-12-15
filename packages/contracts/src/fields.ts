/** System field registry: one catalogue used by specs, imports, delivery mappings and lead views. */
export type FieldCategory =
  | 'contact'
  | 'company'
  | 'professional'
  | 'geographic'
  | 'qualification'
  | 'campaign'
  | 'engagement'
  | 'compliance'
  | 'telemarketing';

export interface SystemField {
  key: string;
  label: string;
  category: FieldCategory;
  dataType: 'text' | 'email' | 'phone' | 'url' | 'date' | 'number' | 'boolean';
  pii?: boolean;
  /** Header names that auto-map to this field on import. */
  aliases?: string[];
}

export const SYSTEM_FIELDS: SystemField[] = [
  { key: 'first_name', label: 'First Name', category: 'contact', dataType: 'text', aliases: ['firstname', 'first name', 'fname'] },
  { key: 'last_name', label: 'Last Name', category: 'contact', dataType: 'text', aliases: ['lastname', 'last name', 'lname', 'surname'] },
  { key: 'business_email', label: 'Business Email', category: 'contact', dataType: 'email', pii: true, aliases: ['email', 'email address', 'work email', 'business email'] },
  { key: 'direct_phone', label: 'Direct Telephone', category: 'contact', dataType: 'phone', pii: true, aliases: ['direct dial', 'direct phone', 'phone', 'telephone'] },
  { key: 'mobile_phone', label: 'Mobile Telephone', category: 'contact', dataType: 'phone', pii: true, aliases: ['mobile', 'cell', 'mobile phone', 'cell phone', 'mobile number'] },
  { key: 'alternate_phone', label: 'Alternate Telephone', category: 'contact', dataType: 'phone', pii: true, aliases: ['alternate phone', 'other phone', 'phone 2', 'secondary phone'] },
  { key: 'full_name', label: 'Full Name', category: 'contact', dataType: 'text', aliases: ['full name', 'name', 'contact name'] },
  { key: 'linkedin_url', label: 'LinkedIn URL', category: 'contact', dataType: 'url', aliases: ['linkedin', 'linkedin url', 'contact linkedin'] },
  { key: 'job_title', label: 'Job Title', category: 'professional', dataType: 'text', aliases: ['title', 'job title', 'designation'] },
  { key: 'job_function', label: 'Job Function', category: 'professional', dataType: 'text', aliases: ['function', 'job function'] },
  { key: 'seniority', label: 'Seniority', category: 'professional', dataType: 'text', aliases: ['seniority', 'job level', 'level'] },
  { key: 'department', label: 'Department', category: 'professional', dataType: 'text', aliases: ['department'] },
  { key: 'company_name', label: 'Company Name', category: 'company', dataType: 'text', aliases: ['company', 'company name', 'organization', 'account name'] },
  { key: 'company_website', label: 'Company Website', category: 'company', dataType: 'url', aliases: ['website', 'domain', 'company website', 'url'] },
  { key: 'company_phone', label: 'Company Telephone', category: 'company', dataType: 'phone', aliases: ['company phone', 'hq phone', 'switchboard'] },
  { key: 'industry', label: 'Industry', category: 'company', dataType: 'text', aliases: ['industry'] },
  { key: 'sub_industry', label: 'Sub-industry', category: 'company', dataType: 'text', aliases: ['sub industry', 'sub-industry', 'subindustry'] },
  { key: 'company_description', label: 'Company Description', category: 'company', dataType: 'text', aliases: ['company description', 'description', 'about'] },
  { key: 'employee_size', label: 'Employee Size', category: 'company', dataType: 'text', aliases: ['employees', 'employee size', 'company size', 'size'] },
  { key: 'revenue_range', label: 'Revenue Range', category: 'company', dataType: 'text', aliases: ['revenue', 'revenue range', 'annual revenue'] },
  { key: 'company_linkedin_url', label: 'Company LinkedIn URL', category: 'company', dataType: 'url', aliases: ['company linkedin'] },
  { key: 'company_address', label: 'Company Address', category: 'geographic', dataType: 'text', aliases: ['address', 'street', 'company address'] },
  { key: 'city', label: 'City', category: 'geographic', dataType: 'text', aliases: ['city'] },
  { key: 'state', label: 'State', category: 'geographic', dataType: 'text', aliases: ['state', 'province', 'region'] },
  { key: 'postal_code', label: 'Postal Code', category: 'geographic', dataType: 'text', aliases: ['zip', 'zipcode', 'postal code', 'postcode'] },
  { key: 'country', label: 'Country', category: 'geographic', dataType: 'text', aliases: ['country', 'country name', 'country code'] },
  { key: 'timezone', label: 'Time Zone', category: 'geographic', dataType: 'text', aliases: ['timezone', 'time zone', 'tz'] },
  { key: 'lead_capture_date', label: 'Lead Capture Date', category: 'engagement', dataType: 'date' },
  { key: 'asset_name', label: 'Asset Name', category: 'engagement', dataType: 'text' },
  { key: 'consent_text', label: 'Consent Information', category: 'compliance', dataType: 'text' },
  { key: 'verification_url', label: 'Verification URL', category: 'compliance', dataType: 'url' },
  { key: 'campaign_code', label: 'Campaign ID', category: 'campaign', dataType: 'text' },
  { key: 'campaign_name', label: 'Campaign Name', category: 'campaign', dataType: 'text' },
  { key: 'lead_code', label: 'Lead ID', category: 'campaign', dataType: 'text' },
  { key: 'qualification_score', label: 'Qualification Score', category: 'qualification', dataType: 'number' },
  { key: 'call_date', label: 'Call Date', category: 'telemarketing', dataType: 'date' },
  { key: 'call_notes', label: 'Call Notes', category: 'telemarketing', dataType: 'text' },
  { key: 'recording_ref', label: 'Recording Reference', category: 'telemarketing', dataType: 'text' },
];

export const SYSTEM_FIELD_KEYS = SYSTEM_FIELDS.map((f) => f.key);

/** Fields every campaign spec starts with as required. */
export const DEFAULT_REQUIRED_FIELDS = ['first_name', 'last_name', 'business_email', 'job_title', 'company_name', 'country'];
