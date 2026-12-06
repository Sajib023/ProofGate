import type { DocCategory } from "@/lib/types";

export interface SeedDocument {
  title: string;
  filename: string;
  category: DocCategory;
  raw_markdown: string;
}

export const KESTREL_COMPANY_PROFILE =
  "Kestrel Cloud Inc. — Seed-stage B2B API Observability & Telemetry SaaS (18 employees, AWS us-east-1 infrastructure, enterprise mid-market target). 100% synthetic dataset with zero third-party PII.";

export const KESTREL_SEED_DOCS: SeedDocument[] = [
  {
    title: "01-security-architecture.md",
    filename: "01-security-architecture.md",
    category: "architecture",
    raw_markdown: `# Kestrel Cloud — Production Security & Cloud Architecture

## 1. Cloud Topology & Regional Data Residency
Kestrel Cloud operates all production compute, ingestion pipelines, primary PostgreSQL clusters, and disaster recovery replicas exclusively within Amazon Web Services (AWS) in the United States (\`us-east-1\` N. Virginia primary and \`us-west-2\` Oregon warm standby). Kestrel Cloud does not operate European Union regional hosting clusters or customer-selectable non-US data residency zones.

All production workloads run inside a dedicated AWS Virtual Private Cloud (\`10.24.0.0/16\`) segmented across three Availability Zones. Public Application Load Balancers reside in public subnets protected by AWS Shield Standard and AWS WAF managed rule groups. Application containers (AWS ECS Fargate) and data stores reside strictly in private subnets with zero public IPv4/IPv6 addresses and default-deny Security Groups restricting east-west traffic by service security group ID.

## 2. Cryptographic Controls in Transit
All external client API traffic, webhook deliveries, and browser sessions enforce TLS 1.3 with AEAD cipher suites (\`TLS_AES_256_GCM_SHA384\` and \`TLS_CHACHA20_POLY1305_SHA256\`). Legacy protocols (SSLv3, TLS 1.0, TLS 1.1, and TLS 1.2) are disabled on public load balancers. HTTP Strict Transport Security (HSTS) is enforced across all \`*.kestrelcloud.example\` domains with \`max-age=63072000; includeSubDomains; preload\`. Internal service-to-service RPCs inside the VPC authenticate over mTLS issued by AWS Private Certificate Authority.

## 3. Cryptographic Controls at Rest
All customer telemetry payloads, relational database volumes (Amazon RDS PostgreSQL 16), Redis caches, object storage buckets (Amazon S3), and EBS volumes are encrypted at rest using AES-256-GCM managed through AWS Key Management Service (AWS KMS). Envelope encryption is used for tenant API tokens and webhook signing secrets prior to database persistence. Note: Key material is generated inside AWS KMS; customer-managed Bring-Your-Own-Key (BYOK) HSM tenancy is not currently offered, and formal cryptographic key rotation intervals have not yet been codified into a written schedule.

## 4. Backup Retention & Disaster Recovery Architecture
Amazon RDS automated point-in-time snapshots run continuously with daily encrypted cross-region snapshot replication to \`us-west-2\`. Automated encrypted PostgreSQL snapshots and off-site disaster recovery backups are retained for 90 calendar days in AWS S3 Glacier Instant Retrieval before automated lifecycle purge. Engineering maintains a documented infrastructure runbook for regional promotion via Terraform; however, formal quantitative RPO/RTO SLA targets and scheduled annual disaster recovery failover drills have not yet been established.`,
  },
  {
    title: "02-access-control-iam.md",
    filename: "02-access-control-iam.md",
    category: "security_policy",
    raw_markdown: `# Kestrel Cloud — Identity, Access Management & Secure SDLC Policy

## 1. Workforce Single Sign-On & Multi-Factor Authentication
All Kestrel Cloud workforce identities are centrally provisioned and federated through Google Workspace SAML 2.0 and OIDC Single Sign-On (SSO). Phishing-resistant hardware-backed Multi-Factor Authentication (FIDO2 / WebAuthn security keys or platform passkeys) is strictly enforced for 100% of employees, founders, and contractors across Google Workspace, GitHub Enterprise, AWS IAM Identity Center, Supabase, and Vercel. SMS and voice OTP factors are disabled across all administrative consoles.

## 2. Role-Based Access Control (RBAC) & Production Bastion Controls
Access to internal systems and cloud environments follows strict Role-Based Access Control (RBAC) and least-privilege principles mapped to job function (\`Reader\`, \`Application-Developer\`, \`Security-OnCall\`, \`Org-Admin\`). Production AWS accounts disallow standing IAM user access keys and prohibit direct SSH keys; engineers requiring break-glass production shell or read-only database inspection must request short-lived 60-minute AWS SSM Session Manager tokens approved by a second on-call lead.

Customer-facing application workspaces also provide tenant-scoped RBAC (\`Owner\`, \`Admin\`, \`Builder\`, \`Read-Only Auditor\`) with SAML 2.0 SSO available on Enterprise plans.

## 3. Provisioning Lifecycle & Access Governance Notes
New employee access is granted via Terraform-managed Google Workspace groups upon completion of background verification and security onboarding training. Note: While engineering leads remove departing team members when notified by Operations, Kestrel Cloud has not yet instituted a formal documented SLA window (e.g., 4-hour or 24-hour revocation SLA) for employee and contractor offboarding, nor is there a formal quarterly user access review (UAR) recertification process logged today.

## 4. Source Control & Peer Code Review Standards
All application, database migration, and Terraform infrastructure code is version-controlled in GitHub with branch protection enforced on \`main\`. Every production change requires an isolated pull request, passing TypeScript build and integration test checks, and explicit peer code review approval from at least one senior engineer who did not author the commit. Direct pushes and force-pushes to \`main\` are blocked for all users including founders.`,
  },
  {
    title: "03-incident-response-and-logging.md",
    filename: "03-incident-response-and-logging.md",
    category: "security_policy",
    raw_markdown: `# Kestrel Cloud — Incident Response, Security Monitoring & Audit Logging

## 1. Incident Response Plan & 24/7 Escalation
Kestrel Cloud maintains a formal written Incident Response Plan (\`IRP-2026-v2\`, approved by the CTO) defining four severity levels (\`SEV-1 Critical Security/Breach\` through \`SEV-4 Informational\`), triage playbooks, containment procedures, forensic evidence preservation steps, and executive communication templates. A dedicated 24/7 engineering security rotation is paged automatically via PagerDuty within 60 seconds of high-severity CloudWatch, GuardDuty, or WAF anomaly alerts. Every \`SEV-1\` and \`SEV-2\` incident requires a written root-cause post-mortem within 5 business days.

## 2. Customer & Regulatory Breach Notification SLA
In the event of a confirmed security breach resulting in unauthorized access to, disclosure of, or alteration of customer personal or confidential data, Kestrel Cloud contractually commits to notifying affected enterprise customers and applicable supervisory authorities within 72 hours of confirmation. Notifications include incident scope, affected data categories, timeline, containment actions taken, and a dedicated technical point of contact.

## 3. Centralized Audit Logging & Retention Window
Structured JSON audit logs are collected centrally across API Gateways, authentication/SSO events, tenant RBAC permission changes, PostgreSQL DDL/admin queries, and AWS CloudTrail management events. All system clocks are synchronized via Amazon Time Sync Service (NTP) in UTC. Centralized security and application audit logs are retained in searchable hot storage for 90 calendar days with role-restricted read-only access so application services cannot alter historical log streams. Cold archival WORM storage beyond 90 days (such as 1-year compliance retention) is not currently configured.

## 4. Vulnerability Management & Security Testing Posture
Container base images and npm lockfiles are scanned on pull requests via GitHub Dependabot alerts, with critical CVEs patched within 7 calendar days. However, as an early-stage seed company, Kestrel Cloud has not yet commissioned an external independent third-party penetration test and does not currently operate a public vulnerability disclosure policy (VDP) or bug bounty program.`,
  },
  {
    title: "04-data-privacy-and-subprocessors.md",
    filename: "04-data-privacy-and-subprocessors.md",
    category: "privacy",
    raw_markdown: `# Kestrel Cloud — Data Privacy, GDPR Compliance & Subprocessor Registry

## 1. GDPR Data Processing Addendum (DPA) & AI Data Usage
Kestrel Cloud acts as a Data Processor on behalf of enterprise customers (Data Controllers). A pre-signed GDPR Data Processing Addendum (DPA) incorporating the 2021 European Commission Standard Contractual Clauses (SCCs — Module Two and Module Three) and the UK International Data Transfer Addendum (IDTA) is available for immediate counter-signature to all customers. Kestrel Cloud strictly isolates tenant records using PostgreSQL Row-Level Security (\`tenant_id\` predicates) and contractually guarantees that customer data and prompts are never used to train, fine-tune, or improve foundation AI models.

## 2. International Transfers & Regional Residency Options
To support regulated European Union enterprises, customers subscribing to the Kestrel EU Privacy Tier may elect EU-only primary data residency hosted in Frankfurt (\`eu-central-1\`) so that customer personal data and telemetry logs never leave the European Economic Area. Cross-border support access is governed by documented Transfer Impact Assessments (TIAs).

## 3. Data Deletion & Backup Lifecycle Policy
Customers may export or self-delete workspace telemetry at any time via the Kestrel Admin API. Upon contract termination or written GDPR Article 17 erasure request, live production database records and search indexes are permanently purged within 7 calendar days, and all encrypted database backups are permanently purged after 30 calendar days — no backup copies persist beyond 30 days. Kestrel Cloud issues a signed Certificate of Destruction upon request.

## 4. Authorized Subprocessors & Advance Change Notice
Kestrel Cloud maintains a public, up-to-date Subprocessor Registry comprising four vetted infrastructure providers:
1. **Amazon Web Services (AWS)** — Core cloud compute, VPC networking, RDS PostgreSQL, S3, KMS.
2. **Supabase** — Control-plane metadata indexing and vector search services.
3. **Vercel** — Edge web application delivery and serverless control-plane routing.
4. **Stripe** — PCI-DSS Level 1 subscription billing and payment processing (Kestrel never stores raw cardholder numbers).

Enterprise customers subscribed to compliance alerts receive at least 30 calendar days advance written email notice before Kestrel Cloud authorizes any new subprocessor to process customer data.`,
  },
];

