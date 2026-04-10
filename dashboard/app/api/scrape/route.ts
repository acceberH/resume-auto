import { NextResponse } from "next/server";
import * as cheerio from "cheerio";
import { notion, DATABASE_ID, todayPST } from "@/lib/notion";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

const SKIP_TITLE_KEYWORDS = [
  "senior", "sr.", "staff", "principal", "lead",
  "director", "manager", "head of", "vp",
  "data annotation", "annotation",
  "graphic designer", "graphic design",
];

const SKIP_COMPANY_KEYWORDS = [
  "dataannotation", "data annotation", "appen", "telus international", "outlier",
];

const SKIP_YOE_PATTERNS = [
  /\b[5-9]\d*\+?\s*years?\b/i,
  /\b1[0-9]\+?\s*years?\b/i,
  /five\s+or\s+more\s+years/i,
  /six\s+or\s+more\s+years/i,
];

interface ScrapedJob {
  title: string;
  company: string;
  location: string;
  url: string;
  jdText: string;
  yoeRequired: string;
  sponsorship: "Yes" | "No" | "Unknown";
  source: string;
}

function normalizeUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.hostname.includes("linkedin.com")) return u.pathname.replace(/\/$/, "");
    u.search = "";
    u.hash = "";
    return u.toString().replace(/\/$/, "");
  } catch {
    return url.replace(/\/$/, "");
  }
}

function parseYOE(text: string): string {
  const t = text.toLowerCase();
  const rangeMatch = t.match(/(\d+)\s*[-–to]+\s*(\d+)\s*\+?\s*years?/);
  if (rangeMatch) return `${rangeMatch[1]}-${rangeMatch[2]} yrs`;
  const plusMatch = t.match(/(\d+)\+\s*years?/);
  if (plusMatch) return `${plusMatch[1]}+ yrs`;
  const minMatch = t.match(/(?:at least|minimum|min\.?)\s*(\d+)\s*years?/);
  if (minMatch) return `${minMatch[1]}+ yrs`;
  const plainMatch = t.match(/(\d+)\s*years?\s+of\s+(?:relevant\s+)?experience/);
  if (plainMatch) return `${plainMatch[1]}+ yrs`;
  return "";
}

function parseSponsorship(text: string): "Yes" | "No" | "Unknown" {
  const t = text.toLowerCase();
  const noPatterns = ["sponsorship not available", "unable to sponsor", "not able to sponsor", "cannot sponsor", "no sponsorship", "must be authorized to work", "must be legally authorized", "without sponsorship", "will not sponsor", "does not sponsor"];
  if (noPatterns.some(p => t.includes(p))) return "No";
  const yesPatterns = ["visa sponsorship", "h1b sponsor", "h-1b sponsor", "will sponsor", "open to sponsoring", "sponsorship available", "we sponsor"];
  if (yesPatterns.some(p => t.includes(p))) return "Yes";
  return "Unknown";
}

async function getExistingUrls(): Promise<Set<string>> {
  const urls = new Set<string>();
  let cursor: string | undefined;
  do {
    const res = await notion.databases.query({ database_id: DATABASE_ID, start_cursor: cursor, page_size: 100 });
    for (const page of res.results) {
      const url = (page as any).properties?.URL?.url;
      if (url) urls.add(normalizeUrl(url));
    }
    cursor = res.has_more ? res.next_cursor ?? undefined : undefined;
  } while (cursor);
  return urls;
}

async function saveToNotion(job: ScrapedJob): Promise<void> {
  await notion.pages.create({
    parent: { database_id: DATABASE_ID },
    properties: {
      Title: { title: [{ text: { content: `${job.title} @ ${job.company}` } }] },
      Company: { rich_text: [{ text: { content: job.company } }] },
      Role: { rich_text: [{ text: { content: job.title } }] },
      Location: { rich_text: [{ text: { content: job.location } }] },
      URL: { url: job.url },
      Status: { select: { name: "New" } },
      DateFound: { date: { start: todayPST() } },
      JD_Text: { rich_text: [{ text: { content: job.jdText.slice(0, 2000) } }] },
      YOE_Required: { rich_text: [{ text: { content: job.yoeRequired } }] },
      Sponsorship: { select: { name: job.sponsorship } },
      Notes: { rich_text: [{ text: { content: `Source: ${job.source}` } }] },
    },
  });
}

