// Inbox watcher: reads employer replies and moves applications, with the email as evidence.
// Runs against a fixture mailbox by default. A real mailbox connector stays behind a setting
// (INBOX_MODE=imap + credentials) because it needs the user's own account.

const RULES = [
  ['rejected', [/(unfortunately|regret to inform|not (be )?moving forward|will not be proceeding|other candidates|position has been filled|not (been )?selected|unsuccessful)/i]],
  ['interview', [/(interview|schedule a (call|chat)|availability for|invite you to|next round|hiring manager would like)/i]],
  ['acknowledged', [/(received your application|application (has been|was) received|thank you for applying|thanks for applying|under review|we have your application)/i]],
];

export function classify(email) {
  const text = `${email.subject || ''}\n${email.body || ''}`;
  for (const [status, patterns] of RULES) {
    for (const re of patterns) {
      const m = text.match(re);
      if (m) return { status, reason: m[0] };
    }
  }
  return { status: null, reason: null };
}

const tokens = (s) => String(s || '').toLowerCase().match(/[a-z0-9]{3,}/g) || [];

export function matchApplication(applications, email) {
  const from = String(email.from || '').toLowerCase();
  const subject = String(email.subject || '').toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const app of applications) {
    let score = 0;
    const companyTokens = tokens(app.company);
    if (companyTokens.length && from.includes(companyTokens[0])) score += 3;
    const titleTokens = tokens(app.title).filter((t) => t.length > 3);
    const titleHits = titleTokens.filter((t) => subject.includes(t)).length;
    score += titleHits * 2;
    if (score > bestScore) { best = app; bestScore = score; }
  }
  return bestScore >= 2 ? { app: best, score: bestScore } : null;
}

export async function syncInbox({ emails, applications, apply, setStatus }) {
  const results = [];
  for (const email of emails) {
    const cls = classify(email);
    const match = matchApplication(applications, email);
    const row = {
      email_id: email.id, from: email.from, subject: email.subject,
      classified: cls.status, reason: cls.reason,
      matched_job: match ? match.app.job_id : null,
      matched_title: match ? match.app.title : null,
      current_status: match ? match.app.status : null,
      applied: false, error: null,
    };
    if (apply && cls.status && match) {
      try {
        const out = await setStatus({
          jobId: match.app.job_id, userKey: match.app.user_key, status: cls.status,
          note: email.subject, evidence: `email:${email.id}`,
        });
        row.applied = true;
        row.new_status = out.status;
      } catch (err) {
        row.error = String(err.message || err);
      }
    }
    results.push(row);
  }
  return results;
}
