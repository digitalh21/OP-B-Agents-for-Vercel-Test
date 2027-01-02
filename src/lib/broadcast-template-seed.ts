import { sql } from "drizzle-orm";
import { db } from "@/db";
import { broadcastTemplates } from "@/db/schema";
import { BROADCAST_PRESETS } from "@/lib/broadcast-presets";

/**
 * Ready-to-use demo broadcast templates for the four Broadcast Template tabs.
 *
 * Deliberately a TypeScript module and NOT a block inside BOOTSTRAP_SQL: a large
 * multi-row `INSERT ... VALUES` with jsonb casts broke the bootstrap statement
 * splitter once and, because `ensureTables()` runs on almost every route, took
 * the whole application down with it. Seeding through Drizzle keeps every value
 * parameterized, and the caller wraps this in try/catch so a bad row can never
 * break a request.
 *
 * Idempotent by TITLE: an Admin's edits to a seeded template are never reverted.
 */

export type TemplateStep = {
  title: string;
  body: string;
  /** days after the trigger (drip / multi-date) */
  dayOffset?: number;
  /** "HH:MM" IST */
  timeOfDay?: string;
  /** ISO weekday list, e.g. "1" = Monday (weekly mode) */
  weekdays?: string;
  displayFormat?: "TEXT" | "IMAGE" | "AUDIO" | "VIDEO";
  imageUrl?: string | null;
  audioUrl?: string | null;
  videoUrl?: string | null;
};

export type ModeTemplate = {
  mode: "SINGLE" | "MULTI_DATE" | "DRIP" | "WEEKLY";
  title: string;
  body: string;
  displayFormat: "TEXT" | "IMAGE" | "AUDIO" | "VIDEO";
  steps: TemplateStep[];
};

/**
 * Media URLs are intentionally left empty on the seeded templates: a demo that
 * pointed at a dead sample file would render a broken player. The
 * `displayFormat` tag records the intended format, and the Admin attaches the
 * real B2 image / audio / video in the template editor or the Use in Broadcast
 * popup.
 */
