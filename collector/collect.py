"""Job collector service.

Pulls every public source with retries and backoff, normalizes and ranks the jobs,
then hands them to the API (/api/ingest) which owns the database write.
Standard library only, so it runs unchanged as a Vercel Python function, as a
GitHub Action, or by hand:  python3 collector/collect.py --dry-run
"""
import json
import os
import random
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

UA = "ai-job-board-collector/1.0 (+https://github.com/mariamibrahim2072006-blip/ai-job-board)"
TIMEOUT = 25
MAX_ATTEMPTS = 3
BASE_BACKOFF = 1.5

KEYWORDS = {
    "frontend": 10, "front-end": 10, "front end": 10, "react": 9, "next.js": 7, "javascript": 7,
    "typescript": 6, "html": 3, "css": 3, "tailwind": 4, "ui": 2, "ux": 2,
    "ai": 5, "machine learning": 6, "llm": 6, "prompt": 3, "data annotation": 6, "annotation": 5,
    "python": 5, "automation": 6, "n8n": 6, "agent": 5, "chatbot": 5,
    "junior": 6, "entry level": 6, "intern": 5, "graduate": 4,
    "remote": 4, "egypt": 8, "mena": 6, "middle east": 6, "arabic": 7, "cairo": 8, "giza": 6,
}
PENALIZE = {
    "senior": -10, "staff": -12, "principal": -12, "director": -14, "vp": -14, "head of": -12,
    "lead": -8, "manager": -6, "architect": -6, "10+ years": -10, "8+ years": -8, "5+ years": -6,
    "sales": -6, "recruiter": -8, "nurse": -10, "accountant": -8,
}
WORD_ONLY = {"ai", "ui", "ux", "css", "html", "agent", "lead", "vp", "intern", "graduate", "sales"}
EMAIL_RE = re.compile(r"[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}", re.I)
BAD_LOCAL = re.compile(r"^(privacy|legal|dpo|gdpr|accessib\w*|support|help|press|media|security|abuse|unsubscribe|no-?reply|info|contact|hello|sales)$", re.I)
APPLY_NEAR = re.compile(r"(apply|application|send (us )?(your )?(cv|resume)|email (us )?(your )?(cv|resume)|to be considered|join our team|hiring)", re.I)
ATS = ["greenhouse.io", "lever.co", "workable.com", "ashbyhq.com", "recruitee.com", "smartrecruiters.com",
       "bamboohr.com", "teamtailor.com", "personio", "jobvite.com", "myworkdayjobs.com", "icims.com"]


def log(msg):
    print(msg, flush=True)


def fetch_json(url):
    last = None
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                return json.loads(r.read().decode("utf-8", "replace"))
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError) as exc:
            last = exc
            if attempt == MAX_ATTEMPTS:
                break
            sleep = BASE_BACKOFF * (2 ** (attempt - 1)) + random.random() * 0.5
            log(f"  retry {attempt}/{MAX_ATTEMPTS - 1} for {url.split('?')[0]} after {exc} (sleep {sleep:.1f}s)")
            time.sleep(sleep)
    raise RuntimeError(f"{url} failed after {MAX_ATTEMPTS} attempts: {last}")


def fetch_text(url):
    last = None
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/rss+xml, application/xml, text/xml"})
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                return r.read().decode("utf-8", "replace")
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError) as exc:
            last = exc
            if attempt == MAX_ATTEMPTS:
                break
            time.sleep(BASE_BACKOFF * (2 ** (attempt - 1)) + random.random() * 0.5)
    raise RuntimeError(f"{url} failed after {MAX_ATTEMPTS} attempts: {last}")


