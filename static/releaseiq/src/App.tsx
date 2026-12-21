import { useCallback, useEffect, useMemo, useState } from "react";
import { openExternal, openRovo } from "./api";
import { api, detectEnvironment, type ActionPreview, type ActionRequest, type ActionType, type Finding, type InvestigationResult, type Mode, type ProjectRef, type ReleaseRef, type ScoringSettings, type Severity } from "./api";

type Page = "dashboard" | "investigation" | "evidence" | "actions" | "settings";
const PAGES: { id: Page; label: string; hint: string }[] = [
  { id: "dashboard", label: "Dashboard", hint: "Release confidence at a glance" },
  { id: "investigation", label: "Investigation", hint: "Findings and risk details" },
  { id: "evidence", label: "Evidence trail", hint: "Sources and traceability" },
  { id: "actions", label: "Action Center", hint: "Confirmed Jira updates" },
  { id: "settings", label: "Settings", hint: "Scoring weights" },
];

function errMsg(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

function ExtLink({ href, children, demo }: { href?: string; children: React.ReactNode; demo?: boolean }) {
  if (!href) return <span>{children}</span>;
  if (demo || href.includes("demo.releaseiq.example"))
    return (
      <span className="demo-link" title="Simulated demo link — not a real Jira or Confluence item">
        {children} <span aria-hidden="true">◇</span>
      </span>
    );
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        openExternal(href);
        // handled by openExternal
      }}
    >
      {children}
    </a>
  );
}

function SeverityBadge({ s }: { s: Severity | string }) {
  return <span className={"badge sev-" + s.toLowerCase()}>{s}</span>;
}

function Logo() {
  return (
    <svg viewBox="0 0 64 64" width="36" height="36" aria-hidden="true">
      <defs>
        <linearGradient id="riq-logo-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#365CF5" />
          <stop offset="1" stopColor="#8057E8" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="url(#riq-logo-bg)" />
      <path d="M15 50 H49" stroke="#FFFFFF" strokeOpacity="0.45" strokeWidth="3" strokeLinecap="round" />
      <path d="M15 43 L27 30 L35 37 L49 19" fill="none" stroke="#FFFFFF" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="49" cy="19" r="5.5" fill="#FFFFFF" />
      <circle cx="49" cy="19" r="2.5" fill="#38BDF8" />
    </svg>
  );
}