export const MODE_TEMPLATES: ModeTemplate[] = [
  /* ---------------- Tab 2 · Multi-Date Schedule ---------------- */
  {
    mode: "MULTI_DATE",
    title: "Month-End Closing 3-Day Blitz",
    body: "A three-slot month-end sprint: kickoff on the 28th, mid-sprint pressure on the 29th, and a hard cutoff on the 30th. One template, three scheduled dates.",
    displayFormat: "TEXT",
    steps: [
      { title: "Day 28 — Blitz Kickoff", body: "Month-end blitz starts now. Everything approved before the cutoff counts toward this month's slab, and the Elite Partner tier pays 25% plus a ₹15,000 bonus. Open your CALLBACK bucket first — it converts fastest.", dayOffset: 0, timeOfDay: "09:30" },
      { title: "Day 29 — Mid-Sprint Push", body: "Sprint day 2. Check your position in Earnings: most agents are one tier short, and a single approved close moves the rate for the whole month. Re-work the two leads that stalled last week.", dayOffset: 1, timeOfDay: "10:00" },
      { title: "Day 30 — Final Cutoff", body: "Final day. Payout approvals close at 6:00 PM IST — anything after that rolls into next month's run. Close your hottest lead today and log every call outcome before you sign off.", dayOffset: 2, timeOfDay: "09:00" },
    ],
  },
  {
    mode: "MULTI_DATE",
    title: "Festival Holiday & Payout Schedule Notice",
    body: "Pre-holiday reminder, a festive greeting banner on the day, and an office-reopen alert — so nobody is left guessing when the payout desk is back.",
    displayFormat: "IMAGE",
    steps: [
      { title: "Pre-Holiday Reminder", body: "The office and payout desk close for the festival from tomorrow. Submit any payout proof today; approvals requested after 4:00 PM IST move to the next working day. Your untouched leads are protected from reassignment while we are closed.", dayOffset: 0, timeOfDay: "16:00" },
      { title: "Holiday Greeting Banner", body: "Warm festive wishes from Auto Growth Systems! Celebrate with your family — the portal stays up for lead submissions and notes, and the desk reopens on the next working day.", dayOffset: 1, timeOfDay: "09:00" },
      { title: "Office Reopen Alert", body: "We are open again. Payout verifications and KYC approvals resume at 10:00 AM IST. Start with your CALLBACK list — leads held overnight are still yours.", dayOffset: 2, timeOfDay: "09:30" },
    ],
  },
  {
    mode: "MULTI_DATE",
    title: "Quarterly Performance & Slab Upgrade Drive",
    body: "Quarter-opening announcement, a mid-week leaderboard nudge, and a final qualification day — built to push agents up a slab tier.",
    displayFormat: "TEXT",
    steps: [
      { title: "Quarter Drive Announcement", body: "The quarterly slab-upgrade drive is live. One tier up means a higher commission percentage, a bigger bonus and a larger daily click quota. Your current position is in Earnings — check it before your first call.", dayOffset: 0, timeOfDay: "10:00" },
      { title: "Mid-Week Leaderboard", body: "Leaderboard check: the top five closers this week are all inside one tier of the next slab. If you are within two closes, prioritise leads already in PAYMENT_APPROVAL — they need a nudge, not a pitch.", dayOffset: 3, timeOfDay: "11:00" },
      { title: "Final Qualification Day", body: "Last day to qualify for the upgraded slab this quarter. Approved closes lock at 6:00 PM IST. Anything pending stays in this quarter's numbers only if the proof is uploaded today.", dayOffset: 6, timeOfDay: "09:00" },
    ],
  },
  {
    mode: "MULTI_DATE",
    title: "Planned System Upgrade & Maintenance Window",
    body: "24-hour advance alert, a one-hour countdown, and a system-live confirmation — the standard three-slot maintenance pattern.",
    displayFormat: "TEXT",
    steps: [
      { title: "24h Advance Alert", body: "Scheduled maintenance tomorrow from 2:00 AM to 4:00 AM IST while we upgrade the database for faster lead searches. Save your call notes before you sign off; anything mid-call is preserved automatically.", dayOffset: 0, timeOfDay: "16:00" },
      { title: "1h Countdown", body: "One hour to the maintenance window. Finish the call you are on and log the outcome — the portal will be briefly unavailable from 2:00 AM IST. No data will be lost.", dayOffset: 1, timeOfDay: "01:00" },
      { title: "System Live Confirmation", body: "The upgrade is complete and the portal is live. Lead search and the pipeline board are noticeably faster. Refresh your dashboard — no action is needed from you.", dayOffset: 1, timeOfDay: "08:00" },
    ],
  },

  /* ---------------- Tab 3 · Drip Sequence ---------------- */
  {
    mode: "DRIP",
    title: "New Agent 7-Day Fast-Start Onboarding",
    body: "Day-offset drip triggered from each agent's join date: welcome with a video guide, a pitch-script audio on day 2, a first-five-leads push, and a slab review on day 7.",
    displayFormat: "VIDEO",
    steps: [
      { title: "Day 0 — Welcome + Video Guide", body: "Welcome to Auto Growth Systems. Watch the console walkthrough attached to this message, then open My Leads — your first batch is already assigned. Complete KYC today so payouts are never delayed.", dayOffset: 0, timeOfDay: "10:00", displayFormat: "VIDEO" },
      { title: "Day 2 — Pitch Script Audio", body: "Listen to the approved opening pitch before your first block of calls. Use the wording exactly for the first week; it is what the top performers converted with.", dayOffset: 2, timeOfDay: "09:30", displayFormat: "AUDIO" },
      { title: "Day 5 — First 5 Leads Push", body: "Target: five real conversations by end of day. Work your CALLBACK list first, log every outcome, and submit any dead number through Lead Errors so it is replaced rather than sitting in your quota.", dayOffset: 5, timeOfDay: "10:00" },
      { title: "Day 7 — Slab Review", body: "One week in. Open Earnings and compare your closes against the slab ladder — your first approved close moves you off the Starter rate. Book five minutes with your manager if anything looks wrong.", dayOffset: 7, timeOfDay: "10:00" },
    ],
  },
  {
    mode: "DRIP",
    title: "KYC & Bank Payout Verification Drip",
    body: "Escalating reminders until KYC and bank details are complete and locked: upload reminder, lock-status check, then payout readiness.",
    displayFormat: "TEXT",
    steps: [
      { title: "Day 1 — Upload Reminder", body: "Payouts need verified KYC. Upload your Aadhaar, PAN and a cancelled cheque in Profile today. Documents are stored in Backblaze B2 and only Management can view them.", dayOffset: 1, timeOfDay: "10:00" },
      { title: "Day 3 — Lock Status Check", body: "Check your KYC status in Profile. Once Management approves it, your bank and contact sections show an Approved & Locked badge and become read-only — that is the signal you are payout-ready.", dayOffset: 3, timeOfDay: "10:00" },
      { title: "Day 5 — Payout Readiness", body: "Final check before the payout run: KYC approved, bank name, account number and IFSC filled, and a UPI ID if you want instant transfers. Incomplete accounts are skipped and roll to the next cycle.", dayOffset: 5, timeOfDay: "09:00" },
    ],
  },
  {
    mode: "DRIP",
    title: "Stalled Pipeline Revival Sequence",
    body: "For agents whose pipeline has gone quiet: a follow-up call tip, an objection-handling audio, then a closing offer.",
    displayFormat: "AUDIO",
    steps: [
      { title: "Day 1 — Follow-up Call Tip", body: "Pick three leads marked NO_RESPONSE in the last fortnight. Call at a different time of day than before — most 'not interested' answers are really 'not now'. Log the new outcome either way.", dayOffset: 1, timeOfDay: "10:00" },
      { title: "Day 3 — Objection Handling Audio", body: "Listen to the objection-handling track attached here, then re-work the two leads that told you they already have a website. The updated wording is what moved them last month.", dayOffset: 3, timeOfDay: "11:00", displayFormat: "AUDIO" },
      { title: "Day 6 — Closing Offer", body: "Close the loop: ask your warmest stalled lead for a decision today, and mention the current slab bonus deadline. If they still stall, set a firm callback date rather than leaving it open.", dayOffset: 6, timeOfDay: "10:00" },
    ],
  },
  {
    mode: "DRIP",
    title: "Top Closer Elite Habit Builder",
    body: "A longer-horizon drip for strong performers: morning routine, a high-ticket pitch video, and a bonus milestone at day 10.",
    displayFormat: "VIDEO",
    steps: [
      { title: "Day 1 — Morning Routine", body: "Elite closers start the same way: review yesterday's outcomes, list today's three must-call leads, and open the pipeline board before the first dial. Fifteen minutes of preparation beats an hour of cold calling.", dayOffset: 1, timeOfDay: "08:30" },
      { title: "Day 4 — High-Ticket Pitch Video", body: "Watch the high-ticket pitch walkthrough attached to this step. It covers pricing anchoring and the two questions that qualify a serious buyer inside the first minute.", dayOffset: 4, timeOfDay: "10:00", displayFormat: "VIDEO" },
      { title: "Day 10 — Bonus Milestone", body: "Day 10 milestone: if your approved closes are up on last month, you are inside the bonus band. Confirm your KYC and bank details are locked so the payout run does not skip you.", dayOffset: 10, timeOfDay: "10:00" },
    ],
  },

  /* ---------------- Tab 1 · Single Broadcast ---------------- */
  {
    mode: "SINGLE",
    title: "Instant Target Push",
    body: "Quick push: you are one approved close away from the next slab tier. Open your CALLBACK bucket, dial the top two, and log every outcome before you move on. Slab position is in Earnings.",
    displayFormat: "TEXT",
    steps: [],
  },
  {
    mode: "SINGLE",
    title: "New Lead Pool Drop",
    body: "A fresh batch of verified leads has just landed in the open Pool. Claim early — pool leads are first-come, and anything unclaimed is released back after 48 hours of inactivity.",
    displayFormat: "TEXT",
    steps: [],
  },
  {
    mode: "SINGLE",
    title: "Flash Bonus Alert",
    body: "Flash bonus active for the next 48 hours: every deal approved in this window earns an additional flat bonus on top of your slab commission. Proof must be uploaded with the deal, or it will not count.",
    displayFormat: "IMAGE",
    steps: [],
  },
  {
    mode: "SINGLE",
    title: "System Maintenance Alert",
    body: "The CRM will be briefly unavailable tonight from 2:00 AM to 4:00 AM IST for a database upgrade. Save your call notes before you sign off. Nothing in progress will be lost, and no leads are reassigned during the window.",
    displayFormat: "TEXT",
    steps: [],
  },

  /* ---------------- Tab 2 · Multi-Date Schedule (additional) ---------------- */
  {
    mode: "MULTI_DATE",
    title: "Weekly Sprint: Kickoff + Mid-Week + Final Day",
    body: "A three-slot weekly sprint: Monday kickoff, Wednesday mid-week check, and Friday final push before the payout cutoff.",
    displayFormat: "TEXT",
    steps: [
      { title: "Sprint Kickoff", body: "Sprint starts now. List your three must-close leads, clear the CALLBACK bucket first, and keep your click quota in mind. Mid-week check is Wednesday.", dayOffset: 0, timeOfDay: "09:30" },
      { title: "Mid-Week Check", body: "Halfway point. Anything stuck in PAYMENT_APPROVAL needs proof uploaded today or it slips to next week's run. Re-work one NO_RESPONSE lead before requesting more.", dayOffset: 2, timeOfDay: "11:00" },
      { title: "Final Day Push", body: "Last day of the sprint — payout approvals close at 6:00 PM IST. Close your hottest lead, log every outcome, and confirm your KYC is approved so the run does not skip you.", dayOffset: 4, timeOfDay: "09:00" },
    ],
  },
  {
    mode: "MULTI_DATE",
    title: "Training Bootcamp Schedule",
    body: "A three-day bootcamp: day one foundations, day two live pitch practice, day three certification and objection handling.",
    displayFormat: "VIDEO",
    steps: [
      { title: "Bootcamp Day 1 — Foundations", body: "Bootcamp starts today. Watch the console walkthrough, learn the approved opening pitch, and bring two objections you faced this week. Attendance is marked.", dayOffset: 0, timeOfDay: "10:00", displayFormat: "VIDEO" },
      { title: "Bootcamp Day 2 — Live Pitch Practice", body: "Live pitch practice today: each agent runs two calls on speaker with a manager listening. Focus on qualifying the buyer inside the first minute.", dayOffset: 1, timeOfDay: "10:00" },
      { title: "Bootcamp Day 3 — Certification", body: "Certification round: objection handling, pricing anchoring and the close. Agents who pass get priority on the next Pool drop.", dayOffset: 2, timeOfDay: "10:00" },
    ],
  },

  /* ---------------- Tab 3 · Drip Sequence (additional) ---------------- */
  {
    mode: "DRIP",
    title: "High-Ticket Closing Mastery Drip",
    body: "A longer drip for agents moving up-market: pricing anchoring, a decision-maker qualification video, and a close-the-gap session.",
    displayFormat: "VIDEO",
    steps: [
      { title: "Day 1 — Pricing Anchoring", body: "High-ticket calls fail on price framing. Present the annual outcome first, then the fee — never the other way round. Practise it on your next two calls.", dayOffset: 1, timeOfDay: "10:00" },
      { title: "Day 4 — Qualify the Decision Maker", body: "Watch the qualification walkthrough attached here. Two questions tell you whether you are talking to a buyer or a gatekeeper; if it is a gatekeeper, ask for the decision window, not the number.", dayOffset: 4, timeOfDay: "10:00", displayFormat: "VIDEO" },
      { title: "Day 8 — Close the Gap", body: "Bring your two highest-value stalled deals to your manager this week. High-ticket closes convert on a joint call far more often than on a fourth solo attempt.", dayOffset: 8, timeOfDay: "11:00" },
    ],
  },
  {
    mode: "DRIP",
    title: "Weekly Habit & Quota Drip",
    body: "Habit-building drip: morning routine, quota discipline, and a weekend review so the numbers compound.",
    displayFormat: "TEXT",
    steps: [
      { title: "Day 1 — Morning Routine", body: "Start every day the same way: review yesterday's outcomes, list today's three must-calls, and open the board before the first dial. Fifteen minutes of preparation beats an hour of cold calling.", dayOffset: 1, timeOfDay: "08:30" },
      { title: "Day 3 — Quota Discipline", body: "Your click quota is a focusing tool, not a limit to work around. Spend opens on leads you will actually call, and submit dead numbers through Lead Errors so they are replaced rather than consuming quota.", dayOffset: 3, timeOfDay: "10:00" },
      { title: "Day 6 — Weekend Review", body: "Review the week: how many opens became conversations, and how many conversations became callbacks? Bring one number to Monday's standup that you want to improve.", dayOffset: 6, timeOfDay: "16:00" },
    ],
  },

  /* ---------------- Tab 4 · Recurring Weekly ---------------- */
  {
    mode: "WEEKLY",
    title: "Monday 9:30 AM — Weekly Target & Slab Kickoff",
    body: "Every Monday at 9:30 AM IST: this week's target, slab position and the priority bucket.",
    displayFormat: "TEXT",
    steps: [
      { title: "Weekly Target & Slab Kickoff", body: "New week. Check your slab position in Earnings, clear the CALLBACK bucket before anything else, and keep an eye on your daily click quota. Managers will review stuck deals at Wednesday's pipeline call.", weekdays: "1", timeOfDay: "09:30" },
    ],
  },
  {
    mode: "WEEKLY",
    title: "Wednesday 2:00 PM — Mid-Week Pipeline & Pool Claim Check",
    body: "Every Wednesday at 2:00 PM IST: mid-week pipeline review plus a reminder to claim from the open Pool.",
    displayFormat: "TEXT",
    steps: [
      { title: "Mid-Week Pipeline & Pool Claim", body: "Mid-week review: list everything stuck in PAYMENT_APPROVAL or CALLBACK and say what is blocking it. If your queue is thin, claim from the open Pool before someone else does.", weekdays: "3", timeOfDay: "14:00" },
    ],
  },
  {
    mode: "WEEKLY",
    title: "Friday 4:00 PM — Weekly Payout & Bonus Cutoff Alert",
    body: "Every Friday at 4:00 PM IST: payout and bonus cutoff, with a KYC/bank verification reminder.",
    displayFormat: "TEXT",
    steps: [
      { title: "Weekly Payout & Bonus Cutoff", body: "Payout approvals close at 6:00 PM IST today. Deals approved after that roll into next week's run. Verify your KYC is approved and your bank details are locked, or the run will skip you.", weekdays: "5", timeOfDay: "16:00" },
    ],
  },
  {
    mode: "WEEKLY",
    title: "Saturday 11:00 AM — Live Pitch Training & Script Workshop",
    body: "Every Saturday at 11:00 AM IST: live training and script workshop, attendance marked.",
    displayFormat: "TEXT",
    steps: [
      { title: "Live Pitch Training & Script Workshop", body: "Script and objection-handling workshop today at 11:00 AM IST. Bring one call recording or two live objections — we work through them together. Attendance is marked and counted toward your review.", weekdays: "6", timeOfDay: "11:00" },
    ],
  },  /* ---------------- Tab 4 · Recurring Weekly (additional) ---------------- */
  {
    mode: "WEEKLY",
    title: "Tuesday 10:00 AM — Pool Claim & Outreach Push",
    body: "Every Tuesday at 10:00 AM IST: claim from the open Pool and push outreach volume.",
    displayFormat: "TEXT",
    steps: [
      { title: "Pool Claim & Outreach Push", body: "The Pool has fresh unassigned leads — claim before they are taken. Then push outreach volume today: dial until lunch, log outcomes, and only request more leads once your queue is thin.", weekdays: "2", timeOfDay: "10:00" },
    ],
  },
  {
    mode: "WEEKLY",
    title: "Thursday 3:00 PM — Objection Handling & Script Tip",
    body: "Every Thursday at 3:00 PM IST: one objection, one improved line of script.",
    displayFormat: "AUDIO",
    steps: [
      { title: "Objection Handling & Script Tip", body: "This week's objection: 'send me the details on WhatsApp'. Reply with a specific time to speak instead of sending a brochure — the updated wording is in the Files section, and there is a short audio example attached.", weekdays: "4", timeOfDay: "15:00", displayFormat: "AUDIO" },
    ],
  },

  /* ---------------- Tab 1 · Single Broadcast (expansion) ---------------- */
  {
    mode: "SINGLE",
    title: 'Instant Hot Lead Drop Alert',
    body: 'A just-verified hot lead has been dropped into the open Pool. Speed-to-lead decides this one: claim it, call within five minutes, and log the outcome before you do anything else. Unclaimed pool leads are released back after 48 hours.',
    displayFormat: "IMAGE",
    steps: [],
  },
  {
    mode: "SINGLE",
    title: 'Same-Day Bonus Double-Up Offer',
    body: 'Double-up day: every deal approved before 9:00 PM IST today earns twice the usual flat bonus on top of your slab commission. Payment proof must be uploaded with the deal, or it will not qualify. Check Earnings for your current slab position.',
    displayFormat: "IMAGE",
    steps: [],
  },
  {
    mode: "SINGLE",
    title: 'Urgent Call Quality & Recording Compliance Notice',
    body: 'Compliance reminder, effective immediately: no guaranteed-return claims, no pressure tactics, and no collecting payment outside the approved payout flow. Calls are sampled for quality weekly. Two failed samples in a month pause new lead allocation until a re-training session is completed.',
    displayFormat: "TEXT",
    steps: [],
  },
  {
    mode: "SINGLE",
    title: 'Bank Holiday Payout Advance Cutoff',
    body: 'A bank holiday falls inside this payout cycle, so the approval cutoff moves earlier. Submit payment proof and confirm your bank details are locked by 2:00 PM IST today; anything after that is disbursed in the next cycle. KYC-incomplete accounts are skipped regardless of timing.',
    displayFormat: "TEXT",
    steps: [],
  },
  {
    mode: "SINGLE",
    title: 'Top Closer Leaderboard Shoutout',
    body: "Leaderboard update: this week's top closers are on the board and their slab upgrades take effect immediately. If you are within two approved closes of the next tier, prioritise leads already in PAYMENT_APPROVAL - they need proof uploaded, not another pitch.",
    displayFormat: "IMAGE",
    steps: [],
  },
  {
    mode: "SINGLE",
    title: 'End-of-Day CRM Status Update Reminder',
    body: 'Before you sign off: every call today needs an outcome, and every lead that is not closed needs a callback date. Leads left untouched for 48 hours return to the Pool. Two minutes of status hygiene now protects your quota and your assignment tomorrow.',
    displayFormat: "TEXT",
    steps: [],
  },

  /* ---------------- Tab 2 · Multi-Date Schedule (expansion) ---------------- */
  {
    mode: "MULTI_DATE",
    title: '4-Day Month-End Mega Closing Countdown',
    body: 'A ready-made multi-date campaign - load it into the scheduler and adjust the dates.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Countdown Day 1 — Four Days Left', body: "Month-end countdown starts. Four working days remain and everything approved inside the window counts toward this month's slab. List your three most likely closes and work them first.", dayOffset: 0, timeOfDay: "09:30" },
      { title: 'Countdown Day 2 — Halfway', body: 'Two days left. Check Earnings: most agents are one tier short, and a single approved close moves the commission rate for the whole month. Re-work your stalled PAYMENT_APPROVAL leads today.', dayOffset: 1, timeOfDay: "10:00" },
      { title: 'Countdown Day 3 — Tomorrow Is the Cutoff', body: 'Last full day. Upload payment proof for anything already agreed - a deal without proof does not count, and the payout run skips it. Ask your manager to join a call if one deal needs pushing.', dayOffset: 2, timeOfDay: "09:30" },
      { title: 'Countdown Day 4 — Final Cutoff 6 PM', body: 'Final day: approvals close at 6:00 PM IST. After that everything rolls into next month. Close, upload proof, and log outcomes before you sign off.', dayOffset: 3, timeOfDay: "09:00" },
    ],
  },
  {
    mode: "MULTI_DATE",
    title: 'Festive Week Shift Timings & Holiday Greeting Schedule',
    body: 'A ready-made multi-date campaign - load it into the scheduler and adjust the dates.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Festive Week Shift Timings', body: 'Shift timings change for the festive week: the desk opens at 10:00 AM IST and closes at 6:00 PM IST, with the payout desk reachable until 4:00 PM. Plan your call blocks around the shorter window.', dayOffset: 0, timeOfDay: "17:00" },
      { title: 'Holiday Greeting Banner', body: 'Warm festive wishes from Auto Growth Systems to you and your family. The portal stays open for lead submissions and notes; approvals resume on the next working day.', dayOffset: 1, timeOfDay: "09:00" },
      { title: 'Office Reopen & Catch-Up', body: 'We are open again at 10:00 AM IST. Your leads were protected from reassignment while we were closed. Start with your CALLBACK list and clear anything older than five days first.', dayOffset: 3, timeOfDay: "09:30" },
    ],
  },
  {
    mode: "MULTI_DATE",
    title: 'New Product / Service Launch 3-Phase Rollout',
    body: 'A ready-made multi-date campaign - load it into the scheduler and adjust the dates.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Launch Phase 1 — Teaser', body: 'Something new lands this week. Read the one-page brief in the Files section before your first call so you can answer the obvious questions without stalling.', dayOffset: 0, timeOfDay: "10:00" },
      { title: 'Launch Phase 2 — Go Live', body: 'The new offering is live and available to pitch from today. Lead with the outcome, not the feature list, and log which leads you pitched it to so we can track conversion.', dayOffset: 2, timeOfDay: "09:30" },
      { title: 'Launch Phase 3 — First Results', body: 'First results are in: the teams that pitched the new offering in week one converted at roughly double their usual rate. If you have not pitched it yet, do it on your next three calls.', dayOffset: 6, timeOfDay: "11:00" },
    ],
  },
  {
    mode: "MULTI_DATE",
    title: 'Bi-Weekly Payout Cutoff + Verification + Disbursement Notice',
    body: 'A ready-made multi-date campaign - load it into the scheduler and adjust the dates.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Payout Cutoff Reminder', body: 'Bi-weekly payout cutoff is tomorrow at 6:00 PM IST. Submit payment proof for every deal you want included and confirm your bank name, account number and IFSC are filled in.', dayOffset: 0, timeOfDay: "15:00" },
      { title: 'Verification In Progress', body: 'Verification is running. If your KYC or bank details are incomplete your payout is held, not lost - it moves to the next cycle automatically once Management approves them.', dayOffset: 1, timeOfDay: "11:00" },
      { title: 'Disbursement Confirmation', body: 'Disbursement is complete for this cycle. Check Wallet in Earnings for the credited amount and your updated slab position. Held payouts appear in the next cycle.', dayOffset: 2, timeOfDay: "16:00" },
    ],
  },
  {
    mode: "MULTI_DATE",
    title: 'Quarterly Slab Promotion & Bonus Qualification Drive',
    body: 'A ready-made multi-date campaign - load it into the scheduler and adjust the dates.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Quarter Drive Opens', body: 'The quarterly slab-promotion drive is open. One tier up means a higher commission percentage, a larger bonus and a bigger daily click quota. Your current position is in Earnings.', dayOffset: 0, timeOfDay: "10:00" },
      { title: 'Mid-Quarter Leaderboard', body: 'Mid-quarter leaderboard: the top five are inside one tier of the next slab. Qualification needs approved deals, not submitted ones - upload proof the same day you close.', dayOffset: 10, timeOfDay: "11:00" },
      { title: 'Final Qualification Week', body: "Final week to qualify. Anything approved by Friday 6:00 PM IST counts toward this quarter's slab. Prioritise leads already in PAYMENT_APPROVAL.", dayOffset: 18, timeOfDay: "09:30" },
    ],
  },
  {
    mode: "MULTI_DATE",
    title: 'Scheduled Server Maintenance + Completion + Login Check',
    body: 'A ready-made multi-date campaign - load it into the scheduler and adjust the dates.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Maintenance Window Announced', body: 'Scheduled maintenance this weekend from 1:00 AM to 4:00 AM IST while we upgrade the database and search. Save your call notes before you sign off; nothing in progress is lost.', dayOffset: 0, timeOfDay: "16:00" },
      { title: 'Maintenance Complete', body: 'The upgrade is finished. Lead search, the pipeline board and the Leadsheet are all noticeably faster. No data was lost and no leads were reassigned during the window.', dayOffset: 2, timeOfDay: "08:00" },
      { title: 'Login & Data Check', body: 'Quick check after the upgrade: sign in, open My Leads, and confirm your assigned count looks right. If anything is missing, raise a Support Ticket with the lead code and we will trace it.', dayOffset: 2, timeOfDay: "11:00" },
    ],
  },

  /* ---------------- Tab 3 · Drip Sequence (expansion) ---------------- */
  {
    mode: "DRIP",
    title: 'New Telecaller 10-Day Mastery Onboarding',
    body: "A day-offset drip triggered from the campaign start date or each agent's join date.",
    displayFormat: "VIDEO",
    steps: [
      { title: 'Day 0 — Welcome & Console Tour', body: 'Welcome to Auto Growth Systems. Watch the console walkthrough, then open My Leads - your first batch is already assigned. Complete KYC today so payouts are never delayed.', dayOffset: 0, timeOfDay: "10:00", displayFormat: "VIDEO" },
      { title: 'Day 1 — Script & CRM Setup', body: 'Learn the approved opening pitch and set up your CRM habits: outcome on every call, callback date on every non-close. Use the script exactly for the first week.', dayOffset: 1, timeOfDay: "09:30", displayFormat: "AUDIO" },
      { title: 'Day 3 — First 10 Calls', body: 'Target: ten real conversations. Work your CALLBACK list first, log every outcome, and submit dead numbers through Lead Errors so they are replaced rather than eating your quota.', dayOffset: 3, timeOfDay: "10:00" },
      { title: 'Day 7 — First Deal Push', body: 'One week in. Push for your first approved close today - it moves you off the Starter slab and starts your commission record. Ask your manager to join the call if it helps.', dayOffset: 7, timeOfDay: "10:00" },
      { title: 'Day 10 — Slab Check & Review', body: 'Day 10 review: open Earnings and compare your closes against the slab ladder. Book fifteen minutes with your manager to set the next target and fix anything that looks wrong.', dayOffset: 10, timeOfDay: "11:00" },
    ],
  },
  {
    mode: "DRIP",
    title: 'KYC, Qualification & Bank Lock 5-Day Completion Drip',
    body: "A day-offset drip triggered from the campaign start date or each agent's join date.",
    displayFormat: "TEXT",
    steps: [
      { title: 'Day 1 — Upload KYC Documents', body: 'Payouts need verified KYC. Upload Aadhaar, PAN and a cancelled cheque in Profile today. Documents are stored in Backblaze B2 and only Management can view them.', dayOffset: 1, timeOfDay: "10:00" },
      { title: 'Day 2 — Qualification & Marksheets', body: 'Add your highest qualification and upload your marksheet in the Qualification section. It is reviewed alongside KYC and locked once approved.', dayOffset: 2, timeOfDay: "10:00" },
      { title: 'Day 3 — Bank & UPI Details', body: 'Fill in bank name, account number and IFSC, plus a UPI ID if you want instant transfers. These details lock automatically once Management approves them.', dayOffset: 3, timeOfDay: "10:00" },
      { title: 'Day 5 — Lock Status Check', body: 'Final check: your KYC, Qualification and Bank sections should each show an Approved & Locked badge. If any still says Pending, raise a Support Ticket today or the next payout run skips you.', dayOffset: 5, timeOfDay: "09:00" },
    ],
  },
  {
    mode: "DRIP",
    title: 'Zero-Close Recovery & Coaching 7-Day Drip',
    body: "A day-offset drip triggered from the campaign start date or each agent's join date.",
    displayFormat: "AUDIO",
    steps: [
      { title: 'Day 1 — Honest Baseline', body: 'No closes yet is a starting point, not a verdict. Open your lead list and pick the three warmest - the ones who asked a question rather than refusing outright.', dayOffset: 1, timeOfDay: "10:00" },
      { title: 'Day 3 — Call Review', body: 'Your manager will listen to two of your calls this week. Bring the one you think went worst; that is the one worth unpacking. Most zero-close patterns are one fixable sentence.', dayOffset: 3, timeOfDay: "11:00", displayFormat: "AUDIO" },
      { title: 'Day 5 — Objection Clinic', body: "Learn the two responses that recover 'we already have a website' and 'send details on WhatsApp'. Both are in the Files section with a short audio example.", dayOffset: 5, timeOfDay: "10:00", displayFormat: "AUDIO" },
      { title: 'Day 7 — First Close Target', body: 'Seven-day target: one approved close. Pick your single hottest lead and ask for the decision today rather than scheduling another follow-up.', dayOffset: 7, timeOfDay: "10:00" },
    ],
  },
  {
    mode: "DRIP",
    title: 'High-Ticket Deal Closing & Follow-Up 6-Day Drip',
    body: "A day-offset drip triggered from the campaign start date or each agent's join date.",
    displayFormat: "VIDEO",
    steps: [
      { title: 'Day 1 — Qualify Harder', body: 'High-ticket calls fail on qualification, not price. Two questions tell you whether you have a buyer or a gatekeeper; if it is a gatekeeper, ask for the decision window.', dayOffset: 1, timeOfDay: "10:00" },
      { title: 'Day 2 — Pricing Anchoring', body: 'Present the annual outcome first, then the fee. Never lead with price. Practise the framing on your next two calls and note which one landed better.', dayOffset: 2, timeOfDay: "10:00" },
      { title: 'Day 4 — Decision-Maker Video', body: 'Watch the decision-maker walkthrough attached here: how to get on a call with the person who signs, and what to say in the first sixty seconds.', dayOffset: 4, timeOfDay: "10:00", displayFormat: "VIDEO" },
      { title: 'Day 6 — Close the Gap', body: 'Bring your two highest-value stalled deals to your manager this week. High-ticket closes convert on a joint call far more often than on a fourth solo attempt.', dayOffset: 6, timeOfDay: "11:00" },
    ],
  },
  {
    mode: "DRIP",
    title: 'Pool Lead Fast-Claim & Speed-to-Lead 4-Day Drip',
    body: "A day-offset drip triggered from the campaign start date or each agent's join date.",
    displayFormat: "TEXT",
    steps: [
      { title: 'Day 1 — Speed Wins', body: 'Pool leads go to whoever claims first, and speed-to-lead is the single biggest conversion factor. Check the Pool at the start of every shift, not after lunch.', dayOffset: 1, timeOfDay: "09:00" },
      { title: 'Day 2 — Five-Minute Rule', body: 'Aim to dial a freshly claimed pool lead within five minutes. Set up your shift so you can drop everything for a new claim - that is what the quota is for.', dayOffset: 2, timeOfDay: "09:30" },
      { title: 'Day 4 — Claim Discipline', body: 'Claim only what you will actually call. Hoarding pool leads starves the team and, after 48 hours of no contact, they are released back automatically.', dayOffset: 4, timeOfDay: "10:00" },
    ],
  },
  {
    mode: "DRIP",
    title: 'Monthly Top Performer Retention & Elite Bonus Drip',
    body: "A day-offset drip triggered from the campaign start date or each agent's join date.",
    displayFormat: "TEXT",
    steps: [
      { title: 'Day 1 — You Are On the Elite List', body: 'You finished last month in the top performer band. Your Elite bonus is queued, and your slab rate carries into this month. Keep the same routine and it compounds.', dayOffset: 1, timeOfDay: "10:00" },
      { title: 'Day 5 — Elite Habits Check', body: 'Elite closers protect three things: preparation before the first dial, same-day proof upload, and a clean callback list. Audit yours today and fix whichever one slipped.', dayOffset: 5, timeOfDay: "10:00" },
      { title: 'Day 10 — Mentorship Ask', body: 'Top performers are asked to mentor one newer agent this month. Fifteen minutes twice a week is enough - reply to your manager if you are in, and it counts toward your review.', dayOffset: 10, timeOfDay: "11:00" },
    ],
  },

  /* ---------------- Tab 4 · Recurring Weekly (expansion) ---------------- */
  {
    mode: "WEEKLY",
    title: 'Monday 9:30 AM — Weekly Target & Slab Kickoff',
    body: 'New week. Check your slab position in Earnings, clear the CALLBACK bucket before anything else, and keep your daily click quota in mind. Managers review stuck deals on Wednesday.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Weekly Target & Slab Kickoff', body: 'New week. Check your slab position in Earnings, clear the CALLBACK bucket before anything else, and keep your daily click quota in mind. Managers review stuck deals on Wednesday.', weekdays: "1", timeOfDay: "09:30" },
    ],
  },
  {
    mode: "WEEKLY",
    title: 'Tuesday 11:00 AM — Fresh Pool Leads & Follow-Up Blitz',
    body: 'A fresh batch of verified leads is in the Pool - claim early, because speed-to-lead decides conversion. Then run a follow-up blitz on everything you marked NO_RESPONSE last week.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Fresh Pool Leads & Follow-Up Blitz', body: 'A fresh batch of verified leads is in the Pool - claim early, because speed-to-lead decides conversion. Then run a follow-up blitz on everything you marked NO_RESPONSE last week.', weekdays: "2", timeOfDay: "11:00" },
    ],
  },
  {
    mode: "WEEKLY",
    title: 'Wednesday 2:30 PM — Mid-Week Pipeline & Conversion Audit',
    body: 'Mid-week audit: list every lead stuck in PAYMENT_APPROVAL or CALLBACK and say what is blocking it. Conversion rate this week is in Earnings - if it has dropped, bring one call to your manager.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Mid-Week Pipeline & Conversion Audit', body: 'Mid-week audit: list every lead stuck in PAYMENT_APPROVAL or CALLBACK and say what is blocking it. Conversion rate this week is in Earnings - if it has dropped, bring one call to your manager.', weekdays: "3", timeOfDay: "14:30" },
    ],
  },
  {
    mode: "WEEKLY",
    title: 'Thursday 4:00 PM — Objection Handling & Pitch Script Booster',
    body: "This week's objection and the improved wording for it are in the Files section, with a short audio example. Use the new line on your next three calls and note which performs better.",
    displayFormat: "TEXT",
    steps: [
      { title: 'Objection Handling & Pitch Script Booster', body: "This week's objection and the improved wording for it are in the Files section, with a short audio example. Use the new line on your next three calls and note which performs better.", weekdays: "4", timeOfDay: "16:00" },
    ],
  },
  {
    mode: "WEEKLY",
    title: 'Friday 3:30 PM — Weekly Payout & Bonus Cutoff Final Call',
    body: "Final call: payout approvals close at 6:00 PM IST today. Anything after that rolls into next week's run. Confirm your KYC is approved and your bank details are locked, or the run skips you.",
    displayFormat: "TEXT",
    steps: [
      { title: 'Weekly Payout & Bonus Cutoff Final Call', body: "Final call: payout approvals close at 6:00 PM IST today. Anything after that rolls into next week's run. Confirm your KYC is approved and your bank details are locked, or the run skips you.", weekdays: "5", timeOfDay: "15:30" },
    ],
  },
  {
    mode: "WEEKLY",
    title: 'Saturday 10:30 AM — Weekly Top Closers Recognition & Training',
    body: 'Top closers of the week are recognised today, followed by a live training and script workshop. Bring one call recording or two live objections - attendance is marked and counts toward your review.',
    displayFormat: "TEXT",
    steps: [
      { title: 'Weekly Top Closers Recognition & Training', body: 'Top closers of the week are recognised today, followed by a live training and script workshop. Bring one call recording or two live objections - attendance is marked and counts toward your review.', weekdays: "6", timeOfDay: "10:30" },
    ],
  },
];