export const KESTREL_CAIQ_LITE_CSV = `control_id,domain,question
EKM-01,Encryption & Key Management,"Does your organization enforce TLS 1.3 with strong cipher suites and HSTS for all external client and API communications in transit?"
EKM-02,Encryption & Key Management,"Is all customer data encrypted at rest using AES-256, and do you enforce a documented annual cryptographic key rotation schedule?"
EKM-03,Encryption & Key Management,"Do you support customer-managed Bring-Your-Own-Key (BYOK) encryption backed by dedicated FIPS 140-3 Level 3 Hardware Security Modules?"
IAM-01,Identity & Access Management,"Is workforce authentication centralized via SAML/OIDC Single Sign-On (SSO) with phishing-resistant Multi-Factor Authentication enforced across all production infrastructure?"
IAM-02,Identity & Access Management,"Do production cloud and application environments enforce least-privilege Role-Based Access Control (RBAC) without standing SSH keys?"
IAM-03,Identity & Access Management,"Does your organization perform and log formal quarterly user access reviews (UAR) across all production systems and administrative roles?"
IAM-04,Identity & Access Management,"Are workforce and contractor credentials revoked within a documented 24-hour offboarding SLA upon termination or contract completion?"
SEF-01,Incident Response & Logging,"Do you maintain a formal 24/7 Incident Response Plan with severity tiers and automated on-call paging?"
SEF-02,Incident Response & Logging,"Does your organization contractually commit to notifying affected enterprise customers within 72 hours of a confirmed data breach?"
LOG-01,Incident Response & Logging,"Are centralized security and authentication audit logs time-synchronized via NTP and retained for at least 90 days in hot storage plus 1 year in immutable cold archive?"
TVM-01,Threat & Vulnerability Management,"Has an accredited independent third-party security firm conducted an application and infrastructure penetration test within the past 12 months, and do you operate a bug bounty program?"
BCR-01,Business Continuity & Resilience,"Are production workloads isolated inside multi-AZ private VPC subnets with WAF protection and zero public IP addresses on database instances?"
BCR-02,Business Continuity & Resilience,"Do you maintain cross-region encrypted database backups along with documented RPO/RTO SLA targets tested via annual disaster recovery failover drills?"
BCR-03,Business Continuity & Resilience,"What is the exact retention period (in calendar days) for encrypted database backups before permanent automated purge?"
DSP-01,Data Privacy & Subprocessors,"Do you offer a counter-signed GDPR Data Processing Addendum (DPA) with EU Standard Contractual Clauses and guarantee customer data is never used to train AI models?"
DSP-02,Data Privacy & Subprocessors,"Do you publish a complete list of authorized subprocessors and provide at least 30 days advance written notice before adding new subprocessors?"
DSP-03,Data Privacy & Subprocessors,"In which geographic regions is customer data hosted, and can EU enterprise customers store primary data exclusively in an EU Frankfurt cluster?"
CCC-01,Change Control & SDLC,"Are all production application and infrastructure changes subject to mandatory peer code review and branch protection blocking direct pushes to main?"
CCC-02,Change Control & SDLC,"Does your CI/CD pipeline enforce automated SAST static code analysis, DAST dynamic scanning, and signed CycloneDX SBOM generation prior to every release?"
GRC-01,Governance & Certifications,"Does your organization hold a current ISO/IEC 27001:2022 certification or an independent SOC 2 Type II attestation report available under NDA?"`;