// ─── SOURCE 1: LinkedIn ───────────────────────────────────────────────────────
async function scrapeLinkedIn(timeRange: number): Promise<ScrapedJob[]> {
  const queries = ["Product Designer", "UX Designer", "UI UX Designer", "UX Design Intern", "Product Design Intern", "UI UX Intern"];
  const seen = new Set<string>();
  const results: ScrapedJob[] = [];

  for (const query of queries) {
    for (let start = 0; start <= 75; start += 25) {
    try {
      const url = `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=${encodeURIComponent(query)}&location=United%20States&f_TPR=r${timeRange}&start=${start}`;
      const res = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" } });
      if (!res.ok) break;
      const html = await res.text();
      if (!html.trim() || html.trim() === "[]") break;
      const $ = cheerio.load(html);

      for (const el of $("li").toArray()) {
        const jobId = $(el).find("[data-entity-urn]").attr("data-entity-urn")?.match(/(\d+)$/)?.[1]
          || $(el).find("a").attr("href")?.match(/\/jobs\/view\/(\d+)/)?.[1];
        const title = $(el).find(".base-search-card__title").text().trim() || $(el).find("h3").first().text().trim();
        const company = $(el).find(".base-search-card__subtitle").text().trim() || $(el).find("h4").first().text().trim();
        const location = $(el).find(".job-search-card__location").text().trim();
        if (!jobId || !title || seen.has(jobId)) continue;
        seen.add(jobId);

        const jdRes = await fetch(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`, { headers: { "User-Agent": UA } });
        const jdHtml = jdRes.ok ? await jdRes.text() : "";
        const $jd = cheerio.load(jdHtml);
        const jdText = $jd(".description__text").text().trim() || $jd(".show-more-less-html__markup").text().trim();
        await new Promise(r => setTimeout(r, 300));

        results.push({
          title, company, location,
          url: `https://www.linkedin.com/jobs/view/${jobId}/`,
          jdText, yoeRequired: parseYOE(jdText), sponsorship: parseSponsorship(jdText),
          source: "LinkedIn",
        });
      }
    } catch { break; }
    await new Promise(r => setTimeout(r, 500));
    } // end pagination loop
  }
  return results;
}

