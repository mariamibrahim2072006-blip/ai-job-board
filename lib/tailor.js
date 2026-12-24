// CV parsing + document generation. Every generated line is traced to a profile field;
// nothing is invented - if the profile does not say it, it is not in the document.

const SECTION_HINTS = [
  ['experience', /^(experience|work experience|employment|professional experience)/i],
  ['education', /^(education|academic)/i],
  ['skills', /^(skills|technical skills|technologies)/i],
  ['projects', /^(projects|portfolio)/i],
  ['summary', /^(summary|profile|about)/i],
];

export const CV_FIELDS = ['full_name', 'email', 'phone', 'links', 'summary', 'experience', 'education', 'skills', 'projects'];

// The fields the parser could not find in this CV, so the interface can say what was not read
// instead of quietly filling the profile with guesses.
export function missingFields(parsed) {
  const out = {};
  for (const f of CV_FIELDS) {
    const v = parsed && parsed[f];
    if (!v || !String(v).trim()) out[f] = true;
  }
  return Object.keys(out);
}

const BULLET = /^[\u2022\u2023\u25e6\u25aa\u00b7\u2013\u2014\-*\u00b0]+\s*/;

function cleanLine(line) {
  return String(line || '').replace(BULLET, '').replace(/^#+\s*/, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
}

export function parseCv(text) {
  const raw = String(text || '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n').map((l) => l.trim()).filter(Boolean);
  const out = {};

  const email = raw.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  if (email) out.email = email[0].toLowerCase();
  const phone = raw.match(/(\+?\d[\d\s().-]{7,}\d)/);
  if (phone) out.phone = phone[0].trim();
  const linkSet = new Set();
  for (const u of (raw.match(/https?:\/\/[^\s)]+/gi) || [])) linkSet.add(u.replace(/[.,);]+$/, ''));
  for (const u of (raw.match(/(?:www\.|linkedin\.com|github\.com)[^\s,;)]*/gi) || [])) linkSet.add(u.trim().replace(/[.,);]+$/, ''));
  const links = [...linkSet].filter(Boolean);
  if (links.length) out.links = links.slice(0, 4).join(' ');

  // the name is the first line that looks like a name, not an address or a heading
  const first = lines.find((l) => !/@|https?:|^\d/.test(l) && l.length <= 60 && /[A-Za-z\u0600-\u06ff]/.test(l));
  if (first && !SECTION_HINTS.some(([, re]) => re.test(first))) out.full_name = cleanLine(first);

  // section splitting: a heading line, or a heading with its content on the same line
  const sections = {};
  let current = 'header';
  for (const line of lines) {
    const clean = cleanLine(line);
    const hit = SECTION_HINTS.find(([, re]) => re.test(clean));
    if (hit && clean.length < 60) {
      current = hit[0];
      sections[current] = sections[current] || [];
      const rest = clean.replace(/^[^:]*:\s*/, '');
      if (rest && rest !== clean) sections[current].push(rest);
      continue;
    }
    sections[current] = sections[current] || [];
    sections[current].push(clean);
  }
  if (sections.skills) {
    out.skills = sections.skills.join(', ')
      .replace(/\s*[,;·|/]\s*/g, ', ')
      .replace(/,{2,}/g, ',')
      .replace(/^,\s*|,\s*$/g, '')
      .slice(0, 800);
  }
  if (sections.experience) out.experience = sections.experience.slice(0, 20).join('\n');
  if (sections.education) out.education = sections.education.slice(0, 8).join('\n');
  if (sections.projects) out.projects = sections.projects.slice(0, 10).join('\n');
  if (sections.summary) out.summary = sections.summary.slice(0, 6).join(' ');
  out.cv_text = raw.slice(0, 12000);
  return out;
}

const STOP = new Set(['the','and','for','with','you','your','our','are','will','have','this','that','from','their','they','not','but','all','can','who','job','role','work','team']);