function ScoreRing({ score, risk }: { score: number; risk: string }) {
  const r = 54;
  const c = 2 * Math.PI * r;
  return (
    <div className={"ring risk-" + risk.toLowerCase()} role="img" aria-label={"Release confidence " + score + " out of 100, risk " + risk}>
      <svg viewBox="0 0 128 128">
        <circle cx="64" cy="64" r={r} className="ring-bg" />
        <circle cx="64" cy="64" r={r} className="ring-fg" strokeDasharray={c} strokeDashoffset={c * (1 - score / 100)} />
      </svg>
      <div className="ring-text">
        <strong>{score}</strong>
        <span>/ 100</span>
      </div>
    </div>
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [forge, setForge] = useState(false);
  const [page, setPage] = useState<Page>(() => {
    const h = typeof window !== "undefined" ? window.location.hash.replace("#", "") : "";
    return (PAGES.some((p) => p.id === h) ? h : "dashboard") as Page;
  });
  const [mode, setMode] = useState<Mode>("connected");
  const [projects, setProjects] = useState<ProjectRef[]>([]);
  const [projectKey, setProjectKey] = useState<string>("");
  const [releases, setReleases] = useState<ReleaseRef[]>([]);
  const [releaseId, setReleaseId] = useState<string>("");
  const [data, setData] = useState<InvestigationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [selectedFinding, setSelectedFinding] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [actionPrefill, setActionPrefill] = useState<Partial<ActionRequest> | null>(null);
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    detectEnvironment().then((f) => {
      setForge(f);
      if (!f) setMode("demo");
      setReady(true);
    });
  }, []);

  const notify = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 5000);
  };

  // Load projects when mode changes
  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setProjectsError(null);
    setProjects([]);
    setProjectKey("");
    setData(null);
    api
      .listProjects(mode)
      .then((r) => {
        if (cancelled) return;
        setProjects(r.projects);
        if (r.projects.length) setProjectKey(r.projects[0].key);
      })
      .catch((e) => !cancelled && setProjectsError(errMsg(e)));
    return () => {
      cancelled = true;
    };
  }, [mode, ready]);

  // Load releases when project changes
  useEffect(() => {
    if (!projectKey) return;
    let cancelled = false;
    setReleases([]);
    setReleaseId("");
    api
      .listReleases(mode, projectKey)
      .then((r) => {
        if (cancelled) return;
        setReleases(r.versions);
        const next = r.versions.filter((v) => !v.released && !v.archived).sort((a, b) => (a.releaseDate ?? "9999").localeCompare(b.releaseDate ?? "9999"))[0];
        setReleaseId(next ? next.id : "__all__");
      })
      .catch((e) => !cancelled && setError(errMsg(e)));
    return () => {
      cancelled = true;
    };
  }, [projectKey, mode]);

  const runAnalysis = useCallback(async () => {
    if (!projectKey || !releaseId) return;
    setLoading(true);
    setError(null);
    try {
      const r = await api.analyze(mode, projectKey, releaseId);
      setData(r);
      setSelectedFinding(null);
    } catch (e) {
      setError(errMsg(e));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [mode, projectKey, releaseId]);

  useEffect(() => {
    runAnalysis();
  }, [runAnalysis]);

  const openFinding = (id: string) => {
    setSelectedFinding(id);
    setPage("investigation");
  };

  const startAction = (prefill: Partial<ActionRequest>) => {
    setActionPrefill(prefill);
    setPage("actions");
  };

  const askRovo = async (prompt: string) => {
    const err = await openRovo(prompt);
    if (err) notify(err);
  };

  const releaseName = releases.find((r) => r.id === releaseId)?.name;
  const isDemo = (data?.mode ?? mode) === "demo";

  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <aside className={"sidebar" + (navOpen ? " open" : "")}>
        <div className="brand">
          <Logo />
          <div>
            <div className="brand-name">ReleaseIQ</div>
            <div className="brand-tag">Intelligence behind every release.</div>
          </div>
        </div>
        <nav aria-label="ReleaseIQ sections">
          {PAGES.map((p) => (
            <button
              key={p.id}
              className={"nav-item" + (page === p.id ? " active" : "")}
              aria-current={page === p.id ? "page" : undefined}
              onClick={() => {
                setPage(p.id);
                setNavOpen(false);
              }}
            >
              <span>{p.label}</span>
              <small>{p.hint}</small>
            </button>
          ))}
        </nav>
        <div className="side-card">
          <div className="side-label">Workspace</div>
          <div className="mode-switch" role="radiogroup" aria-label="Workspace mode">
            <button role="radio" aria-checked={mode === "connected"} className={mode === "connected" ? "on" : ""} onClick={() => setMode("connected")}>
              Connected
            </button>
            <button role="radio" aria-checked={mode === "demo"} className={mode === "demo" ? "on" : ""} onClick={() => setMode("demo")}>
              Demo
            </button>
          </div>
          <p className="muted small">{mode === "demo" ? "Simulated sample project. Nothing is read from or written to your Jira." : "Reads your Jira and Confluence as you, with your permissions."}</p>
        </div>
        <button className="btn ai full" onClick={() => askRovo("Are we ready to ship " + (releaseName ?? "this release") + " in project " + projectKey + "?")}>
          Ask Release Investigator
        </button>
      </aside>

      <div className="content">
        <header className="topbar">
          <button className="btn ghost menu-btn" aria-label="Toggle navigation" aria-expanded={navOpen} onClick={() => setNavOpen((v) => !v)}>
            ☰
          </button>
          <div className="selectors">
            <label>
              <span>Project</span>
              <select value={projectKey} onChange={(e) => setProjectKey(e.target.value)} disabled={!projects.length}>
                {!projects.length && <option value="">No projects</option>}
                {projects.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name} ({p.key})
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>Release</span>
              <select value={releaseId} onChange={(e) => setReleaseId(e.target.value)} disabled={!projectKey}>
                {releases.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {v.released ? " (released)" : v.releaseDate ? " · " + v.releaseDate : ""}
                  </option>
                ))}
                <option value="__all__">All project issues</option>
              </select>
            </label>
            <button className="btn primary" onClick={runAnalysis} disabled={loading || !projectKey}>
              {loading ? "Investigating…" : "Re-run investigation"}
            </button>
          </div>
          <span className={"mode-pill " + (isDemo ? "demo" : "live")}>{isDemo ? "Demo Workspace · simulated" : "Connected Workspace · live"}</span>
        </header>

        {!forge && ready && (
          <div className="banner info" role="status">
            Local preview outside Forge: showing the simulated Demo Workspace through the same investigation engine. Connected Jira data is only available inside Jira.
          </div>
        )}
        {isDemo && (
          <div className="banner demo" role="status">
            <strong>Demo Workspace — simulated data.</strong> Payments Platform “Checkout 4.2” is a sample. It is not your Jira data.
          </div>
        )}

        <main id="main" tabIndex={-1}>
          {projectsError && (
            <div className="banner error" role="alert">
              Could not load projects: {projectsError}{" "}
              {mode === "connected" && (
                <button className="btn small" onClick={() => setMode("demo")}>
                  Open Demo Workspace
                </button>
              )}
            </div>
          )}
          {!projectsError && ready && !projects.length && mode === "connected" && <div className="empty">No Jira projects are visible to you.</div>}
          {error && (
            <div className="banner error" role="alert">
              Investigation failed: {error}{" "}
              <button className="btn small" onClick={runAnalysis}>
                Try again
              </button>
            </div>
          )}
          {loading && !data && (
            <div className="loading" role="status" aria-live="polite">
              <div className="spinner" /> Investigating release…
            </div>
          )}
          {data && page === "dashboard" && <Dashboard data={data} onFinding={openFinding} onAction={startAction} go={(p) => setPage(p)} />}
          {data && page === "investigation" && <Investigation data={data} selected={selectedFinding} onSelect={setSelectedFinding} onAction={startAction} />}
          {data && page === "evidence" && <EvidenceTrail data={data} onFinding={openFinding} />}
          {page === "actions" && (
            <ActionCenter mode={mode} projectKey={projectKey} releaseId={releaseId} data={data} prefill={actionPrefill} clearPrefill={() => setActionPrefill(null)} onDone={runAnalysis} notify={notify} />
          )}
          {page === "settings" && <Settings onSaved={runAnalysis} notify={notify} />}
          {!data && !loading && !error && page !== "actions" && page !== "settings" && !projectsError && <div className="empty">Select a project and release to investigate.</div>}
        </main>
        <footer className="foot">ReleaseIQ provides decision support, not a guarantee. Findings cite the Jira and Confluence data that was actually read.</footer>
      </div>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