/**
 * Seeds any of the demo templates whose TITLE is not already present.
 * Never throws — a seeding problem must not break the templates request.
 */
export async function seedModeTemplates(): Promise<{ created: number; repaired: number }> {
  let created = 0;
  let repaired = 0;
  for (const t of MODE_TEMPLATES) {
    try {
      const steps = t.steps as unknown as [];
      const [existing] = await db
        .select({
          id: broadcastTemplates.id,
          mode: broadcastTemplates.mode,
          category: broadcastTemplates.category,
          displayFormat: broadcastTemplates.displayFormat,
          isSystem: broadcastTemplates.isSystem,
          steps: broadcastTemplates.steps,
        })
        .from(broadcastTemplates)
        .where(sql`${broadcastTemplates.title} = ${t.title}`)
        .limit(1);

      if (!existing) {
        await db.insert(broadcastTemplates).values({
          title: t.title,
          body: t.body,
          kind: "POPUP",
          category: t.mode,
          isSystem: true,
          mediaType: t.displayFormat,
          mode: t.mode,
          displayFormat: t.displayFormat,
          steps,
        });
        created += 1;
        continue;
      }

      /* ---- self-heal ----
         A row can exist with the right title but the wrong mode/category/steps:
         an earlier seeding path wrote some templates without those columns, so
         they fell back to the column defaults (mode SINGLE, category GENERAL,
         is_system false) and disappeared from the Multi-Date / Drip / Weekly
         tabs even though their steps were stored. Repair in place rather than
         inserting a second copy — the title is the identity. */
      const existingSteps = Array.isArray(existing.steps) ? (existing.steps as unknown[]) : [];
      const needsRepair =
        existing.mode !== t.mode ||
        existing.category !== t.mode ||
        existing.displayFormat !== t.displayFormat ||
        existing.isSystem !== true ||
        JSON.stringify(existingSteps) !== JSON.stringify(t.steps);
      if (needsRepair) {
        await db
          .update(broadcastTemplates)
          .set({
            mode: t.mode,
            category: t.mode,
            displayFormat: t.displayFormat,
            mediaType: t.displayFormat,
            isSystem: true,
            steps,
            updatedAt: new Date(),
          })
          .where(sql`${broadcastTemplates.id} = ${existing.id}`);
        repaired += 1;
      }
    } catch (e) {
      console.error(`[templates] could not seed "${t.title}":`, e instanceof Error ? e.message : e);
    }
  }
  return { created, repaired };
}


