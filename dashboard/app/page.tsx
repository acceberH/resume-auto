"use client";

import { useEffect, useState, useMemo } from "react";
import { Job, JobStatus, SponsorshipStatus } from "@/lib/notion";

const STATUS_COLORS: Record<string, string> = {
  New: "bg-gray-100 text-gray-600",
  Tailored: "bg-blue-100 text-blue-700",
  "Ready to Apply": "bg-purple-100 text-purple-700",
  Applied: "bg-yellow-100 text-yellow-700",
  Interview: "bg-orange-100 text-orange-700",
  Offer: "bg-green-100 text-green-700",
  Rejected: "bg-red-100 text-red-700",
  Ghosted: "bg-gray-200 text-gray-500",
};

const SPONSORSHIP_BADGE: Record<string, string> = {
  Yes: "bg-green-100 text-green-700",
  No: "bg-red-100 text-red-600",
  Unknown: "bg-gray-100 text-gray-500",
};

const SPONSORSHIP_ICON: Record<string, string> = {
  Yes: "✅",
  No: "❌",
  Unknown: "❓",
};

const ALL_STATUSES: JobStatus[] = [
  "New", "Tailored", "Ready to Apply", "Applied", "Interview", "Offer", "Rejected", "Ghosted",
];

type ExtractedJob = {
  company: string;
  role: string;
  location: string;
  url: string;
  title: string;
  jdText: string;
  yoeRequired: string;
  sponsorship: SponsorshipStatus;
  notes: string;
};

