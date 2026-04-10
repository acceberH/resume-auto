import { NextRequest, NextResponse } from "next/server";
import * as cheerio from "cheerio";

function extractJobId(url: string): string | null {
  // /jobs/view/1234567890
  const viewMatch = url.match(/jobs\/view\/(?:[^/?]+-)?(\d{8,})/);
  if (viewMatch) return viewMatch[1];

  // ?currentJobId=1234567890  (collections, recommended, search pages)
  const paramMatch = url.match(/[?&]currentJobId=(\d+)/);
  if (paramMatch) return paramMatch[1];

  // any standalone 8+ digit number in the URL
  const anyMatch = url.match(/[^\d](\d{8,})[^\d]/);
  if (anyMatch) return anyMatch[1];

  return null;
}

export async function POST(req: NextRequest) {
  const { url } = await req.json();

  const jobId = extractJobId(url);
  if (!jobId) {
    return NextResponse.json({ error: "Couldn't find a job ID in this URL. Try opening a specific job posting and copying that URL." }, { status: 400 });
  }

  const res = await fetch(
    `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`,
    {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
    }
  );

  if (!res.ok) {
    return NextResponse.json(
      { error: `LinkedIn returned ${res.status}. Try again or add manually.` },
      { status: 502 }
    );
  }

  const html = await res.text();
  const $ = cheerio.load(html);

  const company =
    $(".topcard__org-name-link").text().trim() ||
    $("[data-tracking-control-name='public_jobs_topcard-org-name']").text().trim() ||
    $(".topcard__flavor").first().text().trim();

  const role =
    $(".topcard__title").text().trim() ||
    $("h1.top-card-layout__title").text().trim() ||
    $("h1").first().text().trim();

  const location =
    $(".topcard__flavor--bullet").text().trim() ||
    $(".topcard__flavor").eq(1).text().trim();

  const jdText =
    $(".description__text").text().trim() ||
    $(".show-more-less-html__markup").text().trim();

  const yoeRequired = parseYOE(jdText);
  const sponsorship = parseSponsorship(jdText);

  return NextResponse.json({
    company: company || "",
    role: role || "",
    location: location || "",
    url,
    title: `${role} @ ${company}`,
    jdText: jdText.slice(0, 2000),
    yoeRequired,
    sponsorship,
    notes: "",
  });
}

function parseYOE(text: string): string {
  const t = text.toLowerCase();

  // patterns like "3-5 years", "3 to 5 years"
  const rangeMatch = t.match(/(\d+)\s*[-–to]+\s*(\d+)\s*\+?\s*years?/);
  if (rangeMatch) return `${rangeMatch[1]}-${rangeMatch[2]} yrs`;

  // patterns like "5+ years", "3+ years of experience"
  const plusMatch = t.match(/(\d+)\+\s*years?/);
  if (plusMatch) return `${plusMatch[1]}+ yrs`;

  // patterns like "at least 3 years", "minimum 3 years"
  const minMatch = t.match(/(?:at least|minimum|min\.?)\s*(\d+)\s*years?/);
  if (minMatch) return `${minMatch[1]}+ yrs`;

  // plain "X years of experience"
  const plainMatch = t.match(/(\d+)\s*years?\s+of\s+(?:relevant\s+)?experience/);
  if (plainMatch) return `${plainMatch[1]}+ yrs`;

  return "";
}

function parseSponsorship(text: string): "Yes" | "No" | "Unknown" {
  const t = text.toLowerCase();

  const noPatterns = [
    "sponsorship not available",
    "unable to sponsor",
    "not able to sponsor",
    "cannot sponsor",
    "no sponsorship",
    "must be authorized to work",
    "must be legally authorized",
    "without sponsorship",
    "will not sponsor",
    "does not sponsor",
  ];
  if (noPatterns.some(p => t.includes(p))) return "No";

  const yesPatterns = [
    "visa sponsorship",
    "h1b sponsor",
    "h-1b sponsor",
    "will sponsor",
    "open to sponsoring",
    "sponsorship available",
    "we sponsor",
  ];
  if (yesPatterns.some(p => t.includes(p))) return "Yes";

  return "Unknown";
}
