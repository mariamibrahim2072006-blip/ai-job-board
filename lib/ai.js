// The assistant. Everything here is built so that the data leaving the app is small, named, and
// visible: each builder returns the exact fields it will send, and the interface shows that list.
// With no credential configured the assistant refuses to answer rather than pretending.

const DEFAULT_BASE = process.env.AI_BASE_URL || 'https://api.groq.com/openai/v1';
const DEFAULT_MODEL = process.env.AI_MODEL || 'llama-3.3-70b-versatile';

export function aiConfig() {
  const key = process.env.AI_API_KEY || process.env.GROQ_API_KEY || '';
  return { configured: !!key, key, baseUrl: DEFAULT_BASE, model: DEFAULT_MODEL };
}

const clip = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);

// The profile fields an answer actually needs. Deliberately not the whole CV: no phone number,
// no email, no links, nothing that is not required to reason about fit.
export function minimalProfile(profile = {}) {
  return {
    summary: clip(profile.summary, 400),
    skills: clip(profile.skills, 300),
    experience: clip(profile.experience, 700),
    education: clip(profile.education, 200),
  };
}

export function minimalJob(job = {}) {
  return {
    title: clip(job.title, 140),
    company: clip(job.company, 90),
    location: clip(job.location, 90),
    tags: (job.tags || []).slice(0, 10).map((t) => clip(t, 30)),
    seniority: clip(job.seniority, 20),
  };
}

export function minimalPipeline(applications = []) {
  return applications.slice(0, 20).map((a) => ({ title: clip(a.title, 100), status: clip(a.status, 20) }));
}

const SYSTEM = {
  en: 'You help a candidate with their job search. Use only the facts given to you. Never invent experience, employers, dates or skills. If the facts are not enough, say what is missing. Answer in English, in plain words, under 120 words.',
  ar: 'أنت تساعد مرشحة في بحثها عن عمل. استخدم الحقائق المعطاة فقط. لا تخترع خبرة أو جهات عمل أو تواريخ أو مهارات. إن لم تكفِ الحقائق فاذكر ما ينقص. أجب بالعربية بكلمات بسيطة وفي أقل من ١٢٠ كلمة.',
};

export function buildPrompt(kind, input = {}) {
  const lang = input.lang === 'ar' ? 'ar' : 'en';
  const profile = minimalProfile(input.profile);
  const job = input.job ? minimalJob(input.job) : null;

  if (kind === 'explain_match') {
    return {
      lang,
      sends: ['job title, company, location, tags, seniority', 'profile summary, skills, experience, education'],
      messages: [
        { role: 'system', content: SYSTEM[lang] },
        {
          role: 'user',
          content: lang === 'ar'
            ? `اشرح في نقاط قصيرة لماذا قد تناسب هذه الوظيفة هذا الملف، وما ينقصه.\nالوظيفة: ${JSON.stringify(job)}\nالملف: ${JSON.stringify(profile)}`
            : `In a few short points, explain why this job might suit this profile, and what is missing.\nJob: ${JSON.stringify(job)}\nProfile: ${JSON.stringify(profile)}`,
        },
      ],
    };
  }

  if (kind === 'draft_answer') {
    const question = clip(input.question, 300);
    return {
      lang,
      sends: ['the question', 'job title and company', 'profile summary, skills, experience'],
      messages: [
        { role: 'system', content: SYSTEM[lang] + (lang === 'ar'
          ? ' اكتب مسودة إجابة قصيرة يمكن للمرشحة تعديلها، دون اختلاق تفاصيل.'
          : ' Write a short draft answer the candidate can edit, without inventing details.') },
        {
          role: 'user',
          content: lang === 'ar'
            ? `السؤال من جهة العمل: ${question}\nالوظيفة: ${JSON.stringify(job)}\nالملف: ${JSON.stringify(profile)}`
            : `The employer's question: ${question}\nJob: ${JSON.stringify(job)}\nProfile: ${JSON.stringify(profile)}`,
        },
      ],
    };
  }

  if (kind === 'summarise_docs') {
    const cv = clip(input.cv_text, 1600);
    const letter = clip(input.cover_letter, 1200);
    return {
      lang,
      sends: ['the tailored CV text and cover letter', 'job title and company'],
      messages: [
        { role: 'system', content: SYSTEM[lang] },
        {
          role: 'user',
          content: lang === 'ar'
            ? `لخّص ما تغيّر في هذه السيرة والخطاب لهذه الوظيفة ولماذا، دون إضافة أي شيء غير مذكور.\nالوظيفة: ${JSON.stringify(job)}\nالسيرة:\n${cv}\nالخطاب:\n${letter}`
            : `Summarise what changed in this CV and cover letter for this job and why, without adding anything that is not there.\nJob: ${JSON.stringify(job)}\nCV:\n${cv}\nLetter:\n${letter}`,
        },
      ],
    };
  }

  if (kind === 'ask_pipeline') {
    const question = clip(input.question, 400);
    const pipeline = minimalPipeline(input.applications || []);
    return {
      lang,
      sends: ['your question', 'application titles and statuses only'],
      messages: [
        { role: 'system', content: SYSTEM[lang] },
        {
          role: 'user',
          content: lang === 'ar'
            ? `سؤال عن متابعة التقديمات: ${question}\nالحالة الحالية: ${JSON.stringify(pipeline)}`
            : `A question about the application pipeline: ${question}\nCurrent state: ${JSON.stringify(pipeline)}`,
        },
      ],
    };
  }

  throw new Error('unknown assistant action');
}

// One OpenAI-compatible call. fetchImpl is injectable so the tests can prove the path without
// touching the network.
export async function ask(kind, input = {}, { fetchImpl = fetch, config = aiConfig(), timeoutMs = 25000 } = {}) {
  if (!config.configured) {
    const err = new Error('assistant_not_configured');
    err.code = 'assistant_not_configured';
    throw err;
  }
  const prompt = buildPrompt(kind, input);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${config.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.key}` },
      body: JSON.stringify({ model: config.model, messages: prompt.messages, temperature: 0.3, max_tokens: 400 }),
      signal: ctrl.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(body.error?.message || `provider HTTP ${res.status}`);
      err.code = 'provider_error';
      err.status = res.status;
      throw err;
    }
    const text = body.choices?.[0]?.message?.content?.trim();
    if (!text) {
      const err = new Error('the provider returned nothing');
      err.code = 'provider_empty';
      throw err;
    }
    return { text, sends: prompt.sends, model: body.model || config.model };
  } finally {
    clearTimeout(timer);
  }
}