function SourceStrip({ data }: { data: InvestigationResult }) {
  return (
    <ul className="sources" aria-label="Sources checked">
      {data.sources.map((s) => (
        <li key={s.source} className={"src src-" + s.status} title={s.detail}>
          <span className="dot" /> {s.source.replace(/_/g, " ")}: {s.status.replace("_", " ")}
        </li>
      ))}
    </ul>
  );
}

function Dashboard({ data, onFinding, onAction, go }: { data: InvestigationResult; onFinding: (id: string) => void; onAction: (p: Partial<ActionRequest>) => void; go: (p: Page) => void }) {
  const s = data.stats;
  const demo = data.mode === "demo";
  const tiles = [
    { label: "Issues done", value: s.totalIssues ? s.doneIssues + " / " + s.totalIssues : "0", sub: s.completionPercent == null ? "No issues" : s.completionPercent + "% complete" },
    { label: "Outstanding blockers", value: s.blockers, sub: "blocked open issues" },
    { label: "Unresolved decisions", value: s.unresolvedDecisions, sub: "Confluence + Jira" },
    { label: "Requirements coverage", value: s.requirementCoveragePercent == null ? "—" : s.requirementCoveragePercent + "%", sub: s.requirementCoveragePercent == null ? "Not assessed" : s.requirementsImplemented + " / " + s.requirementsTotal + " implemented" },
    { label: "Unresolved dependencies", value: s.unresolvedDependencies, sub: "upstream work not done" },
    { label: "Unassigned open", value: s.unassignedOpen, sub: s.overdueOpen + " overdue" },
  ];
  const change = data.score.change;
  return (
    <>
      <section className="hero card">
        <ScoreRing score={data.score.score} risk={data.score.risk} />
        <div className="hero-text">
          <div className="eyebrow">
            {data.project.name} · {data.release ? data.release.name : "All project issues"}
            {data.release?.releaseDate ? " · target " + data.release.releaseDate : ""}
          </div>
          <h1>
            Release confidence <span className={"risk-label risk-" + data.score.risk.toLowerCase()}>{data.score.risk} risk</span>
          </h1>
          <p>{data.score.riskReason}</p>
          {s.completionPercent != null && s.completionPercent >= 80 && data.score.risk === "Critical" && (
            <p className="callout">
              {s.completionPercent}% of issues are Done, yet ReleaseIQ rates this release Critical. Status alone hides the risks below.
            </p>
          )}
          {change && (
            <p className="muted small">
              Since previous analysis ({new Date(change.previousAt).toLocaleString()}): {change.previousScore} → {data.score.score} ({change.delta > 0 ? "+" : ""}
              {change.delta}). {change.reasons.join(" ")}
            </p>
          )}
          <SourceStrip data={data} />
        </div>
      </section>

      <section className="tiles" aria-label="Release metrics">
        {tiles.map((t) => (
          <div className="tile card" key={t.label}>
            <div className="tile-label">{t.label}</div>
            <div className="tile-value">{t.value}</div>
            <div className="muted small">{t.sub}</div>
          </div>
        ))}
      </section>

      <div className="grid-2">
        <section className="card">
          <div className="card-head">
            <h2>Why this score</h2>
            <button className="btn link" onClick={() => go("evidence")}>Evidence trail →</button>
          </div>
          <FactorList data={data} />
          <p className="muted small">{data.score.formula}</p>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Top findings</h2>
            <button className="btn link" onClick={() => go("investigation")}>All findings →</button>
          </div>
          {data.findings.length === 0 ? (
            <p className="empty">No findings. Nothing in the data read suggests a release risk.</p>
          ) : (
            <ul className="finding-list">
              {data.findings.slice(0, 5).map((f) => (
                <li key={f.id}>
                  <button className="finding-row" onClick={() => onFinding(f.id)}>
                    <SeverityBadge s={f.severity} />
                    <span>{f.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="grid-2">
        <section className="card">
          <h2>Recommended next actions</h2>
          {data.nextActions.length === 0 ? (
            <p className="empty">No recommended actions.</p>
          ) : (
            <ol className="next">
              {data.nextActions.map((a) => (
                <li key={a.id}>
                  <SeverityBadge s={a.severity} />
                  <div>
                    <div>{a.title}</div>
                    <div className="muted small">Because: {a.reason}</div>
                  </div>
                  <div className="row-actions">
                    <button className="btn small" onClick={() => onFinding(a.findingId)}>
                      Evidence
                    </button>
                    {a.suggestedAction && (
                      <button
                        className="btn small"
                        onClick={() =>
                          onAction({
                            type: a.suggestedAction,
                            issueKey: a.suggestedAction === "assign_issue" ? data.findings.find((f) => f.id === a.findingId)?.affectedIssues[0] : a.issueKey,
                            summary: a.suggestedAction === "create_follow_up" ? "Follow up: " + a.reason : a.reason,
                          })
                        }
                      >
                        Act
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="card">
          <h2>Recent project activity</h2>
          {data.recentActivity.length === 0 ? (
            <p className="empty">No issues in scope.</p>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Issue</th>
                  <th>Status</th>
                  <th>Assignee</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {data.recentActivity.map((r) => (
                  <tr key={r.key}>
                    <td>
                      <ExtLink href={r.url} demo={demo}>{r.key}</ExtLink> <span className="muted">{r.summary}</span>
                    </td>
                    <td>{r.statusName}</td>
                    <td>{r.assignee ?? <span className="warn">Unassigned</span>}</td>
                    <td>{new Date(r.updated).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <section className="card">
        <h2>Dependencies and ownership</h2>
        <Dependencies data={data} />
      </section>
    </>
  );
}

function FactorList({ data }: { data: InvestigationResult }) {
  const max = Math.max(1, ...data.score.factors.map((f) => f.deduction));
  return (
    <ul className="factors">
      {data.score.factors.map((f) => (
        <li key={f.key}>
          <div className="factor-top">
            <span>{f.label}</span>
            <span className="muted small">weight {f.weight}</span>
            <strong>{f.assessed ? "−" + f.deduction : "n/a"}</strong>
          </div>
          <div className="bar" aria-hidden="true">
            <div className="bar-fill" style={{ width: (f.assessed ? (f.deduction / max) * 100 : 0) + "%" }} />
          </div>
          <div className="muted small">{f.explanation}</div>
        </li>
      ))}
    </ul>
  );
}

function Dependencies({ data }: { data: InvestigationResult }) {
  const demo = data.mode === "demo";
  const owner = (k: string) => data.issuesIndex.find((i) => i.key === k)?.assignee?.displayName ?? "—";
  const url = (k: string) => data.issuesIndex.find((i) => i.key === k)?.url;
  if (!data.dependencies.length) return <p className="empty">No blocking or dependency links found between issues in scope.</p>;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Issue</th>
          <th>Relationship</th>
          <th>Depends on</th>
          <th>Owner</th>
          <th>State</th>
        </tr>
      </thead>
      <tbody>
        {data.dependencies.map((d, i) => (
          <tr key={i}>
            <td><ExtLink href={url(d.from) ?? d.fromUrl} demo={demo}>{d.from}</ExtLink></td>
            <td>{d.phrase}</td>
            <td><ExtLink href={url(d.to)} demo={demo}>{d.to}</ExtLink></td>
            <td>{owner(d.from)}</td>
            <td>{d.resolved ? <span className="ok">Resolved</span> : <span className="warn">Unresolved</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Investigation({ data, selected, onSelect, onAction }: { data: InvestigationResult; selected: string | null; onSelect: (id: string | null) => void; onAction: (p: Partial<ActionRequest>) => void }) {
  const [sev, setSev] = useState<string>("all");
  const [cat, setCat] = useState<string>("all");
  const cats = useMemo(() => [...new Set(data.findings.map((f) => f.category))], [data]);
  const list = data.findings.filter((f) => (sev === "all" || f.severity === sev) && (cat === "all" || f.category === cat));
  const current = data.findings.find((f) => f.id === selected) ?? list[0] ?? null;
  return (
    <div className="split">
      <section className="card">
        <div className="card-head">
          <h2>Investigation findings ({list.length})</h2>
        </div>
        <div className="filters">
          <label>
            <span>Severity</span>
            <select value={sev} onChange={(e) => setSev(e.target.value)}>
              <option value="all">All</option>
              {["critical", "high", "medium", "low"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Category</span>
            <select value={cat} onChange={(e) => setCat(e.target.value)}>
              <option value="all">All</option>
              {cats.map((c) => (
                <option key={c} value={c}>
                  {c.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
        </div>
        {list.length === 0 ? (
          <p className="empty">No findings match these filters.</p>
        ) : (
          <ul className="finding-list">
            {list.map((f) => (
              <li key={f.id}>
                <button className={"finding-row" + (current?.id === f.id ? " active" : "")} onClick={() => onSelect(f.id)} aria-pressed={current?.id === f.id}>
                  <SeverityBadge s={f.severity} />
                  <span>
                    {f.title}
                    <small className="muted"> · {f.category.replace(/_/g, " ")}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card detail" aria-live="polite">
        {current ? <FindingDetail f={current} data={data} onAction={onAction} /> : <p className="empty">Select a finding to see its details and evidence.</p>}
      </section>
    </div>
  );
}

function FindingDetail({ f, data, onAction }: { f: Finding; data: InvestigationResult; onAction: (p: Partial<ActionRequest>) => void }) {
  const demo = data.mode === "demo";
  const urlOf = (k: string) => data.issuesIndex.find((i) => i.key === k)?.url;
  return (
    <>
      <div className="detail-head">
        <SeverityBadge s={f.severity} />
        <span className="muted small">
          {f.id} · {f.category.replace(/_/g, " ")}
        </span>
      </div>
      <h2>{f.title}</h2>
      <p>{f.explanation}</p>
      <h3>Evidence</h3>
      <ul className="evidence">
        {f.evidence.map((e, i) => (
          <li key={i}>
            <span className="ev-kind">{e.kind}</span>
            <div>
              <ExtLink href={e.url} demo={demo}>
                <strong>{e.label}</strong>
              </ExtLink>
              <div className="muted small">{e.detail}</div>
            </div>
          </li>
        ))}
      </ul>
      {(f.affectedIssues.length > 0 || f.affectedDocs.length > 0) && (
        <>
          <h3>Affected</h3>
          <div className="chips">
            {f.affectedIssues.map((k) => (
              <span className="chip" key={k}>
                <ExtLink href={urlOf(k)} demo={demo}>{k}</ExtLink>
              </span>
            ))}
            {f.affectedDocs.map((d) => (
              <span className="chip" key={d.id}>
                <ExtLink href={d.url} demo={demo}>{d.title}</ExtLink>
              </span>
            ))}
          </div>
        </>
      )}
      <h3>Recommended resolution</h3>
      <p>{f.recommendedResolution}</p>
      <p className="muted small">Rule: {f.rule}</p>
      <div className="row-actions">
        {f.affectedIssues[0] && (
          <button className="btn" onClick={() => onAction({ type: "create_follow_up", issueKey: f.affectedIssues[0], summary: "Follow up: " + f.title, description: f.recommendedResolution })}>
            Create follow-up task
          </button>
        )}
        <button className="btn" onClick={() => onAction({ type: "create_blocker", summary: f.title, description: f.explanation + "\n" + f.recommendedResolution, issueKey: f.affectedIssues[0] })}>
          Raise blocker
        </button>
        {f.affectedDocs[0] && f.affectedIssues[0] && (
          <button className="btn" onClick={() => onAction({ type: "link_documentation", issueKey: f.affectedIssues[0], docUrl: f.affectedDocs[0].url, docTitle: f.affectedDocs[0].title })}>
            Link documentation
          </button>
        )}
      </div>
    </>
  );
}

function EvidenceTrail({ data, onFinding }: { data: InvestigationResult; onFinding: (id: string) => void }) {
  const demo = data.mode === "demo";
  const [report, setReport] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const exportReport = async () => {
    setBusy(true);
    try {
      const r = await api.report(data.mode, data.project.key, data.release?.id ?? "__all__");
      setReport(r.report);
    } catch (e) {
      setReport("Could not build report: " + errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const download = () => {
    if (!report) return;
    const blob = new Blob([report], { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "releaseiq-report-" + data.project.key + ".txt";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>Evidence trail</h2>
          <div className="row-actions">
            <button className="btn" onClick={exportReport} disabled={busy}>
              {busy ? "Building…" : "Build release report"}
            </button>
            {report && (
              <button className="btn" onClick={download}>
                Download .txt
              </button>
            )}
          </div>
        </div>
        <p className="muted">Every finding below lists the exact issues, links and pages it was derived from. ReleaseIQ does not infer relationships that are not supported by the data it read.</p>
        <h3>Sources</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Source</th>
              <th>Status</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {data.sources.map((s) => (
              <tr key={s.source}>
                <td>{s.source.replace(/_/g, " ")}</td>
                <td>
                  <span className={"src-tag src-" + s.status}>{s.status.replace("_", " ")}</span>
                </td>
                <td>{s.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {report && <pre className="report">{report}</pre>}
      </section>
      <section className="card">
        <h2>Findings → evidence</h2>
        {data.findings.length === 0 && <p className="empty">No findings.</p>}
        {data.findings.map((f) => (
          <details key={f.id} className="trace">
            <summary>
              <SeverityBadge s={f.severity} /> {f.title}
            </summary>
            <ul className="evidence">
              {f.evidence.map((e, i) => (
                <li key={i}>
                  <span className="ev-kind">{e.kind}</span>
                  <div>
                    <ExtLink href={e.url} demo={demo}>{e.label}</ExtLink>
                    <div className="muted small">{e.detail}</div>
                  </div>
                </li>
              ))}
            </ul>
            <button className="btn small" onClick={() => onFinding(f.id)}>
              Open details
            </button>
          </details>
        ))}
      </section>
      <section className="card">
        <h2>Requirements traceability</h2>
        {data.requirements.length === 0 ? (
          <p className="empty">No requirement statements were assessed. {data.sources.find((s) => s.source === "confluence")?.detail}</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Requirement</th>
                <th>Source</th>
                <th>Status</th>
                <th>Traced issues</th>
              </tr>
            </thead>
            <tbody>
              {data.requirements.map((q, i) => (
                <tr key={i}>
                  <td>
                    {q.requirementId && <strong>{q.requirementId} </strong>}
                    {q.text}
                  </td>
                  <td><ExtLink href={q.docUrl} demo={demo}>{q.docTitle}</ExtLink></td>
                  <td>
                    <span className={"req req-" + q.status}>{q.status.replace("_", " ")}</span>
                  </td>
                  <td>
                    {q.matchedIssues.length === 0
                      ? "—"
                      : q.matchedIssues.map((m) => (
                          <div key={m.key}>
                            <ExtLink href={m.url} demo={demo}>{m.key}</ExtLink> <span className="muted small">({m.statusName}; {m.basis})</span>
                          </div>
                        ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="card">
        <h2>Decisions</h2>
        {data.decisions.length === 0 ? (
          <p className="empty">No decision pages or decision items found in scope.</p>
        ) : (
          <ul className="plain">
            {data.decisions.map((d) => (
              <li key={d.id}>
                <ExtLink href={d.url} demo={demo}>{d.title}</ExtLink> — <span className={d.status === "resolved" ? "ok" : "warn"}>{d.status}</span> <span className="muted small">{d.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

const ACTION_LABELS: Record<ActionType, string> = {
  create_blocker: "Create Jira blocker",
  assign_issue: "Assign issue",
  update_priority: "Update priority",
  create_follow_up: "Create follow-up task",
  generate_checklist: "Generate release checklist",
  link_documentation: "Link documentation",
};

function ActionCenter({
  mode,
  projectKey,
  releaseId,
  data,
  prefill,
  clearPrefill,
  onDone,
  notify,
}: {
  mode: Mode;
  projectKey: string;
  releaseId: string;
  data: InvestigationResult | null;
  prefill: Partial<ActionRequest> | null;
  clearPrefill: () => void;
  onDone: () => void;
  notify: (m: string) => void;
}) {
  const [type, setType] = useState<ActionType>("create_blocker");
  const [issueKey, setIssueKey] = useState("");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [accountId, setAccountId] = useState("");
  const [priority, setPriority] = useState("High");
  const [docUrl, setDocUrl] = useState("");
  const [docTitle, setDocTitle] = useState("");
  const [users, setUsers] = useState<{ accountId: string; displayName: string }[]>([]);
  const [preview, setPreview] = useState<ActionPreview | null>(null);
  const [pending, setPending] = useState<ActionRequest | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string; url?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<{ at: string; text: string }[]>([]);

  useEffect(() => {
    if (!prefill) return;
    if (prefill.type) setType(prefill.type);
    setIssueKey(prefill.issueKey ?? "");
    setSummary(prefill.summary ?? "");
    setDescription(prefill.description ?? "");
    setDocUrl(prefill.docUrl ?? "");
    setDocTitle(prefill.docTitle ?? "");
    setPreview(null);
    setResult(null);
    clearPrefill();
  }, [prefill, clearPrefill]);

  useEffect(() => {
    if (!projectKey) return;
    api
      .assignableUsers(mode, projectKey, "")
      .then((r) => setUsers(r.users))
      .catch(() => setUsers([]));
  }, [mode, projectKey]);

  const issues = data?.issuesIndex ?? [];
  const docs = useMemo(() => {
    const m = new Map<string, { url: string; title: string }>();
    data?.requirements.forEach((r) => m.set(r.docUrl, { url: r.docUrl, title: r.docTitle }));
    data?.decisions.filter((d) => d.source === "doc").forEach((d) => m.set(d.url, { url: d.url, title: d.title }));
    return [...m.values()];
  }, [data]);

  const build = (): ActionRequest => ({
    mode,
    type,
    projectKey,
    releaseId,
    issueKey: issueKey || undefined,
    summary: summary || undefined,
    description: description || undefined,
    accountId: accountId || undefined,
    priority: type === "update_priority" || type === "create_blocker" ? priority : undefined,
    docUrl: docUrl || undefined,
    docTitle: docTitle || undefined,
  });

  const review = async () => {
    setBusy(true);
    setResult(null);
    try {
      const req = build();
      const p = await api.previewAction(req);
      setPreview(p);
      setPending(req);
    } catch (e) {
      setPreview(null);
      setResult({ ok: false, text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const r = await api.executeAction({ ...pending, confirmed: true, requestId: crypto.randomUUID() });
      setResult({ ok: r.ok, text: r.message, url: r.url });
      setHistory((h) => [{ at: new Date().toLocaleTimeString(), text: r.message }, ...h].slice(0, 10));
      setPreview(null);
      setPending(null);
      if (r.ok && !r.simulated) onDone();
    } catch (e) {
      setResult({ ok: false, text: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  const needsIssue = type === "assign_issue" || type === "update_priority" || type === "link_documentation";
  const optionalIssue = type === "create_blocker" || type === "create_follow_up";

  return (
    <div className="grid-2">
      <section className="card">
        <h2>Action Center</h2>
        <p className="muted">Every change is previewed and must be confirmed before anything is written. Duplicates are detected and skipped.</p>
        {!projectKey && <p className="empty">Select a project first.</p>}
        <div className="action-types" role="radiogroup" aria-label="Action type">
          {(Object.keys(ACTION_LABELS) as ActionType[]).map((t) => (
            <button
              key={t}
              role="radio"
              aria-checked={type === t}
              className={"chip-btn" + (type === t ? " on" : "")}
              onClick={() => {
                setType(t);
                setPreview(null);
                setResult(null);
              }}
            >
              {ACTION_LABELS[t]}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            review();
          }}
          className="form"
        >
          {(needsIssue || optionalIssue) && (
            <label>
              <span>{needsIssue ? "Issue" : "Related issue (optional)"}</span>
              <select value={issueKey} onChange={(e) => setIssueKey(e.target.value)} required={needsIssue}>
                <option value="">{needsIssue ? "Choose an issue" : "None"}</option>
                {issues.map((i) => (
                  <option key={i.key} value={i.key}>
                    {i.key} — {i.summary}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(type === "create_blocker" || type === "create_follow_up") && (
            <>
              <label>
                <span>Summary</span>
                <input value={summary} onChange={(e) => setSummary(e.target.value)} maxLength={240} required minLength={3} />
              </label>
              <label>
                <span>Description (optional)</span>
                <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} />
              </label>
            </>
          )}
          {type === "assign_issue" && (
            <label>
              <span>Assignee</span>
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)} required>
                <option value="">Choose a person</option>
                {users.map((u) => (
                  <option key={u.accountId} value={u.accountId}>
                    {u.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(type === "update_priority" || type === "create_blocker") && (
            <label>
              <span>Priority</span>
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                {["Highest", "High", "Medium", "Low", "Lowest"].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
          )}
          {type === "link_documentation" && (
            <>
              {docs.length > 0 && (
                <label>
                  <span>Documentation found for this release</span>
                  <select
                    value={docs.some((d) => d.url === docUrl) ? docUrl : ""}
                    onChange={(e) => {
                      const d = docs.find((x) => x.url === e.target.value);
                      setDocUrl(d?.url ?? "");
                      setDocTitle(d?.title ?? "");
                    }}
                  >
                    <option value="">Choose a page or paste a URL below</option>
                    {docs.map((d) => (
                      <option key={d.url} value={d.url}>
                        {d.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                <span>Documentation URL (https://)</span>
                <input type="url" value={docUrl} onChange={(e) => setDocUrl(e.target.value)} required placeholder="https://" />
              </label>
            </>
          )}
          {type === "generate_checklist" && <p className="muted">Creates a Jira task containing a checklist built from the current findings for this release.</p>}
          <button className="btn primary" type="submit" disabled={busy || !projectKey}>
            {busy ? "Checking…" : "Review change"}
          </button>
        </form>

        {preview && (
          <div className="confirm" role="dialog" aria-modal="false" aria-labelledby="confirm-title">
            <h3 id="confirm-title">Confirm: {preview.title}</h3>
            <ul>
              {preview.summaryLines.map((l, i) => (
                <li key={i}>{l}</li>
              ))}
            </ul>
            {preview.warnings.map((w, i) => (
              <p key={i} className="banner demo">
                {w}
              </p>
            ))}
            {preview.duplicate && <p className="banner info">{preview.duplicateDetail} Confirming will not create a duplicate.</p>}
            <div className="row-actions">
              <button className="btn primary" onClick={confirm} disabled={busy}>
                {busy ? "Working…" : mode === "demo" ? "Confirm (simulated)" : "Confirm and write to Jira"}
              </button>
              <button
                className="btn"
                onClick={() => {
                  setPreview(null);
                  setPending(null);
                  notify("Action cancelled. Nothing was changed.");
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {result && (
          <div className={"banner " + (result.ok ? "success" : "error")} role="status">
            {result.text} {result.url && <ExtLink href={result.url}>Open</ExtLink>}
          </div>
        )}
      </section>
      <section className="card">
        <h2>Action history (this session)</h2>
        {history.length === 0 ? <p className="empty">No actions yet.</p> : <ul className="plain">{history.map((h, i) => <li key={i}><span className="muted small">{h.at}</span> {h.text}</li>)}</ul>}
        <h3>Safeguards</h3>
        <ul className="plain small muted">
          <li>Nothing is written until you confirm the preview.</li>
          <li>Existing issues with the same summary, same assignee, same priority or same link are treated as duplicates.</li>
          <li>Writes run as you, so Jira permissions apply.</li>
          <li>In the Demo Workspace, actions are simulated only.</li>
        </ul>
      </section>
    </div>
  );
}

function Settings({ onSaved, notify }: { onSaved: () => void; notify: (m: string) => void }) {
  const [s, setS] = useState<ScoringSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .getSettings()
      .then(setS)
      .catch((e) => setError(errMsg(e)));
  }, []);
  const save = async (reset: boolean) => {
    if (!s) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await api.saveSettings(reset ? null : s);
      setS(saved);
      notify(reset ? "Scoring settings reset to defaults." : "Scoring settings saved.");
      onSaved();
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  if (!s) return <div className="card">{error ? <p className="banner error">{error}</p> : <p>Loading settings…</p>}</div>;
  const weightKeys = Object.keys(s.weights) as (keyof ScoringSettings["weights"])[];
  return (
    <section className="card settings">
      <h2>Scoring settings</h2>
      <p className="muted">Weights control how much each factor can reduce the release confidence score. They are saved per user in Forge storage.</p>
      <div className="grid-2">
        <div>
          <h3>Factor weights</h3>
          {weightKeys.map((k) => (
            <label key={k} className="range">
              <span>{k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())}</span>
              <input type="range" min={0} max={100} value={s.weights[k]} onChange={(e) => setS({ ...s, weights: { ...s.weights, [k]: Number(e.target.value) } })} />
              <output>{s.weights[k]}</output>
            </label>
          ))}
        </div>
        <div>
          <h3>Risk thresholds</h3>
          {(["critical", "high", "medium"] as const).map((k) => (
            <label key={k} className="range">
              <span>{k} below</span>
              <input type="number" min={0} max={100} value={s.thresholds[k]} onChange={(e) => setS({ ...s, thresholds: { ...s.thresholds, [k]: Number(e.target.value) } })} />
            </label>
          ))}
          <label className="check">
            <input type="checkbox" checked={s.criticalForcesCriticalRisk} onChange={(e) => setS({ ...s, criticalForcesCriticalRisk: e.target.checked })} />
            <span>Any critical finding forces Critical risk</span>
          </label>
        </div>
      </div>
      {error && <p className="banner error" role="alert">{error}</p>}
      <div className="row-actions">
        <button className="btn primary" onClick={() => save(false)} disabled={busy}>
          Save settings
        </button>
        <button className="btn" onClick={() => save(true)} disabled={busy}>
          Reset to defaults
        </button>
      </div>
    </section>
  );
}