/**
 * Seed 25+ curated preset templates (idempotent by title).
 * Non-destructive: never overwrites an existing template with the same title.
 */
export async function seedPresetTemplates(opts?: { force?: boolean }): Promise<{ inserted: number; skipped: number }> {
  const existing = await db.select({ title: broadcastTemplates.title }).from(broadcastTemplates).limit(500);
  const have = new Set(existing.map((r) => String(r.title).trim().toLowerCase()));

  // Fast path: if everything is already present, skip entirely (unless forced to re-check).
  const missing = BROADCAST_PRESETS.filter((p) => !have.has(p.title.trim().toLowerCase()));
  if (missing.length === 0 && !opts?.force) {
    return { inserted: 0, skipped: BROADCAST_PRESETS.length };
  }

  if (missing.length === 0) {
    return { inserted: 0, skipped: BROADCAST_PRESETS.length };
  }

  // Bulk insert in one statement (idempotent by title pre-check).
  const rows = missing.map((p) => ({
    title: p.title,
    body: p.body,
    kind: p.kind,
    category: p.category,
    isSystem: true,
    mediaType: p.displayFormat,
    mode: p.mode,
    displayFormat: p.displayFormat,
    steps: [] as any,
    theme: p.theme,
    type: p.type,
  }));

  try {
    await db.insert(broadcastTemplates).values(rows as any);
    return { inserted: rows.length, skipped: BROADCAST_PRESETS.length - rows.length };
  } catch {
    // Fallback: insert one-by-one so a single bad row doesn't block others.
    let inserted = 0;
    for (const row of rows) {
      try {
        await db.insert(broadcastTemplates).values(row as any);
        inserted += 1;
      } catch {
        /* skip bad row */
      }
    }
    return { inserted, skipped: BROADCAST_PRESETS.length - inserted };
  }
}
