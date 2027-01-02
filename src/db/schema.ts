import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  pgEnum,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * Approval lifecycle enum shared with companion tooling on the same Supabase
 * project (mirrored so drizzle-kit has zero-diff against the live database).
 */
export const approvalStatusEnum = pgEnum("approval_status", ["PENDING", "APPROVED", "REJECTED"]);

/**
 * Nullable enums owned by companion tooling on this Supabase project.
 * Declared here so drizzle-kit keeps them instead of trying to drop types
 * that other views/table schemas (outside `public` diffing) still depend on.
 */
export const platformLeadStatusEnum = pgEnum("lead_status", [
  "NEW",
  "IN_PROGRESS",
  "CALLBACK",
  "PAYMENT_PENDING",
  "CLOSED",
  "REJECTED",
  "NOT_INTERESTED",
]);
export const platformTransactionTypeEnum = pgEnum("transaction_type", [
  "COMMISSION",
  "WITHDRAWAL",
  "BONUS",
  "ADJUSTMENT",
]);
export const platformUserRoleEnum = pgEnum("user_role", ["ADMIN", "HR", "MANAGER", "AGENT"]);

/* ------------------------------------------------------------------ */
/* Niches (verticals / industries)                                     */
/* ------------------------------------------------------------------ */
export const niches = pgTable("niches", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description"),
  color: text("color").default("#2563eb").notNull(),
  // false = hidden from Telecalling Agents entirely (sidebar + their lead queries).
  // Admin / HR / Manager always see every niche.
  visibleToAgents: boolean("visible_to_agents").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/* ------------------------------------------------------------------ */
/* Users: ADMIN | HR | MANAGER | AGENT                                 */
/* ------------------------------------------------------------------ */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    phone: text("phone"),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("AGENT"),
    // agents can be scoped to a niche; staff see all / switch niches
    primaryNicheId: integer("primary_niche_id"),
    isActive: boolean("is_active").notNull().default(true),
    isOnline: boolean("is_online").notNull().default(false),
    avatarUrl: text("avatar_url"),
    // wallet
    walletTotal: numeric("wallet_total", { precision: 12, scale: 2 }).notNull().default("0"),
    walletPending: numeric("wallet_pending", { precision: 12, scale: 2 }).notNull().default("0"),
    walletApproved: numeric("wallet_approved", { precision: 12, scale: 2 }).notNull().default("0"),
    commissionPerDeal: numeric("commission_per_deal", { precision: 12, scale: 2 })
      .notNull()
      .default("500"),
    // manual daily auto-assign limit (leads pulled from the pool each day)
    dailyLeadQuota: integer("daily_lead_quota"),
    // Per Day Lead Limit — ceiling for Pool auto-allocation (wins over legacy quota)
    dailyLeadLimit: integer("daily_lead_limit"),
    // Daily Click Quota — max tracked interactions per day (null = unlimited).
    // Allocated by Admin/HR; enforced server-side on every tracked action.
    dailyClickQuota: integer("daily_click_quota"),
    // payout details
    bankName: text("bank_name"),
    bankAccount: text("bank_account"),
    bankIfsc: text("bank_ifsc"),
    upiId: text("upi_id"),
    // true once HR/Admin approve the payout details -> fields become read-only
    payoutLocked: boolean("payout_locked").notNull().default(false),
    payoutLockedBy: uuid("payout_locked_by"),
    payoutLockedAt: timestamp("payout_locked_at", { withTimezone: true }),
    // kyc
    kycStatus: text("kyc_status").notNull().default("PENDING"),
    kycAadhaarUrl: text("kyc_aadhaar_url"),
    kycMarksheetUrl: text("kyc_marksheet_url"),
    kycPhotoUrl: text("kyc_photo_url"),
    kycPanUrl: text("kyc_pan_url"),
    // contact + qualification (spec section 6)
    altPhone: text("alt_phone"),
    guardianPhone: text("guardian_phone"),
    qualification: text("qualification"),
    // staff-written profile notes + badges
    aboutPerson: text("about_person"),
    badges: jsonb("badges").$type<string[]>().default([]),
    activeSeconds: bigint("active_seconds", { mode: "number" }).notNull().default(0),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
    // mirrored columns used by companion tooling (kept for zero-diff schema parity)
    isImpersonating: boolean("is_impersonating").notNull().default(false),
    originalAdminId: uuid("original_admin_id"),
    themePreference: text("theme_preference").notNull().default("day"),
    /**
     * Org hierarchy (Admin Control Panel -> Agents & HR -> Org Hierarchy & Tree).
     * `reportingToId` is the person this user reports to; `orgLevel` only refines
     * a MANAGER into a TEAM_LEAD (null = plain manager). Both are optional, so
     * every existing row keeps working untouched.
     */
    reportingToId: uuid("reporting_to_id"),
    orgLevel: text("org_level"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("users_email_uq").on(t.email),
    index("users_role_idx").on(t.role),
    index("users_reporting_to_idx").on(t.reportingToId),
  ],
);

/* ------------------------------------------------------------------ */
/* Leads — 1M+ rows, server side pagination                            */
/* ------------------------------------------------------------------ */
/**
 * LEGACY pipeline workflow table (stages, callbacks, commission, approvals).
 * Physically renamed to `pipeline_leads` so the public `leads` table can be the
 * strict 18-column lead sheet below (see supabase/schema.sql).
 */
export const leads = pgTable(
  "pipeline_leads",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    // stable human-readable serial number
    leadCode: text("lead_code"),
    // nullable: leads can exist before a niche is decided (graceful default)
    nicheId: integer("niche_id"),
    businessName: text("business_name").notNull(),
    contactName: text("contact_name"),
    phone: text("phone").notNull(),
    phoneNormalized: text("phone_normalized"),
    gmapLink: text("gmap_link"),
    cityKeyword: text("city_keyword"),
    opensAt: text("opens_at"),
    websiteStatus: text("website_status"),
    websiteUrl: text("website_url"),
    serviceStatus: text("service_status"),
    callStatus: text("call_status"),
    // mirrored columns used by companion tooling
    categoryName: varchar("category_name"),
    isAccessApproved: approvalStatusEnum("is_access_approved").default("PENDING"),
    // --- extended lead structure (custom lead form) ---
    title: text("title"),
    reviews: integer("reviews").notNull().default(0),
    nicheCategory: text("niche_category"),
    mobileNo: text("mobile_no"),
    statusService: text("status_service"),
    leadStatus: text("lead_status"),
    leadCloseAmount: numeric("lead_close_amount", { precision: 12, scale: 2 }),
    // Backed Check pipeline state (owned jointly with companion tooling)
    backendCheck: boolean("backend_check").notNull().default(false),
    backendCheckNote: text("backend_check_note"),
    backendCheckedAt: timestamp("backend_checked_at", { withTimezone: true }),
    email: text("email"),
    website: text("website"),
    address: text("address"),
    city: text("city"),
    rating: numeric("rating", { precision: 3, scale: 2 }).default("0"),
    reviewsCount: integer("reviews_count").notNull().default(0),
    competitorName: text("competitor_name"),
    competitorReviews: integer("competitor_reviews").notNull().default(0),
    // NEW | IN_PROGRESS | CALLBACK | PAYMENT_APPROVAL | REJECTED | CLOSED | ARCHIVED
    status: text("status").notNull().default("NEW"),
    pipelineStatus: text("pipeline_status"),
    poolStatus: text("pool_status").default("open"),
    researchStatus: text("research_status"),
    returnedFromPipelineAt: timestamp("returned_from_pipeline_at", { withTimezone: true }),
    returnedBy: text("returned_by"),
    assignedAgentId: uuid("assigned_agent_id"),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    lastTouchedAt: timestamp("last_touched_at", { withTimezone: true }),
    // scheduled reminder when the agent moves a lead to Call back
    callbackAt: timestamp("callback_at", { withTimezone: true }),
    /** last Call Outcome recorded from the agents' My Leads workspace */
    callOutcome: text("call_outcome"),
    /** latest call note / reason saved from "Status update & call notes" */
    callNotes: text("call_notes"),
    /** when the agent last touched this lead (status, note, call or amount) */
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
    // why a lead is in the unassigned pool: AUTO_NO_RESPONSE | AUTO_REJECTED | AGENT_LOST | MANUAL | null
    unassignReason: text("unassign_reason"),
    callCount: integer("call_count").notNull().default(0),
    dealAmount: numeric("deal_amount", { precision: 12, scale: 2 }),
    commissionAmount: numeric("commission_amount", { precision: 12, scale: 2 }),
    accessUnlocked: boolean("access_unlocked").notNull().default(false),
    unlockedAt: timestamp("unlocked_at", { withTimezone: true }),
    archivedForAgent: boolean("archived_for_agent").notNull().default(false),
    cycleCount: integer("cycle_count").notNull().default(0),
    batchId: text("batch_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("leads_status_idx").on(t.status),
    index("leads_niche_idx").on(t.nicheId),
    index("leads_agent_idx").on(t.assignedAgentId),
    index("leads_created_idx").on(t.createdAt),
    index("leads_agent_status_idx").on(t.assignedAgentId, t.status),
  ],
);