function jobKeywords(job) {
  const text = `${job.title} ${(job.tags || []).join(' ')} ${job.description || ''}`.toLowerCase();
  const counts = new Map();
  for (const word of text.match(/[a-z][a-z+.#-]{2,}/g) || []) {
    if (STOP.has(word)) continue;
    counts.set(word, (counts.get(word) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([w]) => w);
}

function splitSkills(skills) {
  return String(skills || '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
}

export function tailor(profile, job) {
  const trimDot = (t) => String(t).replace(/[.\s]+$/, '');
  const trace = [];
  const missing = [];
  const kws = jobKeywords(job);
  const skills = splitSkills(profile.skills);
  const relevant = skills.filter((s) => kws.some((k) => s.toLowerCase().includes(k) || k.includes(s.toLowerCase())));
  const otherSkills = skills.filter((s) => !relevant.includes(s));

  const header = [];
  for (const [field, label] of [['full_name', 'name'], ['email', 'email'], ['phone', 'phone'], ['links', 'links']]) {
    if (profile[field]) {
      header.push(profile[field]);
      trace.push({ line: profile[field], source: `profile.${field}` });
    } else if (field !== 'links') missing.push(field);
  }

  const summaryLines = [];
  const roleWord = (job.title || '').split(/[\s,(]/)[0];
  if (profile.summary) {
    summaryLines.push(profile.summary);
    trace.push({ line: profile.summary, source: 'profile.summary' });
  }
  if (relevant.length) {
    const line = `${roleWord} focus, with hands-on ${relevant.slice(0, 6).join(', ')}.`;
    summaryLines.push(line);
    trace.push({ line, source: 'profile.skills ∩ job description' });
  } else if (skills.length) {
    const line = `Working with ${skills.slice(0, 6).join(', ')}.`;
    summaryLines.push(line);
    trace.push({ line, source: 'profile.skills' });
  } else {
    missing.push('skills');
  }

  const expLines = (profile.experience || '').split('\n').filter(Boolean).map((l) => l.replace(/^[-•*]\s*/, ''));
  expLines.forEach((l) => trace.push({ line: l, source: 'profile.experience' }));
  if (!expLines.length) missing.push('experience');

  const eduLines = (profile.education || '').split('\n').filter(Boolean);
  eduLines.forEach((l) => trace.push({ line: l, source: 'profile.education' }));

  const cv = [];
  if (header.length) trace.push({ line: header.join(' · '), source: 'profile.full_name, profile.email, profile.phone, profile.links' });
  cv.push(header.join(' · '));
  cv.push('');
  cv.push(`Tailored for: ${job.title}${job.company ? ' — ' + job.company : ''}`);
  cv.push('');
  if (summaryLines.length) { cv.push('SUMMARY'); summaryLines.forEach((l) => cv.push(l)); cv.push(''); }
  if (expLines.length) { cv.push('EXPERIENCE'); expLines.forEach((l) => cv.push('- ' + l)); cv.push(''); }
  if (eduLines.length) { cv.push('EDUCATION'); eduLines.forEach((l) => cv.push(l)); cv.push(''); }
  if (skills.length) {
    const skillsLine = [...relevant, ...otherSkills].join(', ');
    cv.push('SKILLS');
    cv.push(skillsLine);
    cv.push('');
    trace.push({ line: skillsLine, source: 'profile.skills' });
  }
  if (profile.projects) {
    cv.push('PROJECTS');
    profile.projects.split('\n').filter(Boolean).forEach((l) => {
      const line = l.replace(/^[-•*]\s*/, '');
      cv.push('- ' + line);
      trace.push({ line, source: 'profile.projects' });
    });
  }

  const letter = [];
  const name = profile.full_name || 'The candidate';
  letter.push(`Dear ${job.company ? trimDot(job.company) + ' hiring team' : 'hiring team'},`);
  letter.push('');
  const opener = `I am applying for the ${job.title} role${job.company ? ' at ' + trimDot(job.company) : ''}.`;
  letter.push(opener);
  trace.push({ line: opener, source: 'job.title, job.company' });
  if (summaryLines.length) {
    const line = summaryLines.join(' ');
    letter.push(line);
    trace.push({ line, source: 'profile.summary, profile.skills' });
  }
  if (expLines.length) {
    const line = `Relevant experience: ${expLines.slice(0, 3).map(trimDot).join('; ')}.`;
    letter.push(line);
    trace.push({ line, source: 'profile.experience' });
  }
  if (relevant.length) {
    const line = `The role calls for ${relevant.slice(0, 5).join(', ')}, which is where I have been working.`;
    letter.push(line);
    trace.push({ line, source: 'profile.skills ∩ job description' });
  }
  const close = 'I would welcome the chance to discuss it.';
  letter.push('', close, '', name);
  trace.push({ line: close, source: 'template' });

  return { cv_text: cv.join('\n'), cover_letter: letter.join('\n'), trace, missing };
}