function formatDateLabel(dateStr: string): string {
  const date = new Date(dateStr + "T00:00:00");
  const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayStr = yesterday.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

  if (dateStr === todayStr) return "Today";
  if (dateStr === yesterdayStr) return "Yesterday";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export default function Dashboard() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [filterStatus, setFilterStatus] = useState<string>("All");
  const [activeDate, setActiveDate] = useState<string>("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);

  // Add modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [urlInput, setUrlInput] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [extractError, setExtractError] = useState("");
  const [extracted, setExtracted] = useState<ExtractedJob | null>(null);
  const [saving, setSaving] = useState(false);

  async function fetchJobs() {
    setLoading(true);
    const res = await fetch("/api/jobs");
    setJobs(await res.json());
    setLoading(false);
  }

  useEffect(() => { fetchJobs(); }, []);

  // Unique sorted dates (newest first)
  const dateTabs = useMemo(() => {
    const dates = [...new Set(jobs.map(j => j.dateFound).filter(Boolean) as string[])];
    return dates.sort((a, b) => b.localeCompare(a));
  }, [jobs]);

  // Jobs filtered by date tab + status pill
  const filtered = useMemo(() => {
    let result = jobs;
    if (activeDate !== "all") result = result.filter(j => j.dateFound === activeDate);
    if (filterStatus !== "All") result = result.filter(j => j.status === filterStatus);
    return result;
  }, [jobs, activeDate, filterStatus]);

  async function handleStatusChange(id: string, status: JobStatus) {
    setJobs(jobs.map(j => j.id === id ? { ...j, status } : j));
    await fetch(`/api/jobs/${id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
  }

  function toggleSelect(id: string) {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selected.size === filtered.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filtered.map(j => j.id)));
    }
  }

  async function handleApplySelected() {
    if (selected.size === 0) return;
    setApplying(true);
    await fetch("/api/jobs/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: Array.from(selected) }),
    });
    setJobs(jobs.map(j => selected.has(j.id) ? { ...j, status: "Ready to Apply" } : j));
    setSelected(new Set());
    setApplying(false);
  }

  async function handleExtract(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setExtracting(true);
    setExtractError("");
    setExtracted(null);
    const res = await fetch("/api/jobs/extract", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: urlInput }),
    });
    const data = await res.json();
    setExtracting(false);
    if (!res.ok) setExtractError(data.error || "Failed to extract");
    else setExtracted(data);
  }

  async function handleSave() {
    if (!extracted) return;
    setSaving(true);
    const res = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(extracted),
    });
    const newJob = await res.json();
    setJobs([newJob, ...jobs]);
    setSaving(false);
    closeModal();
  }

  function closeModal() {
    setShowAddModal(false);
    setUrlInput("");
    setExtracted(null);
    setExtractError("");
  }

  const counts = ALL_STATUSES.reduce((acc, s) => {
    const base = activeDate !== "all" ? jobs.filter(j => j.dateFound === activeDate) : jobs;
    acc[s] = base.filter(j => j.status === s).length;
    return acc;
  }, {} as Record<string, number>);

  const dateJobCount = (date: string) => jobs.filter(j => j.dateFound === date).length;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">Job Search Dashboard</h1>
          <p className="text-sm text-gray-500">
            {jobs.length} jobs tracked · <span className="text-violet-600">{jobs.filter(j => j.jobType === "Intern").length} intern</span> · {jobs.filter(j => j.jobType === "Full-time").length} full-time
          </p>
        </div>
        <div className="flex gap-2 items-center">
          {selected.size > 0 && (
            <button
              onClick={handleApplySelected}
              disabled={applying}
              className="px-4 py-2 bg-purple-600 text-white text-sm rounded-lg hover:bg-purple-700 disabled:opacity-50 font-medium"
            >
              {applying ? "Queuing..." : `Apply Selected (${selected.size})`}
            </button>
          )}
          <button
            onClick={() => setShowAddModal(true)}
            className="px-4 py-2 bg-black text-white text-sm rounded-lg hover:bg-gray-800"
          >
            + Add Job
          </button>
          <button
            onClick={async () => {
              setSyncing(true);
              await fetch("/api/scrape?mode=manual");
              await fetchJobs();
              setSyncing(false);
            }}
            disabled={syncing}
            className="px-4 py-2 border border-gray-200 text-sm rounded-lg hover:bg-gray-50 disabled:opacity-50"
          >
            {syncing ? "Syncing..." : "↻ Sync"}
          </button>
        </div>
      </div>

      {/* Date tabs */}
      <div className="bg-white border-b border-gray-100 px-6 flex gap-0 overflow-x-auto">
        <button
          onClick={() => setActiveDate("all")}
          className={`px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
            activeDate === "all"
              ? "border-black text-black"
              : "border-transparent text-gray-400 hover:text-gray-600"
          }`}
        >
          All dates
          <span className="ml-1.5 text-xs text-gray-400">({jobs.length})</span>
        </button>
        {dateTabs.map(date => (
          <button
            key={date}
            onClick={() => setActiveDate(date)}
            className={`px-4 py-3 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
              activeDate === date
                ? "border-black text-black"
                : "border-transparent text-gray-400 hover:text-gray-600"
            }`}
          >
            {formatDateLabel(date)}
            <span className="ml-1.5 text-xs text-gray-400">({dateJobCount(date)})</span>
          </button>
        ))}
      </div>

      {/* Status filter pills */}
      <div className="px-6 py-3 flex gap-2 overflow-x-auto">
        <button
          onClick={() => setFilterStatus("All")}
          className={`px-3 py-1.5 rounded-full text-sm font-medium whitespace-nowrap ${filterStatus === "All" ? "bg-black text-white" : "bg-white border border-gray-200 text-gray-600 hover:bg-gray-50"}`}
        >
          All ({activeDate === "all" ? jobs.length : dateJobCount(activeDate)})
        </button>
        {ALL_STATUSES.map(s => (
          <button
            key={s}
            onClick={() => setFilterStatus(s)}
            className={`px-3 py-1.5 rounded-full text-sm font-medium whitespace-nowrap ${filterStatus === s ? "bg-black text-white" : `${STATUS_COLORS[s]} hover:opacity-80`}`}
          >
            {s} ({counts[s] || 0})
          </button>
        ))}
      </div>

      {/* Jobs table */}
      <div className="px-6 pb-6">
        {loading ? (
          <div className="text-center py-20 text-gray-400">Loading...</div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-20 text-gray-400">No jobs found.</div>
        ) : (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-100 text-gray-500 text-xs uppercase tracking-wide bg-gray-50">
                  <th className="px-4 py-3 w-8">
                    <input
                      type="checkbox"
                      checked={selected.size === filtered.length && filtered.length > 0}
                      onChange={toggleSelectAll}
                      className="rounded"
                    />
                  </th>
                  <th className="text-left px-4 py-3 font-medium">Company</th>
                  <th className="text-left px-4 py-3 font-medium">Role</th>
                  <th className="text-left px-4 py-3 font-medium">Location</th>
                  <th className="text-left px-4 py-3 font-medium">YOE</th>
                  <th className="text-left px-4 py-3 font-medium">Sponsor</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-left px-4 py-3 font-medium">Score</th>
                  <th className="text-left px-4 py-3 font-medium">Found</th>
                  <th className="text-left px-4 py-3 font-medium">Email</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(job => (
                  <tr
                    key={job.id}
                    className={`border-b border-gray-50 hover:bg-blue-50/30 transition-colors ${selected.has(job.id) ? "bg-purple-50" : ""}`}
                  >
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={selected.has(job.id)}
                        onChange={() => toggleSelect(job.id)}
                        className="rounded"
                      />
                    </td>
                    <td className="px-4 py-3 font-medium text-gray-900">
                      {job.url ? (
                        <a href={job.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                          {job.company || job.title}
                        </a>
                      ) : (
                        job.company || job.title
                      )}
                    </td>
                    <td className="px-4 py-3 text-gray-600">
                      <div className="flex items-center gap-1.5">
                        <span>{job.role}</span>
                        {job.jobType === "Intern" && (
                          <span className="text-xs font-medium px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700 whitespace-nowrap">Intern</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">{job.location}</td>
                    <td className="px-4 py-3">
                      {job.yoeRequired ? (
                        <span className="text-xs font-medium text-gray-700 bg-gray-100 px-2 py-0.5 rounded-full">
                          {job.yoeRequired}
                        </span>
                      ) : (
                        <span className="text-gray-300 text-xs">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {job.sponsorship ? (
                        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${SPONSORSHIP_BADGE[job.sponsorship]}`}>
                          {SPONSORSHIP_ICON[job.sponsorship]} {job.sponsorship}
                        </span>
                      ) : (
                        <span className="text-gray-300 text-xs">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={job.status ?? "New"}
                        onChange={e => handleStatusChange(job.id, e.target.value as JobStatus)}
                        className={`px-2 py-1 rounded-full text-xs font-medium border-0 cursor-pointer ${STATUS_COLORS[job.status ?? "New"]}`}
                      >
                        {ALL_STATUSES.map(s => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      {job.score != null ? (
                        <span className={`text-xs font-medium ${job.score >= 80 ? "text-green-600" : job.score >= 60 ? "text-yellow-600" : "text-gray-400"}`}>
                          {job.score}
                        </span>
                      ) : <span className="text-gray-300 text-xs">—</span>}
                    </td>
                    <td className="px-4 py-3 text-gray-400 text-xs whitespace-nowrap">
                      {job.dateFound ? formatDateLabel(job.dateFound) : <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs max-w-[180px] truncate">
                      {job.emailSummary || <span className="text-gray-300">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Job Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={e => { if (e.target === e.currentTarget) closeModal(); }}>
          <div className="bg-white rounded-xl shadow-xl p-6 w-full max-w-md">
            <h2 className="text-lg font-semibold mb-1">Add Job</h2>
            <p className="text-sm text-gray-500 mb-4">Paste a LinkedIn job URL to auto-fill</p>

            {!extracted ? (
              <form onSubmit={handleExtract} className="space-y-3">
                <input
                  type="url"
                  required
                  placeholder="https://www.linkedin.com/jobs/view/..."
                  value={urlInput}
                  onChange={e => setUrlInput(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-black"
                />
                {extractError && <p className="text-xs text-red-500">{extractError}</p>}
                <div className="flex gap-2">
                  <button type="submit" disabled={extracting} className="flex-1 bg-black text-white py-2 rounded-lg text-sm hover:bg-gray-800 disabled:opacity-50">
                    {extracting ? "Extracting..." : "Extract Info"}
                  </button>
                  <button type="button" onClick={closeModal} className="flex-1 border border-gray-200 py-2 rounded-lg text-sm hover:bg-gray-50">
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <div className="bg-gray-50 rounded-lg p-4 space-y-2.5 text-sm">
                  {[
                    { key: "company", label: "Company" },
                    { key: "role", label: "Role" },
                    { key: "location", label: "Location" },
                  ].map(({ key, label }) => (
                    <div key={key} className="flex gap-2 items-center">
                      <span className="text-gray-400 w-20 shrink-0 text-xs">{label}</span>
                      <input
                        className="flex-1 bg-white border border-gray-200 rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-black"
                        value={(extracted as any)[key]}
                        onChange={e => setExtracted({ ...extracted, [key]: e.target.value })}
                      />
                    </div>
                  ))}
                  <div className="flex gap-2 items-center">
                    <span className="text-gray-400 w-20 shrink-0 text-xs">YOE</span>
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${extracted.yoeRequired ? "bg-gray-100 text-gray-700" : "text-gray-400"}`}>
                      {extracted.yoeRequired || "Not specified"}
                    </span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <span className="text-gray-400 w-20 shrink-0 text-xs">Sponsor</span>
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${SPONSORSHIP_BADGE[extracted.sponsorship]}`}>
                      {SPONSORSHIP_ICON[extracted.sponsorship]} {extracted.sponsorship}
                    </span>
                  </div>
                  <div className="flex gap-2 items-center">
                    <span className="text-gray-400 w-20 shrink-0 text-xs">Notes</span>
                    <input
                      className="flex-1 bg-white border border-gray-200 rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-black"
                      placeholder="optional"
                      value={extracted.notes}
                      onChange={e => setExtracted({ ...extracted, notes: e.target.value })}
                    />
                  </div>
                </div>
                <div className="flex gap-2">
                  <button onClick={handleSave} disabled={saving} className="flex-1 bg-black text-white py-2 rounded-lg text-sm hover:bg-gray-800 disabled:opacity-50">
                    {saving ? "Saving..." : "Save to Notion"}
                  </button>
                  <button onClick={() => setExtracted(null)} className="flex-1 border border-gray-200 py-2 rounded-lg text-sm hover:bg-gray-50">
                    Back
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