/* ------------------------------------------------------------------ */
/* Message templates per niche with {placeholders}                     */
/* ------------------------------------------------------------------ */
export const templates = pgTable("templates", {
  id: serial("id").primaryKey(),
  nicheId: integer("niche_id"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/* ------------------------------------------------------------------ */
/* Call logs / notes (agent identity masked for other agents)          */
/* ------------------------------------------------------------------ */
export const callLogs = pgTable(
  "call_logs",
  {
    id: serial("id").primaryKey(),
    leadId: integer("lead_id").notNull(),
    agentId: uuid("agent_id").notNull(),
    status: text("status").notNull(),
    notes: text("notes"),
    /** Call Outcome chosen by the agent (Connected / No Answer / Busy / …) */
    callOutcome: text("call_outcome"),
    callStartedAt: timestamp("call_started_at", { withTimezone: true }),
    callEndedAt: timestamp("call_ended_at", { withTimezone: true }),
    durationSeconds: integer("duration_seconds").notNull().default(0),
    whatsappTemplateId: integer("whatsapp_template_id"),
    whatsappSent: boolean("whatsapp_sent").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("call_logs_lead_idx").on(t.leadId), index("call_logs_agent_idx").on(t.agentId)],
);

/* ------------------------------------------------------------------ */
/* Uploads (screenshots / KYC proofs)                                  */
/* ------------------------------------------------------------------ */
export const uploads = pgTable("uploads", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id"),
  userId: uuid("user_id").notNull(),
  kind: text("kind").notNull().default("PROOF"),
  fileName: text("file_name"),
  mimeType: text("mime_type"),
  /** canonical Backblaze B2 URL (or /api/files/:id for the Postgres fallback) */
  externalUrl: text("external_url"),
  /** B2 object key — lets the app re-sign or proxy the object later */
  storageKey: text("storage_key"),
  /** b2 | postgres — records where the bytes actually live */
  storageDriver: text("storage_driver").default("postgres"),
  // mirrored columns used by companion tooling
  fileCategory: text("file_category").default("Others"),
  isManualUpload: boolean("is_manual_upload").notNull().default(false),
  /** inline base64, used only by the Postgres fallback driver */
  data: text("data"),
  sizeBytes: integer("size_bytes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/* ------------------------------------------------------------------ */
/* Deal approvals (payment proof -> commission)                        */
/* ------------------------------------------------------------------ */
export const dealApprovals = pgTable("deal_approvals", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull(),
  agentId: uuid("agent_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  commission: numeric("commission", { precision: 12, scale: 2 }).notNull(),
  // commission slab applied at submission time (kept for the itemized breakdown)
  slabLabel: text("slab_label"),
  slabIndex: integer("slab_index"),
  bonusAmount: numeric("bonus_amount", { precision: 12, scale: 2 }).notNull().default("0"),
  proofUrl: text("proof_url"),
  proofUploadId: integer("proof_upload_id"),
  agentNote: text("agent_note"),
  status: text("status").notNull().default("PENDING"),
  reviewedBy: uuid("reviewed_by"),
  reviewNote: text("review_note"),
  rejectionReason: text("rejection_reason"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

/* ------------------------------------------------------------------ */
/* Withdrawal / payout requests                                        */
/* ------------------------------------------------------------------ */
export const withdrawals = pgTable("withdrawals", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  method: text("method").notNull().default("UPI"),
  destination: text("destination"),
  proofUrl: text("proof_url"),
  status: text("status").notNull().default("PENDING"),
  reviewNote: text("review_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

/* ------------------------------------------------------------------ */
/* Correction requests ("Any mistake happen?")                         */
/* ------------------------------------------------------------------ */
export const correctionRequests = pgTable("correction_requests", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull(),
  userId: uuid("user_id").notNull(),
  logId: integer("log_id"),
  reason: text("reason").notNull(),
  requestedStatus: text("requested_status"),
  status: text("status").notNull().default("PENDING"),
  resolvedNote: text("resolved_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

/* ------------------------------------------------------------------ */
/* Agent requests for new / re-assigned leads                          */
/* ------------------------------------------------------------------ */
export const leadRequests = pgTable("lead_requests", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  nicheId: integer("niche_id"),
  quantity: integer("quantity").notNull().default(10),
  // NEW_LEADS | REPLACE_LEAD
  kind: text("kind").notNull().default("NEW_LEADS"),
  leadId: integer("lead_id"),
  reason: text("reason"),
  note: text("note"),
  status: text("status").notNull().default("PENDING"),
  resolvedNote: text("resolved_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

/** Agent requests to read masked/hidden past call history on a lead. */
export const historyAccessRequests = pgTable("history_access_requests", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull(),
  userId: uuid("user_id").notNull(),
  reason: text("reason"),
  status: text("status").notNull().default("PENDING"),
  grantedBy: uuid("granted_by"),
  resolvedNote: text("resolved_note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

/** Global system toggles (key/value) — e.g. show-history-to-agent. */
export const systemSettings = pgTable(
  "system_settings",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("system_settings_key_uq").on(t.key)],
);

/**
 * Lead field-change timeline. Every management field update, status change and
 * (re)assignment writes one row per changed field. Rendered ONLY to staff.
 */
export const leadHistory = pgTable(
  "lead_history",
  {
    id: serial("id").primaryKey(),
    leadId: integer("lead_id").notNull(),
    changedBy: uuid("changed_by"),
    changedByName: text("changed_by_name"),
    changedByRole: text("changed_by_role"),
    fieldName: text("field_name").notNull(),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    // mirrored columns owned by companion tooling on this Supabase project
    changeType: text("change_type").notNull().default("FIELD_UPDATE"),
    note: text("note"),
    /* ---- structured assignment / status tracking (Management-only timeline) ---- */
    assignedTo: uuid("assigned_to"),
    assignedBy: uuid("assigned_by"),
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    oldStatus: text("old_status"),
    newStatus: text("new_status"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("lead_history_lead_idx").on(t.leadId), index("lead_history_actor_idx").on(t.changedBy)],
);

/** One row per Automation / Cron execution (full job or a single rule). */
export const cronExecutionLogs = pgTable(
  "cron_execution_logs",
  {
    id: serial("id").primaryKey(),
    /** FULL | RULE | SCHEDULED */
    runType: text("run_type").notNull().default("FULL"),
    /** rule keys that ran, e.g. ["assignReadyToAssign","closeStaleDialers"] */
    rulesRan: jsonb("rules_ran").notNull().default([]),
    totalProcessed: integer("total_processed").notNull().default(0),
    /** per-rule counts + Agent Allocation Breakdown */
    breakdown: jsonb("breakdown").notNull().default({}),
    triggeredBy: uuid("triggered_by"),
    triggeredByName: text("triggered_by_name"),
    triggeredByRole: text("triggered_by_role"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_cron_execution_created").on(t.createdAt)],
);

export type LeadHistoryEntry = typeof leadHistory.$inferSelect;

/* ------------------------------------------------------------------ */
/* Audit trail                                                         */
/* ------------------------------------------------------------------ */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    actorId: uuid("actor_id"),
    actorRole: text("actor_role"),
    leadId: integer("lead_id"),
    action: text("action").notNull(),
    detail: text("detail"),
    meta: jsonb("meta"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("audit_lead_idx").on(t.leadId), index("audit_actor_idx").on(t.actorId)],
);

/* ------------------------------------------------------------------ */
/* Push notifications / broadcasts                                     */
/* ------------------------------------------------------------------ */
export const notifications = pgTable("notifications", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  type: text("type").notNull().default("SYSTEM"),
  audienceRole: text("audience_role").notNull().default("ALL"),
  targetUserId: uuid("target_user_id"),
  sentBy: uuid("sent_by"),
  isRead: boolean("is_read").notNull().default(false),
  readAt: timestamp("read_at", { withTimezone: true }),
  seenAt: timestamp("seen_at", { withTimezone: true }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Per-user seen receipts (supports audience/role broadcasts being seen independently per user). */
export const notificationReceipts = pgTable(
  "notification_receipts",
  {
    id: serial("id").primaryKey(),
    notificationId: integer("notification_id").notNull(),
    userId: uuid("user_id").notNull(),
    seenAt: timestamp("seen_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("notification_receipts_uq").on(t.notificationId, t.userId),
    index("notification_receipts_user_idx").on(t.userId),
  ],
);

/* ------------------------------------------------------------------ */
/* Live time tracking (Page Visibility API synced every 60s)           */
/* ------------------------------------------------------------------ */
export const timeLogs = pgTable("time_logs", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  day: text("day").notNull(),
  seconds: integer("seconds").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/* ------------------------------------------------------------------ */
/* Direct chat                                                         */
/* ------------------------------------------------------------------ */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: serial("id").primaryKey(),
    fromUserId: uuid("from_user_id").notNull(),
    toUserId: uuid("to_user_id"),
    channel: text("channel").notNull().default("DIRECT"),
    body: text("body").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("chat_pair_idx").on(t.fromUserId, t.toUserId)],
);

/* ------------------------------------------------------------------ */
/* WebRTC / Agora style live audio sessions                            */
/* ------------------------------------------------------------------ */
export const callSessions = pgTable("call_sessions", {
  id: serial("id").primaryKey(),
  hostId: uuid("host_id").notNull(),
  guestId: uuid("guest_id"),
  channelName: text("channel_name").notNull(),
  mode: text("mode").notNull().default("ONE_TO_ONE"),
  status: text("status").notNull().default("RINGING"),
  provider: text("provider").notNull().default("WEBRTC"),
  startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  durationSeconds: integer("duration_seconds").notNull().default(0),
});

/* ------------------------------------------------------------------ */
/* Role-based field visibility matrix (Admin managed RBAC)             */
/* fieldKey -> role -> VISIBLE | MASKED | HIDDEN                       */
/* ------------------------------------------------------------------ */
export const fieldPermissions = pgTable(
  "field_permissions",
  {
    id: serial("id").primaryKey(),
    fieldKey: text("field_key").notNull(),
    role: text("role").notNull(),
    // VISIBLE | MASKED | HIDDEN
    mode: text("mode").notNull().default("VISIBLE"),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("field_perm_uq").on(t.fieldKey, t.role)],
);

export type User = typeof users.$inferSelect;
export type Lead = typeof leads.$inferSelect;
export type Niche = typeof niches.$inferSelect;
export type Template = typeof templates.$inferSelect;
export type CallLog = typeof callLogs.$inferSelect;
export type AuditLog = typeof auditLogs.$inferSelect;
export type FieldPermission = typeof fieldPermissions.$inferSelect;
export type LeadRequest = typeof leadRequests.$inferSelect;
export type HistoryAccessRequest = typeof historyAccessRequests.$inferSelect;
export type SystemSetting = typeof systemSettings.$inferSelect;

/* ------------------------------------------------------------------ */
/* Tiered commission slabs (configurable by Admin/HR/Manager)          */
/* ------------------------------------------------------------------ */
export const commissionSlabs = pgTable("commission_slabs", {
  id: serial("id").primaryKey(),
  label: text("label").notNull(),
  // 1..5 — matches the mandated five tiers
  tierIndex: integer("tier_index").notNull().default(1),
  // inclusive lower bound of closes
  minCloses: integer("min_closes").notNull(),
  // inclusive upper bound (null = no upper limit)
  maxCloses: integer("max_closes"),
  amountPerClose: numeric("amount_per_close", { precision: 12, scale: 2 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  /* ---- performance-slab extras (Agent Slabs & Quotas tab) ----
     Additive: amount_per_close stays the canonical flat rate, these describe the
     percentage/bonus/quota shape of a performance slab. */
  /** Commission percentage for the slab (e.g. 10 = 10%). Null = flat rate only. */
  commissionPct: numeric("commission_pct", { precision: 5, scale: 2 }),
  /** Flat bonus awarded on reaching the slab, in INR. */
  bonusAmount: numeric("bonus_amount", { precision: 12, scale: 2 }).default("0"),
  /** Daily click quota for agents on this slab. Null or 0 = unlimited. */
  dailyClickQuota: integer("daily_click_quota"),
  /** Maximum concurrently active leads. Null or 0 = unlimited. */
  maxActiveLeads: integer("max_active_leads"),
  updatedBy: uuid("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

/* ------------------------------------------------------------------ */
/* Custom bonuses granted by Admin/HR/Manager                          */
/* ------------------------------------------------------------------ */
export const bonuses = pgTable("bonuses", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  title: text("title").notNull(),
  note: text("note"),
  dealApprovalId: integer("deal_approval_id"),
  status: text("status").notNull().default("APPROVED"),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/* ------------------------------------------------------------------ */
/* Daily activity snapshot per agent per day                           */
/* ------------------------------------------------------------------ */
export const dailyActivity = pgTable(
  "daily_activity",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    day: text("day").notNull(),
    // Page Visibility API active seconds
    activeSeconds: integer("active_seconds").notNull().default(0),
    touchedLeads: integer("touched_leads").notNull().default(0),
    statusChanges: integer("status_changes").notNull().default(0),
    dealsClosed: integer("deals_closed").notNull().default(0),
    callsMade: integer("calls_made").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("daily_activity_user_day_uq").on(t.userId, t.day)],
);

/* ------------------------------------------------------------------ */
/* KYC documents (multiple marksheets, avatar photo, etc.)             */
/* ------------------------------------------------------------------ */
export const kycDocuments = pgTable("kyc_documents", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  // AADHAAR | PHOTO | MARKSHEET | PAN | OTHER
  kind: text("kind").notNull(),
  fileName: text("file_name"),
  url: text("url").notNull(),
  uploadId: integer("upload_id"),
  verified: boolean("verified").notNull().default(false),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true }).defaultNow().notNull(),
});

/**
 * Per-agent overrides of the 5 commission tiers.
 * A row here beats the global slab for that tier index.
 */
export const agentSlabs = pgTable(
  "agent_slabs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    // 1..5 matching the five tiers
    tierIndex: integer("tier_index").notNull(),
    label: text("label").notNull(),
    minCloses: integer("min_closes").notNull(),
    maxCloses: integer("max_closes"),
    amountPerClose: numeric("amount_per_close", { precision: 12, scale: 2 }).notNull(),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("agent_slabs_user_tier_uq").on(t.userId, t.tierIndex)],
);

export type CommissionSlab = typeof commissionSlabs.$inferSelect;
export type Bonus = typeof bonuses.$inferSelect;
export type DailyActivity = typeof dailyActivity.$inferSelect;
export type KycDocument = typeof kycDocuments.$inferSelect;

/* ------------------------------------------------------------------ */
/* Lead error reports ("Report Lead Error" from the agent workspace)   */
/* ------------------------------------------------------------------ */
export const leadErrorReports = pgTable("lead_error_reports", {
  id: serial("id").primaryKey(),
  leadId: integer("lead_id").notNull(),
  userId: uuid("user_id").notNull(),
  // WRONG_NUMBER | DUPLICATE | CLOSED_BUSINESS | WRONG_DATA | DO_NOT_CALL | OTHER
  category: text("category").notNull().default("OTHER"),
  details: text("details").notNull(),
  proofUrl: text("proof_url"),
  status: text("status").notNull().default("PENDING"),
  reviewedBy: uuid("reviewed_by"),
  resolution: text("resolution"),
  // action taken: NONE | LEAD_UNASSIGNED | DATA_FIXED | MARKED_DO_NOT_CALL | REJECTED
  actionTaken: text("action_taken"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
});

/* ------------------------------------------------------------------ */
/* Help-desk tickets                                                   */
/* ------------------------------------------------------------------ */
export const tickets = pgTable(
  "tickets",
  {
    id: serial("id").primaryKey(),
    // human readable, e.g. TKT-84920
    ticketNumber: text("ticket_number").notNull(),
    userId: uuid("user_id").notNull(),
    leadId: integer("lead_id"),
    // ACCESS_ISSUE | DATA_CORRECTION | PAYOUT_QUERY | LEAD_ISSUE | TECHNICAL | OTHER
    category: text("category").notNull().default("OTHER"),
    subject: text("subject").notNull(),
    details: text("details").notNull(),
    proofUrl: text("proof_url"),
    // OPEN | IN_PROGRESS | WAITING_AGENT | RESOLVED | REJECTED
    status: text("status").notNull().default("OPEN"),
    priority: text("priority").notNull().default("NORMAL"),
    assignedTo: uuid("assigned_to"),
    resolution: text("resolution"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    /** Dynamic request queue: the starting number (40-60, +10-20 per new request). */
    initialQueueNo: integer("initial_queue_no"),
    /** Minutes per -1 queue step (2-3). Deterministic countdown from createdAt. */
    queueStepMinutes: integer("queue_step_minutes"),
    /** Management "Edit Queue #" override — takes precedence over the countdown. */
    queueOverride: integer("queue_override"),
    /** Set when management raised the ticket on another user's behalf. */
    targetUserId: uuid("target_user_id"),
  },
  (t) => [
    uniqueIndex("tickets_number_uq").on(t.ticketNumber),
    index("tickets_user_idx").on(t.userId),
    index("idx_tickets_user").on(t.userId),
    index("idx_tickets_status").on(t.status),
  ],
);

/** Private 1-on-1 ticket conversation (agent <-> staff only). */
export const ticketMessages = pgTable(
  "ticket_messages",
  {
    id: serial("id").primaryKey(),
    ticketId: integer("ticket_id").notNull(),
    fromUserId: uuid("from_user_id").notNull(),
    body: text("body").notNull(),
    // Requested-schema alias columns — kept in sync with from_user_id/body by
    // the ticket_messages_alias_sync trigger (see supabase/requested-schema.sql).
    senderId: text("sender_id"),
    message: text("message"),
    attachmentUrl: text("attachment_url"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("ticket_msg_ticket_idx").on(t.ticketId)],
);

export type LeadErrorReport = typeof leadErrorReports.$inferSelect;
export type Ticket = typeof tickets.$inferSelect;
export type TicketMessage = typeof ticketMessages.$inferSelect;

/* ------------------------------------------------------------------ */
/* Banners & popup broadcasts with mandatory acknowledgment            */
/* ------------------------------------------------------------------ */
export const broadcasts = pgTable("broadcasts", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  imageUrl: text("image_url"),
  audioUrl: text("audio_url"),
  // BANNER (passive strip) | POPUP (modal)
  kind: text("kind").notNull().default("POPUP"),
  /**
   * Advanced broadcast types:
   * strict_lock        — full-screen lock; must Acknowledge (no bare close)
   * management_lock    — lock + agents can leave private comments
   * dismissible_popup  — modal with a Close button (records DISMISSED)
   * site_banner        — persistent strip on every page; click opens a modal
   */
  broadcastType: text("broadcast_type").notNull().default("dismissible_popup"),
  // mirrored columns used by companion tooling
  format: text("format").default("TEXT"),
  isPersistent: boolean("is_persistent").notNull().default(true),
  mediaType: text("media_type").default("TEXT"),
  /**
   * Unified rich-media selector: TEXT | IMAGE | AUDIO | VIDEO.
   * `format` / `media_type` are the legacy companion-tooling mirrors and are kept
   * in sync on write; this is the field the UI reads.
   */
  displayFormat: text("display_format").notNull().default("TEXT"),
  videoUrl: text("video_url"),
  /** UI theme key (e.g. royal_blue, amber_maintenance). */
  theme: text("theme").notNull().default("royal_blue"),
  /** UI type key (e.g. dismissible_popup, strict_lock, toast_card, slide_in_notice). */
  type: text("type").notNull().default("dismissible_popup"),
  // ALL | AGENT | MANAGER | HR | ADMIN
  audienceRole: text("audience_role").notNull().default("AGENT"),
  // null = everyone in the audience
  targetUserId: uuid("target_user_id"),
  requireAcknowledgment: boolean("require_acknowledgment").notNull().default(true),
  isActive: boolean("is_active").notNull().default(true),
  /** active | scheduled | paused | running | completed | expired */
  status: text("status").notNull().default("active"),
  /**
   * When the broadcast should go live. Null means "immediately on create", which
   * is the historical behaviour; the scheduler sets it for timed sends.
   */
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
  createdBy: uuid("created_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

export const broadcastAcknowledgments = pgTable(
  "broadcast_acknowledgments",
  {
    id: serial("id").primaryKey(),
    broadcastId: integer("broadcast_id").notNull(),
    userId: uuid("user_id").notNull(),
    // ACKNOWLEDGED | UNDERSTOOD | NOTED
    response: text("response").notNull().default("ACKNOWLEDGED"),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("broadcast_ack_uq").on(t.broadcastId, t.userId)],
);

/**
 * Private comments on a broadcast.
 * An agent's comment is visible ONLY to that agent and to Management
 * (ADMIN | HR | MANAGER) — never to other agents. Enforced server-side in
 * /api/broadcasts/comments.
 */
export const broadcastComments = pgTable(
  "broadcast_comments",
  {
    id: serial("id").primaryKey(),
    broadcastId: integer("broadcast_id").notNull(),
    userId: uuid("user_id").notNull(),
    // denormalized so management views render names without extra joins
    userName: text("user_name"),
    body: text("body").notNull(),
    // mirrored column used by companion tooling (privacy still enforced in the API)
    isPrivate: boolean("is_private").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("broadcast_comments_bcast_idx").on(t.broadcastId), index("broadcast_comments_user_idx").on(t.userId)],
);

/** Pre-made + custom broadcast templates (management editable). */
export const broadcastTemplates = pgTable("broadcast_templates", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  imageUrl: text("image_url"),
  audioUrl: text("audio_url"),
  // BANNER | POPUP
  kind: text("kind").notNull().default("POPUP"),
  // mirrored columns used by companion tooling
  category: text("category").notNull().default("GENERAL"),
  isSystem: boolean("is_system").notNull().default(false),
  mediaType: text("media_type").notNull().default("TEXT"),
  /**
   * Which of the 4 broadcast modes this template belongs to, and the ready-made
   * slot list for the multi-step modes:
   *   SINGLE      -> uses title/body only
   *   MULTI_DATE  -> steps = [{ title, body, dayOffset, timeOfDay }]
   *   DRIP        -> steps = [{ title, body, dayOffset, timeOfDay }]
   *   WEEKLY      -> steps = [{ title, body, weekdays, timeOfDay }]
   * "Use in Broadcast" pre-fills the scheduler from these, so a template is a
   * whole campaign rather than a single message.
   */
  mode: text("mode").notNull().default("SINGLE"),
  steps: jsonb("steps").notNull().default([]),
  displayFormat: text("display_format").notNull().default("TEXT"),
  videoUrl: text("video_url"),
  /** UI theme key (e.g. royal_blue, amber_maintenance). */
  theme: text("theme").notNull().default("royal_blue"),
  /** UI type key (e.g. dismissible_popup, strict_lock, toast_card, slide_in_notice). */
  type: text("type").notNull().default("dismissible_popup"),
  createdBy: uuid("created_by"),
  updatedBy: uuid("updated_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type Broadcast = typeof broadcasts.$inferSelect;
export type BroadcastAcknowledgment = typeof broadcastAcknowledgments.$inferSelect;
export type BroadcastComment = typeof broadcastComments.$inferSelect;
export type BroadcastTemplate = typeof broadcastTemplates.$inferSelect;

/* ------------------------------------------------------------------ */
/* Automated decision notices (mgmt approve/reject -> agent popup)     */
/* ------------------------------------------------------------------ */
export const decisionNotices = pgTable(
  "decision_notices",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    // REPLACE_LEAD | LEAD_ERROR | PAYMENT_PROOF | TICKET | KYC | COMMISSION | CORRECTION
    kind: text("kind").notNull(),
    // APPROVED | REJECTED | PENDING | INFO
    status: text("status").notNull(),
    title: text("title").notNull(),
    message: text("message").notNull(),
    /** management's written notes shown verbatim in the popup */
    notes: text("notes"),
    leadId: integer("lead_id"),
    entityId: integer("entity_id"),
    actorName: text("actor_name"),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("decision_notice_user_idx").on(t.userId)],
);

export type DecisionNotice = typeof decisionNotices.$inferSelect;

/* ------------------------------------------------------------------ */
/* Enterprise activity tracking                                        */
/* ------------------------------------------------------------------ */

/**
 * Per-agent, per-day interaction counters (clicks / actions / navigations /
 * lead opens). One row per user+day — written with an atomic UPSERT so the
 * live counter stays consistent with concurrent agents.
 */
export const agentClickUsage = pgTable(
  "agent_click_usage",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    day: text("day").notNull(),
    clicks: integer("clicks").notNull().default(0),
    actions: integer("actions").notNull().default(0),
    navigations: integer("navigations").notNull().default(0),
    leadOpens: integer("lead_opens").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("agent_click_usage_user_day_uq").on(t.userId, t.day)],
);

/**
 * Every lead an agent opens: timestamp, the action that opened it, and how
 * long the lead stayed open (durationMs) once the agent navigates away.
 */
export const leadOpenLogs = pgTable(
  "lead_open_logs",
  {
    id: serial("id").primaryKey(),
    leadId: integer("lead_id").notNull(),
    userId: uuid("user_id").notNull(),
    // OPEN | CALL | WHATSAPP | STATUS_CHANGE | NOTE | EDIT | PROOF
    action: text("action").notNull().default("OPEN"),
    openedAt: timestamp("opened_at", { withTimezone: true }).defaultNow().notNull(),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    durationMs: integer("duration_ms"),
    path: text("path"),
    platform: text("platform"),
  },
  (t) => [
    index("lead_open_logs_user_idx").on(t.userId),
    index("lead_open_logs_lead_idx").on(t.leadId),
    index("lead_open_logs_opened_idx").on(t.openedAt),
  ],
);

/**
 * Raw interaction stream — every click, button interaction and navigation
 * path, batched by the client and inserted with a single multi-row query.
 */
export const agentActivityEvents = pgTable(
  "agent_activity_events",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    sessionId: text("session_id"),
    // CLICK | ACTION | NAVIGATION | LEAD_OPEN
    eventType: text("event_type").notNull(),
    target: text("target"),
    path: text("path"),
    meta: jsonb("meta"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("agent_activity_events_user_idx").on(t.userId),
    index("agent_activity_events_created_idx").on(t.createdAt),
    index("agent_activity_events_session_idx").on(t.sessionId),
  ],
);

/** One row per browser session — powers the live "active working duration". */
export const agentSessions = pgTable(
  "agent_sessions",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    sessionId: text("session_id").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
    activeSeconds: integer("active_seconds").notNull().default(0),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    platform: text("platform"),
  },
  (t) => [uniqueIndex("agent_sessions_session_uq").on(t.sessionId), index("agent_sessions_user_idx").on(t.userId)],
);

export type AgentClickUsage = typeof agentClickUsage.$inferSelect;
export type LeadOpenLog = typeof leadOpenLogs.$inferSelect;
export type AgentActivityEvent = typeof agentActivityEvents.$inferSelect;
export type AgentSession = typeof agentSessions.$inferSelect;

/* ------------------------------------------------------------------ */
/* Companion-tooling tables (recreated app-managed equivalents so the  */
/* schema owns them; future pushes never drop them again).             */
/* If the companion tools ship exact migrations, re-apply those over   */
/* these definitions.                                                  */
/* ------------------------------------------------------------------ */

/** Who impersonated whom, when (mirrors the secure switch flow). */
export const impersonationLogs = pgTable("impersonation_logs", {
  id: serial("id").primaryKey(),
  adminId: uuid("admin_id"),
  targetUserId: uuid("target_user_id"),
  startedAt: timestamp("started_at", { withTimezone: true }).defaultNow().notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  userAgent: text("user_agent"),
});

/** Generic approval queue used by companion tooling. */
export const companionApprovals = pgTable(
  "approvals",
  {
    id: serial("id").primaryKey(),
    leadId: integer("lead_id"),
    kind: text("kind").notNull().default("GENERIC"),
    status: approvalStatusEnum("status").notNull().default("PENDING"),
    requestedBy: uuid("requested_by"),
    decidedBy: uuid("decided_by"),
    note: text("note"),
    // Requested-schema columns: 'Deals' | 'Payouts' | 'Corrections' | 'Lead Requests' | 'Replace Leads' | 'History Access'
    type: varchar("type", { length: 50 }),
    requesterId: text("requester_id"),
    details: text("details"),
    amount: numeric("amount", { precision: 12, scale: 2 }).default("0"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => [index("idx_approvals_type_status").on(t.type, t.status)],
);

/** Money ledger (commission / withdrawal / bonus / adjustment). */
export const transactions = pgTable("transactions", {
  id: serial("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  type: platformTransactionTypeEnum("type").notNull().default("ADJUSTMENT"),
  note: text("note"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

/** Extended profile attributes keyed to a user. */
export const profiles = pgTable(
  "profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().unique(),
    /** Unique, shareable profile slug (e.g. "agent-one-024823") → /profiles/<slug>. */
    profileSlug: text("profile_slug").unique(),
    bio: text("bio"),
    avatarUrl: text("avatar_url"),
    theme: text("theme").notNull().default("day"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),

    /* ---- org hierarchy (Agents & HR -> Org Hierarchy & Tree) ----
       Canonical org-level role: SUPER_ADMIN | ADMIN | MANAGER | TEAM_LEAD | HR | AGENT.
       `users.role` stays the app's coarse permission role (ADMIN/HR/MANAGER/AGENT),
       so the two never fight: profiles.role refines it. */
    role: text("role").default("AGENT"),
    /** the person this profile reports to (self-referencing user id) */
    reportsTo: uuid("reports_to"),

    /* ---- short display ID (replaces the raw UUID on the ID card) ---- */
    /** e.g. "AGS-1001". Admin-editable; globally unique when set. */
    customUserId: varchar("custom_user_id", { length: 32 }),

    /* ---- dual email system ---- */
    // users.email remains the PERSONAL / login email. Company email is
    // Admin-only: agents can see it but never edit it.
    companyEmail: text("company_email"),
    /** Which address the Digital ID Card shows: 'company' (default) | 'personal'. */
    idCardEmail: text("id_card_email").notNull().default("company"),

    /* ---- section locks (same mechanism as users.payout_locked) ----
       status vocabulary: Pending | Approved | Rejected | Reupload */
    contactLocked: boolean("contact_locked").notNull().default(false),
    contactStatus: text("contact_status").notNull().default("Pending"),
    contactLockedBy: uuid("contact_locked_by"),
    contactLockedAt: timestamp("contact_locked_at", { withTimezone: true }),

    // users.kyc_status stays the canonical KYC state (it is already read by the
    // whole app); only the LOCK flag lives here, so there is one source of truth.
    kycLocked: boolean("kyc_locked").notNull().default(false),
    kycLockedBy: uuid("kyc_locked_by"),
    kycLockedAt: timestamp("kyc_locked_at", { withTimezone: true }),

    qualificationLocked: boolean("qualification_locked").notNull().default(false),
    qualificationStatus: text("qualification_status").notNull().default("Pending"),
    /** Backblaze B2 object URL / secure proxy reference for the marksheet. */
    qualificationDocUrl: text("qualification_doc_url"),
    qualificationLockedBy: uuid("qualification_locked_by"),
    qualificationLockedAt: timestamp("qualification_locked_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("profiles_custom_user_id_uq").on(t.customUserId),
    index("idx_profiles_user").on(t.userId),
    index("profiles_reports_to_idx").on(t.reportsTo),
  ],
);

/**
 * User-visible profile activity log.
 *
 * One row per field-level change to a profile, whoever made it (agent or
 * management): timestamp, actor, field, old value and new value. Admins may edit
 * or delete entries HERE — but every such edit/delete is itself written to
 * `admin_audit_logs`, which nothing in the app ever updates or deletes.
 */
export const profileActivityLogs = pgTable(
  "profile_activity_logs",
  {
    id: serial("id").primaryKey(),
    /** whose profile this entry belongs to */
    userId: uuid("user_id").notNull(),
    actorId: uuid("actor_id"),
    actorName: text("actor_name"),
    actorRole: text("actor_role"),
    /** UPDATED | SUBMITTED | APPROVED | LOCKED | UNLOCKED | STATUS_CHANGED | LOG_EDITED | LOG_DELETED */
    action: text("action").notNull(),
    /** contact | kyc | qualification | payout | identity | account */
    section: text("section"),
    field: text("field"),
    oldValue: text("old_value"),
    newValue: text("new_value"),
    note: text("note"),
    /** set when an Admin has removed the entry from the user-visible log */
    hidden: boolean("hidden").notNull().default(false),
    editedByAdmin: boolean("edited_by_admin").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_profile_activity_user").on(t.userId), index("idx_profile_activity_created").on(t.createdAt)],
);

/**
 * Immutable admin audit trail.
 *
 * Every action taken from a staff account — profile edits, approvals, locks,
 * ID changes, and any edit/delete of a user's visible activity log — is recorded
 * here. There is deliberately NO update or delete path for this table anywhere
 * in the codebase, and no API route exposes one, so the trail cannot be trimmed
 * by the same admins it records.
 */
export const adminAuditLogs = pgTable(
  "admin_audit_logs",
  {
    id: serial("id").primaryKey(),
    adminId: uuid("admin_id").notNull(),
    adminName: text("admin_name"),
    adminRole: text("admin_role"),
    action: text("action").notNull(),
    /** user | profile_activity_log | settings | lead | ticket */
    targetType: text("target_type"),
    targetId: text("target_id"),
    detail: text("detail"),
    meta: jsonb("meta"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_admin_audit_admin").on(t.adminId), index("idx_admin_audit_created").on(t.createdAt), index("idx_admin_audit_target").on(t.targetType, t.targetId)],
);


/* ------------------------------------------------------------------ */
/* STRICT lead sheet — table `leads` (exactly these 18 columns)        */
/* ------------------------------------------------------------------ */
export const crmLeads = pgTable(
  "leads",
  {
    id: serial("id").primaryKey(),
    leadCode: varchar("lead_code", { length: 50 }).notNull().unique(),
    cityKeyword: text("city_keyword"),
    gmapLink: text("gmap_link"),
    title: text("title").notNull(),
    rating: numeric("rating", { precision: 3, scale: 2 }).default("0"),
    reviews: integer("reviews").default(0),
    nicheOrCategory: text("niche_or_category"),
    opensAt: text("opens_at"),
    mobileNo: text("mobile_no"),
    websiteStatus: text("website_status"),
    website: text("website"),
    statusService: text("status_service"),
    callStatus: text("call_status"),
    leadStatus: text("lead_status"),
    /** Auto-synced mirror of lead_status (spec: leads.pipeline_status). */
    pipelineStatus: text("pipeline_status"),
    poolStatus: text("pool_status").default("open"),
    researchStatus: text("research_status").default("FRESH"),
    returnedFromPipelineAt: timestamp("returned_from_pipeline_at", { withTimezone: true }),
    returnedBy: text("returned_by"),
    leadCloseAmount: numeric("lead_close_amount", { precision: 12, scale: 2 }),
    assignedAgentId: text("assigned_agent_id"),
    /** exact assignment timestamp, mirrored from pipeline_leads.assigned_at */
    assignedAt: timestamp("assigned_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [
    // Requested performance indexes (names match the requested SQL exactly)
    index("idx_leads_agent").on(t.assignedAgentId),
    index("idx_leads_niche").on(t.nicheOrCategory),
    index("idx_leads_status").on(t.leadStatus),
  ],
);

/**
 * Broadcast campaign header for the multi-date / drip scheduler.
 *
 * This table ALREADY EXISTED on the live project with this exact shape (name,
 * mode, audience_role, target_user_id, steps jsonb, status), so the Drizzle model
 * mirrors it rather than redefining it — the migration is additive only.
 *
 * One row per CAMPAIGN. `steps` holds the ordered slot list for display, while
 * each slot is ALSO written as a row in `broadcast_drip_steps` so individual
 * steps can be edited, paused, resumed or deleted and the dispatcher can process
 * them one at a time.
 */
export const broadcastSchedules = pgTable(
  "broadcast_schedules",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    /** scheduled (multi-date) | drip (onboarding offsets) | recurring (weekly) | single */
    mode: text("mode").notNull().default("scheduled"),
    audienceRole: text("audience_role").notNull().default("AGENT"),
    targetUserId: uuid("target_user_id"),
    /** ordered slot list: [{ stepIndex, title, body, runAt?, dayOffset?, weekdays?, timeOfDay, displayFormat?, imageUrl?, audioUrl?, videoUrl? }] */
    steps: jsonb("steps").notNull().default([]),
    displayFormat: text("display_format").notNull().default("TEXT"),
    imageUrl: text("image_url"),
    audioUrl: text("audio_url"),
    videoUrl: text("video_url"),
    /** active | paused | completed | cancelled */
    status: text("status").notNull().default("active"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_broadcast_schedules_status").on(t.status), index("idx_broadcast_schedules_mode").on(t.mode)],
);

/**
 * Multi-day drip / date-wise scheduled broadcast steps.
 *
 * ONE row per scheduled message. A single broadcast form can create a whole
 * campaign (many rows sharing `campaignId`), which is what makes the three
 * trigger modes possible without three separate tables:
 *
 *   ONBOARDING_DRIP   fires `dayOffset` days after each user's join date, per
 *                     user (targetUserId set on dispatch)
 *   SCHEDULED_DATES   fires once at the absolute `runAt` timestamp
 *   WEEKLY_RECURRING  fires every `weekdays` (ISO 1=Mon..7=Sun) at `timeOfDay`
 *   ONE_OFF           fires immediately / at runAt once
 *
 * The Admin "Drip & Scheduled Queue" reads this table; the cron endpoint
 * POST /api/cron/broadcast-dispatch promotes due steps into real `broadcasts`
 * rows and marks them SENT.
 */
export const broadcastDripSteps = pgTable(
  "broadcast_drip_steps",
  {
    id: serial("id").primaryKey(),
    campaignId: text("campaign_id").notNull(),
    campaignName: text("campaign_name").notNull(),
    mode: text("mode").notNull().default("ONE_OFF"),
    stepIndex: integer("step_index").notNull().default(1),
    /** days after the trigger (onboarding = the user's join date) */
    dayOffset: integer("day_offset").notNull().default(0),
    /** absolute fire time for SCHEDULED_DATES */
    runAt: timestamp("run_at", { withTimezone: true }),
    /** ISO weekday list for WEEKLY_RECURRING, e.g. "1,5" = Monday + Friday */
    weekdays: text("weekdays"),
    /** "HH:MM" 24h, used by recurring modes */
    timeOfDay: text("time_of_day").notNull().default("10:00"),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /* rich media carried per step so a drip can mix text, image, audio, video */
    displayFormat: text("display_format").notNull().default("TEXT"),
    imageUrl: text("image_url"),
    audioUrl: text("audio_url"),
    videoUrl: text("video_url"),
    audienceRole: text("audience_role").notNull().default("AGENT"),
    broadcastType: text("broadcast_type").notNull().default("dismissible_popup"),
    /** set once an onboarding step has been materialised for a specific user */
    targetUserId: uuid("target_user_id"),
    /** SCHEDULED | ACTIVE_DRIP | SENT | PAUSED | CANCELLED | FAILED */
    status: text("status").notNull().default("SCHEDULED"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** the broadcasts row created when this step fired */
    broadcastId: integer("broadcast_id"),
    lastError: text("last_error"),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("idx_drip_campaign").on(t.campaignId),
    index("idx_drip_status_run").on(t.status, t.runAt),
    index("idx_drip_mode").on(t.mode),
  ],
);

/**
 * Research / staging queue for the "Research and Assign to SYS" workflow.
 *
 * Mirrors the strict 18-column `leads` shape exactly so a researched row can be
 * promoted into `leads` field-for-field with no mapping layer, plus staging-only
 * metadata (research status, notes, who researched it, and the id it was
 * promoted to). Rows leave this table when they are sent to SYS.
 */
export const researchLeads = pgTable(
  "research_leads",
  {
    id: serial("id").primaryKey(),
    // nullable while staging — a unique code is minted on promotion
    leadCode: varchar("lead_code", { length: 50 }),
    cityKeyword: text("city_keyword"),
    gmapLink: text("gmap_link"),
    title: text("title").notNull(),
    rating: numeric("rating", { precision: 3, scale: 2 }).default("0"),
    reviews: integer("reviews").default(0),
    nicheOrCategory: text("niche_or_category"),
    opensAt: text("opens_at"),
    mobileNo: text("mobile_no"),
    normalizedPhone: text("normalized_phone"),
    websiteStatus: text("website_status"),
    website: text("website"),
    statusService: text("status_service"),
    callStatus: text("call_status"),
    leadStatus: text("lead_status"),
    leadCloseAmount: numeric("lead_close_amount", { precision: 12, scale: 2 }).default("0"),
    assignedAgentId: text("assigned_agent_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    /* ---- staging-only metadata ---- */
    /** FRESH | PENDING | RESEARCHED | RETURNED | RETURN_TO_RESEARCH_AND_ASSIGN_TO_SYS | VERIFIED | SENT */
    researchStatus: text("research_status").notNull().default("FRESH"),
    poolStatus: text("pool_status").default("pool"),
    returnedFromPipelineAt: timestamp("returned_from_pipeline_at", { withTimezone: true }),
    returnedBy: text("returned_by"),
    researchNotes: text("research_notes"),
    /** MANUAL | CSV | FIND_LEAD */
    source: text("source").notNull().default("MANUAL"),
    researchedBy: uuid("researched_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
    /** `leads.id` this row was promoted to — kept for traceability after removal */
    promotedLeadId: integer("promoted_lead_id"),
    promotedAt: timestamp("promoted_at", { withTimezone: true }),
  },
  (t) => [
    index("idx_research_status").on(t.researchStatus),
    index("idx_research_agent").on(t.assignedAgentId),
    index("idx_research_niche").on(t.nicheOrCategory),
    index("idx_research_updated").on(t.updatedAt),
  ],
);


/* ------------------------------------------------------------------ */
/* Roadmap (requests queue + published roadmap items)                  */
/* ------------------------------------------------------------------ */
export const roadmapRequests = pgTable(
  "roadmap_requests",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description"),
    category: text("category").notNull().default("Feature"),
    status: text("status").notNull().default("pending"), // pending | approved | rejected
    releaseDate: timestamp("release_date", { withTimezone: true }),
    attachments: jsonb("attachments").$type<Array<{ name: string; url: string; type?: string }>>().default([]),
    statusHistory: jsonb("status_history").$type<Array<{ from: string | null; to: string; by: string; byId?: string; at: string }>>().default([]),
    requestedBy: uuid("requested_by"),
    requestedByName: text("requested_by_name"),
    requestedByRole: text("requested_by_role"),
    reviewedBy: uuid("reviewed_by"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    promotedItemId: integer("promoted_item_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("roadmap_requests_status_idx").on(t.status), index("roadmap_requests_created_idx").on(t.createdAt)],
);

export const roadmapItems = pgTable(
  "roadmap_items",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description"),
    category: text("category").notNull().default("Feature"),
    status: text("status").notNull().default("planned"), // planned | under_development | completed
    isPublished: boolean("is_published").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    sourceRequestId: integer("source_request_id"),
    releaseDate: timestamp("release_date", { withTimezone: true }),
    attachments: jsonb("attachments").$type<Array<{ name: string; url: string; type?: string }>>().default([]),
    statusHistory: jsonb("status_history").$type<Array<{ from: string | null; to: string; by: string; byId?: string; at: string }>>().default([]),
    createdBy: uuid("created_by"),
    createdByName: text("created_by_name"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("roadmap_items_status_idx").on(t.status), index("roadmap_items_published_idx").on(t.isPublished)],
);

/* ------------------------------------------------------------------ */
/* SAP (rules & regulations, role-based policies, acknowledgements)    */
/* ------------------------------------------------------------------ */
export const sapPolicies = pgTable(
  "sap_policies",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    category: text("category").notNull().default("General"),
    content: text("content").notNull().default(""),
    contentBody: text("content_body").notNull().default(""),
    sections: jsonb("sections").$type<Array<{ heading: string; body: string }>>().default([]),
    documentUrl: text("document_url"),
    roleScope: text("role_scope").notNull().default("ALL"), // ALL | ADMIN | MANAGER | HR | AGENT
    isMandatory: boolean("is_mandatory").notNull().default(false),
    isPublished: boolean("is_published").notNull().default(true),
    status: text("status").notNull().default("published"), // draft | published
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by"),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("sap_policies_role_idx").on(t.roleScope), index("sap_policies_published_idx").on(t.isPublished)],
);

export const sapAcknowledgements = pgTable(
  "sap_acknowledgements",
  {
    id: serial("id").primaryKey(),
    policyId: integer("policy_id").notNull(),
    userId: uuid("user_id").notNull(),
    userName: text("user_name"),
    userRole: text("user_role"),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("sap_ack_uq").on(t.policyId, t.userId),
    index("sap_ack_policy_idx").on(t.policyId),
    index("sap_ack_user_idx").on(t.userId),
  ],
);


/**
 * Multi-database registry for the Admin Control Panel "Databases & Migrations"
 * studio. Each row is a saved connection profile (nickname + engine + URL /
 * env-key reference + optional token). Credentials are NEVER returned raw to
 * the browser — the API masks them.
 */
export const databaseConnections = pgTable(
  "database_connections",
  {
    id: serial("id").primaryKey(),
    nickname: text("nickname").notNull(),
    /** "supabase_postgres" | "turso_libsql" */
    engine: text("engine").notNull().default("supabase_postgres"),
    /** connection URL, OR an env-var name when envKey is set */
    url: text("url"),
    /** Turso auth token / service key (never exposed to the client) */
    authToken: text("auth_token"),
    /** name of an environment variable that holds the URL instead of `url` */
    envKey: text("env_key"),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_database_connections_engine").on(t.engine)],
);

/**
 * App version & release history (`/about` changelog + the sidebar version badge).
 * Managed from Admin Control Panel -> User Features -> App Version Manager.
 */
export const appVersions = pgTable(
  "app_versions",
  {
    id: serial("id").primaryKey(),
    versionNumber: text("version_number").notNull(),
    releaseTitle: text("release_title").notNull().default(""),
    /** major | minor | patch | hotfix */
    releaseType: text("release_type").notNull().default("minor"),
    releaseDate: timestamp("release_date", { withTimezone: true }).defaultNow().notNull(),
    summary: text("summary").notNull().default(""),
    /** [{ tag: "added"|"fixed"|"improved"|"security", text: "…" }] */
    changes: jsonb("changes").$type<Array<{ tag: string; text: string }>>().default([]).notNull(),
    /** draft | published */
    status: text("status").notNull().default("published"),
    createdBy: uuid("created_by"),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_app_versions_status").on(t.status), index("idx_app_versions_release_date").on(t.releaseDate)],
);

/**
 * Per-user notification preferences — the final layer of
 * "Global ON AND Role enabled AND User preference ON".
 * One row per user (unique user_id); `prefs` maps a matrix feature key to
 * the user's personal ON/OFF choice.
 */
export const userNotificationPreferences = pgTable(
  "user_notification_preferences",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").notNull(),
    prefs: jsonb("prefs").$type<Record<string, boolean>>().default({}).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("user_notification_prefs_user_uq").on(t.userId)],
);

/**
 * Read-only ("Disable Actions") rules for the Role & User-Based Read-Only Mode.
 * A rule targets either a ROLE or a single USER; while it is ACTIVE (or its
 * schedule window is open) every mutation for that target is rejected with a
 * structured 403 by the API and the UI disables all actions.
 */
export const actionRestrictions = pgTable(
  "action_restrictions",
  {
    id: serial("id").primaryKey(),
    /** ROLE | USER */
    scope: text("scope").notNull().default("ROLE"),
    /** matrix role key when scope = ROLE (MANAGER / HR / TEAM_LEAD / AGENT) */
    role: text("role"),
    /** target user when scope = USER */
    userId: uuid("user_id"),
    /** ACTIVE | SCHEDULED | COMPLETED */
    status: text("status").notNull().default("ACTIVE"),
    startAt: timestamp("start_at", { withTimezone: true }),
    endAt: timestamp("end_at", { withTimezone: true }),
    reason: text("reason").notNull().default(""),
    createdBy: uuid("created_by"),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_action_restrictions_status").on(t.status)],
);

/** Every disable / schedule / edit / complete action on the read-only rules. */
export const actionRestrictionEvents = pgTable(
  "action_restriction_events",
  {
    id: serial("id").primaryKey(),
    restrictionId: integer("restriction_id"),
    targetLabel: text("target_label").notNull().default(""),
    status: text("status").notNull().default("ACTIVE"),
    scheduleStart: timestamp("schedule_start", { withTimezone: true }),
    scheduleEnd: timestamp("schedule_end", { withTimezone: true }),
    reason: text("reason").notNull().default(""),
    changedBy: uuid("changed_by"),
    changedByName: text("changed_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_action_restriction_events_created").on(t.createdAt)],
);

/**
 * Management-only private notes & commands. Keyed by entity_type + entity_id
 * (ticket, approval, submission, profile, lead). NEVER returned to agents —
 * the API filters on the session role server-side.
 */
/**
 * Action History for the read-only ("Disable Actions") rules — every Created,
 * Activated, Scheduled, Edited and Deleted event. Admin can delete rows here.
 */
export const actionRestrictionHistory = pgTable(
  "action_restriction_history",
  {
    id: serial("id").primaryKey(),
    restrictionId: integer("restriction_id"),
    targetLabel: text("target_label").notNull().default(""),
    status: text("status").notNull().default("ACTIVE"),
    scheduleStart: timestamp("schedule_start", { withTimezone: true }),
    scheduleEnd: timestamp("schedule_end", { withTimezone: true }),
    reason: text("reason").notNull().default(""),
    changedBy: uuid("changed_by"),
    changedByName: text("changed_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_action_restriction_history_created").on(t.createdAt)],
);

/**
 * Ribbon Display — the full lifecycle manager behind
 * Announcement Management → Ribbon Display (parity with Banners & Popups).
 * One row per display: content, gradient colours, display mode, schedule,
 * role/device targeting and lifecycle status.
 */
export const ribbonDisplays = pgTable(
  "ribbon_displays",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull().default(""),
    message: text("message").notNull().default(""),
    /** dismissible | sticky_peek */
    mode: text("mode").notNull().default("dismissible"),
    /** scheduled | running | paused | completed */
    status: text("status").notNull().default("running"),
    /** immediate | range | multi_date | drip */
    scheduleMode: text("schedule_mode").notNull().default("immediate"),
    startAt: timestamp("start_at", { withTimezone: true }),
    endAt: timestamp("end_at", { withTimezone: true }),
    /** multi-date list: ["2026-01-05", …] */
    dates: jsonb("dates").$type<string[]>().default([]).notNull(),
    /** drip config: { weekdays: number[], interval: number, unit: "days"|"hours", oncePerSession: boolean } */
    drip: jsonb("drip").$type<Record<string, unknown>>().default({}).notNull(),
    /** role targeting: ["ALL"] or specific roles */
    roles: jsonb("roles").$type<string[]>().default(["ALL"]).notNull(),
    /** device targeting: ["all"] | mobile | tablet | laptop | desktop */
    devices: jsonb("devices").$type<string[]>().default(["all"]).notNull(),
    gradientId: text("gradient_id"),
    bgFrom: text("bg_from").notNull().default("#1d4ed8"),
    bgTo: text("bg_to").notNull().default("#4338ca"),
    textColor: text("text_color").notNull().default("#ffffff"),
    linkLabel: text("link_label").notNull().default(""),
    linkUrl: text("link_url").notNull().default(""),
    createdBy: uuid("created_by"),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_ribbon_displays_status").on(t.status), index("idx_ribbon_displays_created").on(t.createdAt)],
);

export const managementNotes = pgTable(
  "management_notes",
  {
    id: serial("id").primaryKey(),
    /** helpdesk | approval | submission | profile | lead */
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull().default(""),
    noteText: text("note_text").notNull().default(""),
    /** free-text command tag chosen by management (CALL_BACK, PRIORITY, HOLD, …) */
    commandType: text("command_type").notNull().default("NOTE"),
    createdBy: uuid("created_by"),
    createdByName: text("created_by_name"),
    createdByRole: text("created_by_role"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("idx_management_notes_entity").on(t.entityType, t.entityId)],
);

export const roadmapComments = pgTable(
  "roadmap_comments",
  {
    id: serial("id").primaryKey(),
    entityType: text("entity_type").notNull(), // request | item
    entityId: integer("entity_id").notNull(),
    userId: uuid("user_id"),
    userName: text("user_name"),
    userRole: text("user_role"),
    body: text("body").notNull().default(""),
    attachmentUrl: text("attachment_url"),
    attachmentName: text("attachment_name"),
    attachmentType: text("attachment_type"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("roadmap_comments_entity_idx").on(t.entityType, t.entityId)],
);