def strip_html(html):
    if not html:
        return ""
    text = re.sub(r"<script[\s\S]*?</script>", " ", html, flags=re.I)
    text = re.sub(r"<style[\s\S]*?</style>", " ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"&(amp|lt|gt|quot|apos|nbsp|#39);", lambda m: {"amp": "&", "lt": "<", "gt": ">", "quot": '"', "apos": "'", "nbsp": " ", "#39": "'"}.get(m.group(1).lower(), " "), text, flags=re.I)
    return re.sub(r"\s+", " ", text).strip()


def iso(value):
    if value in (None, "", 0):
        return None
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value, tz=timezone.utc).isoformat()
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    except ValueError:
        return None


def has(text, kw):
    if kw in WORD_ONLY or len(kw) <= 3:
        return re.search(r"(^|[^a-z])" + re.escape(kw) + r"([^a-z]|$)", text) is not None
    return kw in text


def score_job(job):
    title = (job.get("title") or "").lower()
    tags = " ".join(job.get("tags") or []).lower()
    desc = (job.get("description") or "").lower()[:4000]
    score, hits = 0, []
    for kw, weight in KEYWORDS.items():
        if has(title, kw):
            score += weight * 3
        elif has(tags, kw):
            score += weight * 2
        elif has(desc, kw):
            score += weight
        else:
            continue
        hits.append(kw)
    for kw, weight in PENALIZE.items():
        if has(title, kw):
            score += weight
    posted = job.get("posted_at")
    if posted:
        try:
            dt = datetime.fromisoformat(posted)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            days = (datetime.now(timezone.utc) - dt).total_seconds() / 86400
            score += 12 if days <= 2 else 7 if days <= 7 else 3 if days <= 14 else -6 if days > 30 else 0
        except ValueError:
            pass
    loc = (job.get("location") or "").lower()
    if any(k in loc for k in ("egypt", "mena", "middle east", "africa", "worldwide", "anywhere", "emea", "global", "remote")):
        score += 8
    if any(k in loc for k in ("us only", "usa only", "united states", "canada only", "europe only", "eu only", "uk only", "germany", "india")):
        score -= 5
    if job.get("remote"):
        score += 3
    if not job.get("company"):
        score -= 3
    if re.search(r"(senior|lead|principal|staff|director|head of|vp)", title):
        seniority, score = "senior", int(score * 0.55)
    elif re.search(r"(junior|entry|intern|graduate|trainee)", title):
        seniority, score = "junior", int(score * 1.15)
    elif re.search(r"(mid|medior)", title):
        seniority = "mid"
    else:
        seniority = "unspecified"
    job["score"] = max(0, score)
    job["matched"] = hits[:8]
    job["seniority"] = seniority
    return job


def apply_route(job):
    text = job.get("description") or ""
    best, best_weight = None, -99
    for m in EMAIL_RE.finditer(text):
        email = m.group(0).lower().rstrip(".,;)")
        around = text[max(0, m.start() - 140):m.end() + 140]
        weight = 0
        if APPLY_NEAR.search(around):
            weight += 3
        if re.match(r"(jobs?|careers?|recruit\w*|talent|hr|apply|hiring)@", email):
            weight += 3
        if BAD_LOCAL.match(email.split("@")[0]):
            weight -= 6
        if weight > best_weight:
            best, best_weight = email, weight
    url = (job.get("url") or "").lower()
    if best and best_weight >= 3:
        job.update(apply_method="email", apply_email=best)
    elif any(a in url for a in ATS):
        job.update(apply_method="form", ats=next(a for a in ATS if a in url))
    elif url:
        job.update(apply_method="form")
    else:
        job.update(apply_method="link")
    return job


def fingerprint(job):
    norm = lambda s: re.sub(r"[^a-z0-9]+", "", (s or "").lower())
    return f"{norm(job.get('title'))}|{norm(job.get('company'))}"


# ---- sources -------------------------------------------------------------

def src_remotive():
    data = fetch_json("https://remotive.com/api/remote-jobs?limit=120")
    out = []
    for j in data.get("jobs", []):
        out.append({
            "id": f"remotive-{j.get('id')}", "title": (j.get("title") or "").strip(),
            "company": (j.get("company_name") or "").strip(),
            "location": (j.get("candidate_required_location") or "Remote").strip(),
            "remote": True, "url": j.get("url"), "posted_at": iso(j.get("publication_date")),
            "source": "Remotive", "sources": ["Remotive"],
            "tags": (j.get("tags") or [])[:15], "employment": (j.get("job_type") or "").replace("_", " "),
            "salary": j.get("salary") or "", "description": strip_html(j.get("description"))[:6000],
        })
    return out


def src_arbeitnow():
    data = fetch_json("https://www.arbeitnow.com/api/job-board-api")
    out = []
    for j in data.get("data", []):
        out.append({
            "id": f"arbeitnow-{j.get('slug')}", "title": (j.get("title") or "").strip(),
            "company": (j.get("company_name") or "").strip(),
            "location": ("Remote · " if j.get("remote") else "") + (j.get("location") or "Unspecified"),
            "remote": bool(j.get("remote")), "url": j.get("url"), "posted_at": iso(j.get("created_at")),
            "source": "Arbeitnow", "sources": ["Arbeitnow"],
            "tags": (j.get("tags") or [])[:15], "employment": ", ".join(j.get("job_types") or []),
            "salary": "", "description": strip_html(j.get("description"))[:6000],
        })
    return out


def src_jobicy():
    data = fetch_json("https://jobicy.com/api/v2/remote-jobs?count=100")
    out = []
    for j in data.get("jobs", []):
        out.append({
            "id": f"jobicy-{j.get('id')}", "title": (j.get("jobTitle") or "").strip(),
            "company": (j.get("companyName") or "").strip(), "location": (j.get("jobGeo") or "Remote"),
            "remote": True, "url": j.get("url"), "posted_at": iso(j.get("pubDate")),
            "source": "Jobicy", "sources": ["Jobicy"],
            "tags": (j.get("jobIndustry") or [])[:15], "employment": ", ".join(j.get("jobType") or []),
            "salary": f"${j.get('annualSalaryMin')}-{j.get('annualSalaryMax')}" if j.get("annualSalaryMin") else "",
            "description": strip_html(j.get("jobDescription") or j.get("jobExcerpt"))[:6000],
        })
    return out


def src_himalayas():
    data = fetch_json("https://himalayas.app/jobs/api?limit=100")
    out = []
    for j in data.get("jobs", []):
        out.append({
            "id": f"himalayas-{j.get('guid') or j.get('title')}", "title": (j.get("title") or "").strip(),
            "company": (j.get("companyName") or "").strip(),
            "location": ", ".join(j.get("locationRestrictions") or []) or "Worldwide",
            "remote": True, "url": j.get("guid") or j.get("applicationLink"), "posted_at": iso(j.get("pubDate")),
            "source": "Himalayas", "sources": ["Himalayas"],
            "tags": (j.get("seniority") or []) + (j.get("parentCategories") or [])[:4],
            "employment": j.get("employmentType") or "",
            "salary": f"{j.get('currency') or ''}{j.get('minSalary')}-{j.get('maxSalary')}" if j.get("minSalary") else "",
            "description": strip_html(j.get("description") or j.get("excerpt"))[:6000],
        })
    return out


def src_remoteok():
    data = fetch_json("https://remoteok.com/api")
    out = []
    for j in data:
        if not isinstance(j, dict) or not j.get("id") or not j.get("position"):
            continue
        out.append({
            "id": f"remoteok-{j.get('id')}", "title": (j.get("position") or "").strip(),
            "company": (j.get("company") or "").strip(), "location": (j.get("location") or "Remote"),
            "remote": True, "url": j.get("url") or j.get("apply_url"), "posted_at": iso(j.get("date")),
            "source": "RemoteOK", "sources": ["RemoteOK"],
            "tags": (j.get("tags") or [])[:15], "employment": "",
            "salary": f"${j.get('salary_min')}-{j.get('salary_max')}" if j.get("salary_min") else "",
            "description": strip_html(j.get("description"))[:6000],
        })
    return out


def src_workingnomads():
    """Public JSON feed of remote roles; each role names the region it hires in."""
    data = fetch_json("https://www.workingnomads.com/api/exposed_jobs/")
    out = []
    for j in data if isinstance(data, list) else []:
        if not isinstance(j, dict) or not j.get("title") or not j.get("url"):
            continue
        m = re.search(r"/job/go/(\d+)", str(j.get("url")))
        jid = m.group(1) if m else re.sub(r"[^a-z0-9]+", "-", str(j.get("url")))[-40:]
        out.append({
            "id": f"workingnomads-{jid}", "title": str(j.get("title")).strip(),
            "company": (j.get("company_name") or "").strip(),
            "location": (j.get("location") or "Remote").strip(),
            "remote": True, "url": j.get("url"), "posted_at": iso(j.get("pub_date")),
            "source": "WorkingNomads", "sources": ["WorkingNomads"],
            "tags": [t.strip() for t in str(j.get("tags") or "").split(",") if t.strip()][:15],
            "employment": "", "salary": "",
            "description": strip_html(j.get("description"))[:6000],
        })
    return out


def src_weworkremotely():
    """Public RSS for front-end roles; every item carries its region and country."""
    xml = fetch_text("https://weworkremotely.com/categories/remote-front-end-programming-jobs.rss")
    out = []
    for item in re.findall(r"<item[\s\S]*?</item>", xml, re.I):
        def tag(name):
            m = re.search(rf"<{name}[^>]*>([\s\S]*?)</{name}>", item, re.I)
            if not m:
                return ""
            v = re.sub(r"^<!\[CDATA\[|\]\]>$", "", m.group(1).strip())
            return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", v)).strip()
        full = tag("title")
        company, _, role = full.partition(":")
        role = role.strip() if role else full
        region, country = tag("region"), tag("country")
        link = (tag("link") or tag("guid")).split("?")[0]
        if not role or not link:
            continue
        slug = re.sub(r"[^a-z0-9]+", "-", re.sub(r"^https?://[^/]+/", "", link))[:80]
        out.append({
            "id": f"wwr-{slug}", "title": role, "company": company.strip(),
            "location": " · ".join([x for x in [region, country] if x]) or "Remote",
            "remote": True, "url": link, "posted_at": iso(tag("pubDate")),
            "source": "WeWorkRemotely", "sources": ["WeWorkRemotely"],
            "tags": [t for t in [tag("category"), tag("type")] if t][:15],
            "employment": tag("type"), "salary": "",
            "description": strip_html(tag("description"))[:6000],
        })
    return out


SOURCES = [("Remotive", src_remotive), ("Arbeitnow", src_arbeitnow), ("Jobicy", src_jobicy),
           ("Himalayas", src_himalayas), ("RemoteOK", src_remoteok),
           ("WorkingNomads", src_workingnomads), ("WeWorkRemotely", src_weworkremotely)]


def run(dry_run=False, api_base=None, token=None):
    api_base = api_base or os.environ.get("API_BASE", "https://ai-job-board-one.vercel.app")
    token = token or os.environ.get("INGEST_TOKEN", "")
    started = time.time()
    jobs, health = [], []
    for name, fn in SOURCES:
        try:
            got = fn()
            jobs.extend(got)
            health.append({"name": name, "ok": True, "count": len(got)})
            log(f"{name}: {len(got)} jobs")
        except Exception as exc:  # a dead source never kills the run
            health.append({"name": name, "ok": False, "count": 0, "error": str(exc)[:300]})
            log(f"{name}: FAILED {exc}")
    ranked = sorted((apply_route(score_job(j)) for j in jobs), key=lambda j: (-j["score"], j.get("posted_at") or ""))
    # Dedupe before writing: Postgres refuses two rows with the same conflict key in one statement.
    by_fp = {}
    for j in ranked:
        fp = fingerprint(j)
        j["fingerprint"] = fp
        cur = by_fp.get(fp)
        if cur is None:
            by_fp[fp] = j
        else:
            merged = sorted(set(cur.get("sources") or []) | set(j.get("sources") or []))
            keep = cur if cur["score"] >= j["score"] else j
            keep["sources"] = merged
            by_fp[fp] = keep
    ranked = sorted(by_fp.values(), key=lambda j: (-j["score"], j.get("posted_at") or ""))
    log(f"pulled {len(jobs)} -> unique {len(ranked)} in {time.time() - started:.1f}s")
    if dry_run:
        for j in ranked[:8]:
            log(f"  {j['score']:>4} {j['apply_method']:<5} {j['title'][:50]} @ {j['company']}")
        return {"dry_run": True, "pulled": len(jobs), "sources": health}
    stored, batches = 0, 0
    for i in range(0, len(ranked), 200):
        chunk = ranked[i:i + 200]
        payload = json.dumps({"jobs": chunk, "sources": health if i == 0 else [], "runner": "python",
                              "pulled": len(jobs), "unique": len(ranked), "took_ms": int((time.time() - started) * 1000)}).encode()
        req = urllib.request.Request(f"{api_base}/api/ingest", data=payload, method="POST",
                                     headers={"Content-Type": "application/json", "x-ingest-token": token,
                                              "User-Agent": UA})
        with urllib.request.urlopen(req, timeout=60) as r:
            result = json.loads(r.read().decode())
        stored += result.get("stored", 0)
        batches += 1
    log(f"ingest: stored {stored} across {batches} batch(es)")
    return {"pulled": len(jobs), "unique": len(ranked), "stored": stored, "batches": batches, "sources": health,
            "took_ms": int((time.time() - started) * 1000)}


if __name__ == "__main__":
    run(dry_run="--dry-run" in sys.argv)