// ─── SOURCE 2: AIGA Design Jobs ───────────────────────────────────────────────
async function scrapeAIGA(): Promise<ScrapedJob[]> {
  const results: ScrapedJob[] = [];
  const queries = ["ux designer", "product designer", "ui designer"];
  for (const q of queries) {
    try {
      const res = await fetch(`https://designjobs.aiga.org/jobs/?search_keywords=${encodeURIComponent(q)}`, {
        headers: { "User-Agent": UA }
      });
      if (!res.ok) continue;
      const html = await res.text();
      const $ = cheerio.load(html);

      $(".job-title").each((_, el) => {
        const titleEl = $(el).find("a").first();
        const title = titleEl.text().trim();
        const href = titleEl.attr("href") || "";
        // company and location are siblings in parent container
        const container = $(el).closest(".col-sm-9, .job-item, .featured-job-item").first();
        const company = container.find(".company, .employer, [class*='company']").first().text().trim();
        const location = container.find(".location, [class*='locat']").first().text().trim()
          || href.match(/-([\w-]+)-(\d+)$/)?.[1]?.replace(/-/g, ", ") || "";
        if (title && href) results.push({ title, company, location, url: href, jdText: "", yoeRequired: "", sponsorship: "Unknown", source: "AIGA" });
      });
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  return results;
}

// ─── SOURCE 3: Dribbble Jobs ──────────────────────────────────────────────────
async function scrapeDribbble(): Promise<ScrapedJob[]> {
  const results: ScrapedJob[] = [];
  const queries = ["ux designer", "product designer", "ui designer"];
  for (const q of queries) {
    try {
      const res = await fetch(`https://dribbble.com/jobs?q=${encodeURIComponent(q)}`, {
        headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml" }
      });
      if (!res.ok) continue;
      const html = await res.text();
      const $ = cheerio.load(html);

      $(".job-list-item").each((_, el) => {
        const href = $(el).find("a.job-link").attr("href") || "";
        const title = $(el).find(".job-role").text().trim()
          || $(el).find(".job-title-company-container").first().text().trim().split("\n")[0];
        const company = $(el).find(".job-board-job-company").text().trim();
        const location = $(el).find(".job-location, .location").text().trim();
        const fullUrl = href.startsWith("http") ? href : `https://dribbble.com${href}`;
        if (title && href) results.push({ title, company, location, url: fullUrl, jdText: "", yoeRequired: "", sponsorship: "Unknown", source: "Dribbble" });
      });
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  return results;
}

// ─── SOURCE 4: Wellfound (AngelList) ─────────────────────────────────────────
async function scrapeWellfound(): Promise<ScrapedJob[]> {
  const results: ScrapedJob[] = [];
  const roles = ["product-designer", "ux-designer"];
  for (const role of roles) {
    try {
      const res = await fetch(`https://wellfound.com/role/r/${role}/united-states`, {
        headers: { "User-Agent": UA, "Accept": "text/html" }
      });
      if (!res.ok) continue;
      const html = await res.text();
      const $ = cheerio.load(html);
      const nextData = $("script#__NEXT_DATA__").html();
      if (!nextData) continue;
      const data = JSON.parse(nextData);
      const startups = data?.props?.pageProps?.startups || [];
      for (const startup of startups) {
        for (const job of (startup.jobs || [])) {
          const title = job.title || "";
          const company = startup.name || "";
          const location = job.locationNames?.join(", ") || "Remote";
          const jobUrl = `https://wellfound.com/jobs/${job.id}`;
          const jdText = job.description || "";
          if (title) results.push({ title, company, location, url: jobUrl, jdText, yoeRequired: parseYOE(jdText), sponsorship: parseSponsorship(jdText), source: "Wellfound" });
        }
      }
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }
  return results;
}

// ─── SOURCE 5: YC Jobs (Work at a Startup) ───────────────────────────────────
async function scrapeYCJobs(): Promise<ScrapedJob[]> {
  const results: ScrapedJob[] = [];
  try {
    const res = await fetch("https://www.workatastartup.com/jobs?q=designer&role=design&remote=true", {
      headers: { "User-Agent": UA, "Accept": "text/html" }
    });
    if (!res.ok) return results;
    const html = await res.text();
    const $ = cheerio.load(html);
    const nextData = $("script#__NEXT_DATA__").html();
    if (!nextData) return results;
    const data = JSON.parse(nextData);
    const jobs = data?.props?.pageProps?.jobs || [];
    for (const job of jobs.slice(0, 50)) {
      const title = job.title || "";
      const company = job.company?.name || "";
      const location = job.locations?.join(", ") || (job.remote_ok ? "Remote" : "");
      const jobUrl = `https://www.workatastartup.com/jobs/${job.id}`;
      const jdText = job.description || "";
      if (title) results.push({ title, company, location, url: jobUrl, jdText, yoeRequired: parseYOE(jdText), sponsorship: "Unknown", source: "YC Jobs" });
    }
  } catch {}
  return results;
}

// ─── SOURCE 6: Coroflot ──────────────────────────────────────────────────────
async function scrapeCoroflot(): Promise<ScrapedJob[]> {
  const results: ScrapedJob[] = [];
  try {
    const res = await fetch("https://www.coroflot.com/jobs/search/?desc=ux+designer+product+designer&loc=United+States", {
      headers: { "User-Agent": UA }
    });
    if (!res.ok) return results;
    const html = await res.text();
    const $ = cheerio.load(html);

    $(".job-post, .job-listing, [data-job-id], .joblisting").each((_, el) => {
      const titleEl = $(el).find("h2 a, h3 a, .job-title a").first();
      const title = titleEl.text().trim();
      const href = titleEl.attr("href") || "";
      const company = $(el).find(".company, .company-name").first().text().trim();
      const location = $(el).find(".location, .job-location").first().text().trim();
      const fullUrl = href.startsWith("http") ? href : `https://www.coroflot.com${href}`;
      if (title && href) results.push({ title, company, location, url: fullUrl, jdText: "", yoeRequired: "", sponsorship: "Unknown", source: "Coroflot" });
    });
  } catch {}
  return results;
}

// ─── SOURCE 7: Indeed ────────────────────────────────────────────────────────
async function scrapeIndeed(): Promise<ScrapedJob[]> {
  const results: ScrapedJob[] = [];
  const queries = ["ux designer", "product designer", "ui ux designer"];
  for (const q of queries) {
    try {
      const res = await fetch(
        `https://www.indeed.com/jobs?q=${encodeURIComponent(q)}&l=United+States&sort=date&fromage=1`,
        {
          headers: {
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml",
            "Accept-Language": "en-US,en;q=0.9",
            "Accept-Encoding": "gzip, deflate, br",
            "Referer": "https://www.indeed.com/",
          }
        }
      );
      if (!res.ok) continue;
      const html = await res.text();
      const $ = cheerio.load(html);

      // Indeed embeds job data in a script tag
      let jobs: any[] = [];
      $("script").each((_, el) => {
        const content = $(el).html() || "";
        // Try mosaic data
        const mosaicMatch = content.match(/window\.mosaic\.providerData\["mosaic-provider-jobcards"\]\s*=\s*(\{.+?\});/s);
        if (mosaicMatch) {
          try {
            const data = JSON.parse(mosaicMatch[1]);
            jobs = data?.metaData?.mosaicProviderJobCardsModel?.results || [];
          } catch {}
        }
        // Try _initialData
        if (!jobs.length) {
          const initialMatch = content.match(/window\._initialData\s*=\s*(\{.+?\});/s);
          if (initialMatch) {
            try {
              const data = JSON.parse(initialMatch[1]);
              jobs = data?.jobResults?.results || [];
            } catch {}
          }
        }
      });

      // Fallback: parse HTML cards
      if (!jobs.length) {
        $(".job_seen_beacon, .resultContent, .jobsearch-ResultsList > li").each((_, el) => {
          const titleEl = $(el).find("h2.jobTitle a, [data-testid='job-title'] a, h2 a").first();
          const title = titleEl.text().trim();
          const href = titleEl.attr("href") || "";
          const company = $(el).find("[data-testid='company-name'], .companyName").first().text().trim();
          const location = $(el).find("[data-testid='text-location'], .companyLocation").first().text().trim();
          const jobKey = href.match(/jk=([a-z0-9]+)/i)?.[1];
          if (title && jobKey) {
            results.push({
              title, company, location,
              url: `https://www.indeed.com/viewjob?jk=${jobKey}`,
              jdText: "", yoeRequired: "", sponsorship: "Unknown",
              source: "Indeed",
            });
          }
        });
        continue;
      }

      for (const job of jobs.slice(0, 25)) {
        const title = job.title || job.normTitle || "";
        const company = job.company || job.companyName || "";
        const location = job.formattedLocation || job.location || "";
        const jobKey = job.jobkey || job.id || "";
        const jdText = job.snippet || job.description || "";
        if (title && jobKey) {
          results.push({
            title, company, location,
            url: `https://www.indeed.com/viewjob?jk=${jobKey}`,
            jdText, yoeRequired: parseYOE(jdText), sponsorship: parseSponsorship(jdText),
            source: "Indeed",
          });
        }
      }
    } catch {}
    await new Promise(r => setTimeout(r, 800));
  }
  return results;
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const timeRange = searchParams.get("mode") === "manual" ? 86400 : 1800;
  const sourceParam = searchParams.get("source"); // optional: filter to one source

  const existingUrls = await getExistingUrls();
  const seen = new Set<string>();
  const sourceStats: Record<string, { added: number; filtered: number; errors: number }> = {};

  const sources: Array<{ name: string; fn: () => Promise<ScrapedJob[]> }> = [
    { name: "LinkedIn", fn: () => scrapeLinkedIn(timeRange) },
    { name: "AIGA", fn: scrapeAIGA },
    { name: "Dribbble", fn: scrapeDribbble },
    { name: "Wellfound", fn: scrapeWellfound },
    { name: "YC Jobs", fn: scrapeYCJobs },
    { name: "Coroflot", fn: scrapeCoroflot },
    { name: "Indeed", fn: scrapeIndeed },
  ].filter(s => !sourceParam || s.name.toLowerCase() === sourceParam.toLowerCase());

  let totalAdded = 0;
  let totalFiltered = 0;

  for (const source of sources) {
    sourceStats[source.name] = { added: 0, filtered: 0, errors: 0 };
    let jobs: ScrapedJob[] = [];
    try {
      jobs = await source.fn();
    } catch {
      sourceStats[source.name].errors++;
      continue;
    }

    for (const job of jobs) {
      const normUrl = normalizeUrl(job.url);
      if (seen.has(normUrl) || existingUrls.has(normUrl)) continue;
      seen.add(normUrl);

      const titleLower = job.title.toLowerCase();
      const companyLower = job.company.toLowerCase();
      if (SKIP_TITLE_KEYWORDS.some(k => titleLower.includes(k)) ||
          SKIP_COMPANY_KEYWORDS.some(k => companyLower.includes(k))) {
        sourceStats[source.name].filtered++;
        totalFiltered++;
        continue;
      }
      if (job.jdText && SKIP_YOE_PATTERNS.some(p => p.test(job.jdText))) {
        sourceStats[source.name].filtered++;
        totalFiltered++;
        continue;
      }

      try {
        await saveToNotion(job);
        sourceStats[source.name].added++;
        totalAdded++;
      } catch {
        sourceStats[source.name].errors++;
      }
    }
  }

  return NextResponse.json({ totalAdded, totalFiltered, sources: sourceStats });
}
