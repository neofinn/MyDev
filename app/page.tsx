"use client";

import { FormEvent, KeyboardEvent, useCallback, useEffect, useMemo, useState } from "react";
import { signIn, signOut } from "next-auth/react";

type Project = { id: string; name: string; repo_url: string | null; default_branch: string };
type Provider = { id: string; kind: "anthropic" | "openai-compatible"; base_url: string | null; model: string; label: string };
type Environment = { id: string; name: string; status: string };
type Message = { role: "user" | "assistant"; content: string; time: string };

async function responseJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body as T;
}

export default function Home() {
  const [session, setSession] = useState<"loading" | "signed-out" | "ready">("loading");
  const [projects, setProjects] = useState<Project[]>([]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [projectId, setProjectId] = useState("");
  const [providerId, setProviderId] = useState("");
  const [tab, setTab] = useState("Chat");
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showNewProject, setShowNewProject] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [providerKind, setProviderKind] = useState<Provider["kind"]>("anthropic");
  const [providerUrl, setProviderUrl] = useState("");
  const [providerKey, setProviderKey] = useState("");
  const [providerModel, setProviderModel] = useState("claude-sonnet-4-20250514");
  const [projectName, setProjectName] = useState("");
  const [repositoryUrl, setRepositoryUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [accessKey, setAccessKey] = useState("");

  const currentProject = useMemo(() => projects.find((project) => project.id === projectId), [projects, projectId]);
  const currentProvider = useMemo(() => providers.find((provider) => provider.id === providerId), [providers, providerId]);
  const currentEnvironment = environments.find((environment) => environment.status === "running") ?? environments[0];

  const loadWorkspace = useCallback(async () => {
    const [projectResult, providerResult] = await Promise.all([
      fetch("/api/projects", { cache: "no-store" }).then((response) => responseJson<{ projects: Project[] }>(response)),
      fetch("/api/providers", { cache: "no-store" }).then((response) => responseJson<{ providers: Provider[] }>(response)),
    ]);
    setProjects(projectResult.projects);
    setProviders(providerResult.providers);
    setProjectId((previous) => projectResult.projects.some((project) => project.id === previous) ? previous : projectResult.projects[0]?.id ?? "");
    setProviderId((previous) => providerResult.providers.some((provider) => provider.id === previous) ? previous : providerResult.providers[0]?.id ?? "");
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => responseJson<{ user?: { id?: string } }>(response))
      .then(async (data) => {
        if (!active) return;
        if (!data.user?.id) { setSession("signed-out"); return; }
        await loadWorkspace();
        if (active) setSession("ready");
      })
      .catch((cause: unknown) => { if (active) { setError(cause instanceof Error ? cause.message : "Could not connect to the workspace"); setSession("signed-out"); } });
    return () => { active = false; };
  }, [loadWorkspace]);

  useEffect(() => {
    if (!projectId) { setEnvironments([]); return; }
    let active = true;
    fetch(`/api/projects/${projectId}/environments`, { cache: "no-store" })
      .then((response) => responseJson<{ environments: Environment[] }>(response))
      .then((data) => { if (active) setEnvironments(data.environments); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : "Could not load environments"); });
    return () => { active = false; };
  }, [projectId]);

  async function saveProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const payload = { kind: providerKind, ...(providerUrl ? { baseUrl: providerUrl } : {}), model: providerModel, apiKey: providerKey, label: "default" };
      await responseJson(await fetch("/api/providers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }));
      setProviderKey(""); await loadWorkspace(); setShowSettings(false); setNotice("Provider saved securely.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Provider could not be saved"); }
    finally { setBusy(false); }
  }

  async function createProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const result = await responseJson<{ project: Project }>(await fetch("/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: projectName, ...(repositoryUrl.trim() ? { repositoryUrl: repositoryUrl.trim() } : {}) }) }));
      await loadWorkspace(); setProjectId(result.project.id); setShowNewProject(false); setProjectName(""); setRepositoryUrl(""); setMessages([]); setNotice("Project created.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Project could not be created"); }
    finally { setBusy(false); }
  }

  async function createEnvironment() {
    if (!projectId) return;
    setBusy(true); setError("");
    try {
      const result = await responseJson<{ environment: Environment }>(await fetch(`/api/projects/${projectId}/environments`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: `dev-${new Date().toISOString().slice(0, 10)}` }) }));
      setEnvironments((previous) => [result.environment, ...previous]); setNotice("Environment is ready.");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Environment could not be created"); }
    finally { setBusy(false); }
  }

  async function enterWorkspace(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const result = await signIn("workspace-key", { accessKey, redirect: false });
    setBusy(false);
    if (result?.error) { setError("That access key was not accepted."); return; }
    window.location.assign("/");
  }

  async function sendMessage() {
    const text = prompt.trim();
    if (!text || streaming) return;
    if (!providerId || !projectId) { setShowSettings(true); setError("Add a provider and create a project before starting a chat."); return; }
    setError(""); setNotice(""); setPrompt(""); setStreaming(true);
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const history = messages.map(({ role, content }) => ({ role, content }));
    const assistantIndex = messages.length + 1;
    setMessages((previous) => [...previous, { role: "user", content: text, time: now }, { role: "assistant", content: "", time: now }]);
    try {
      const response = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ providerId, projectId, message: text, history }) });
      if (!response.ok || !response.body) throw new Error((await response.json().catch(() => ({}))).error ?? "Could not start chat");
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const rows = buffer.split("\n\n"); buffer = rows.pop() ?? "";
        for (const row of rows) {
          const line = row.split("\n").find((part) => part.startsWith("data: "));
          if (!line) continue;
          const event = JSON.parse(line.slice(6)) as { type: string; text?: string; message?: string };
          if (event.type === "text" && event.text) setMessages((previous) => previous.map((message, index) => index === assistantIndex ? { ...message, content: message.content + event.text } : message));
          if (event.type === "error") throw new Error(event.message ?? "Provider request failed");
        }
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Chat request failed";
      setMessages((previous) => previous.map((item, index) => index === assistantIndex ? { ...item, content: item.content || `Unable to complete this response: ${message}` } : item));
    } finally { setStreaming(false); }
  }

  function onComposerKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void sendMessage(); }
  }

  if (session === "loading") return <main className="shell"><div className="empty-panel"><span className="pulse-dot"/><p>Opening your private workspace…</p></div></main>;
  if (session === "signed-out") return <main className="shell sign-in-screen"><section className="sign-in-card"><span className="brand-mark">w</span><p className="section-label">PRIVATE CODING WORKSPACE</p><h1>Build with your tools, your models, your code.</h1><p>Use the workspace access key configured by the owner. Add your Anthropic or OpenAI-compatible key after signing in.</p>{error && <div className="inline-error">{error}</div>}<form onSubmit={enterWorkspace} className="access-key-form"><label>Workspace access key<input type="password" autoComplete="current-password" required value={accessKey} onChange={(event) => setAccessKey(event.target.value)} placeholder="Enter your access key" /></label><button className="primary-button sign-in-button" disabled={busy}>{busy ? "Signing in…" : "Open workspace"}<span>→</span></button></form><span className="sign-in-foot">Provider keys are encrypted on the server and never sent back to the browser.</span></section></main>;

  return <main className="shell">
    <aside className="rail"><a className="brand" href="#home" aria-label="Workbench home"><span className="brand-mark">w</span><span className="brand-name">workbench</span></a><button className="rail-action active" onClick={() => setTab("Chat")}><span>◈</span><i>Workspace</i></button><button className="rail-action" onClick={() => setShowSettings(true)}><span>⌘</span><i>Connections</i></button><button className="rail-action" onClick={() => void createEnvironment()}><span>⌁</span><i>Environments</i></button><div className="rail-bottom"><button className="avatar" onClick={() => void signOut({ callbackUrl: "/" })}>↗</button></div></aside>
    <section className="workspace">
      <header className="topbar"><div className="crumb"><span>Projects</span><b>/</b><select className="project-select" aria-label="Choose project" value={projectId} onChange={(event) => { setProjectId(event.target.value); setMessages([]); }}><option value="">Choose project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select><span className="branch">⌁ {currentProject?.default_branch ?? "main"}</span></div><button className="mobile-settings" onClick={() => setShowSettings(true)}>⚙</button><button className="share-button" onClick={() => setShowSettings(true)}>⚙ <span>Settings</span></button></header>
      <div className="project-strip"><div className="project-icon">{(currentProject?.name ?? "W").slice(0, 1).toUpperCase()}</div><div className="project-meta"><div className="project-title">{currentProject?.name ?? "Your workspace"} <span className="private-pill">PRIVATE</span></div><div className="project-subtitle"><span className={`dot ${currentEnvironment?.status === "running" ? "green" : ""}`}/>{currentEnvironment ? `${currentEnvironment.name} · ${currentEnvironment.status}` : "No environment yet"}{currentProject?.repo_url && <><span className="sub-sep">·</span><span>{currentProject.repo_url.replace(/^https?:\/\//, "")}</span></>}</div></div><button className="environment-button" disabled={busy || !projectId} onClick={() => void createEnvironment()}><span className={`dot ${currentEnvironment?.status === "running" ? "green" : ""}`}/>{currentEnvironment?.name ?? (busy ? "Creating…" : "Create environment")} <span className="chevron">⌄</span></button></div>
      <nav className="tabs">{["Chat", "Changes", "Terminal"].map((name) => <button key={name} className={tab === name ? "tab selected" : "tab"} onClick={() => setTab(name)}>{name}</button>)}<button className="tab add-tab" onClick={() => setShowNewProject(true)}>＋ Project</button></nav>
      <div className="content"><section className="conversation">
        {error && <div className="inline-error">{error}<button onClick={() => setError("")}>×</button></div>}{notice && <div className="inline-notice">{notice}<button onClick={() => setNotice("")}>×</button></div>}
        {tab === "Chat" ? <>
          {messages.length === 0 ? <div className="empty-panel"><div className="empty-icon">✳</div><h2>{currentProject ? `Start a conversation about ${currentProject.name}` : "Create your first project"}</h2><p>{currentProject ? currentProvider ? `Responses stream from ${currentProvider.label || currentProvider.model}.` : "Add an AI provider in Connections to begin." : "Projects keep repositories, chats, and isolated environments together."}</p>{!currentProject && <button className="primary-button" onClick={() => setShowNewProject(true)}>＋ Create project</button>}{!currentProvider && currentProject && <button className="primary-button" onClick={() => setShowSettings(true)}>Add AI provider</button>}</div> : <>
            <div className="date-divider"><span/>CHAT<span/></div>
            {messages.map((message, index) => <article className={`message ${message.role === "user" ? "user-message" : "assistant-message"}`} key={`${index}-${message.time}`}><div className={`message-avatar ${message.role === "user" ? "user-avatar" : "assistant-avatar"}`}>{message.role === "user" ? "S" : "✳"}</div><div className="answer"><div className="message-head"><strong>{message.role === "user" ? "You" : currentProvider?.model ?? "Assistant"}</strong><span>{message.time}</span>{message.role === "assistant" && currentProvider && <span className="model-tag">{currentProvider.kind === "anthropic" ? "ANTHROPIC" : "OPENAI COMPATIBLE"}</span>}</div><p className="message-text">{message.content || (streaming && index === messages.length - 1 ? <><span className="pulse-dot"/> Thinking…</> : "")}</p></div></article>)}
          </>}
        </> : tab === "Changes" ? <div className="empty-panel"><div className="empty-icon">⌁</div><h2>Changes are ready for review</h2><p>This version streams assistant replies. Repository editing and approval-backed patches will appear here once connected.</p></div> : <div className="terminal-full"><div className="terminal-head"><span>{currentEnvironment?.name ?? "No environment"} · command history</span><span className={`dot ${currentEnvironment?.status === "running" ? "green" : ""}`}/></div><div className="terminal-screen">{currentEnvironment ? "The environment is provisioned. Command execution is not enabled in this build." : "Create a VPS environment from the project menu to get started."}</div></div>}
        <div className="composer-wrap"><div className="composer"><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={onComposerKey} placeholder={currentProvider ? "Ask about this project…" : "Add an AI provider to start chatting…"} rows={2} disabled={!currentProvider || streaming}/><div className="composer-tools"><div className="composer-left"><button className="icon-button" title="Create project" onClick={() => setShowNewProject(true)}>＋</button><span className="composer-separator"/><span className="context-chip">⌁ <span>{currentEnvironment?.name ?? "No environment"}</span></span><button className="context-chip muted-chip" onClick={() => setShowSettings(true)}>{currentProvider?.model ?? "Choose model"} <span className="tiny-down">⌄</span></button></div><button className="send-button" onClick={() => void sendMessage()} disabled={!prompt.trim() || streaming} aria-label="Send message">↑</button></div></div><div className="composer-hint">AI can make mistakes. Review changes before applying. <span>⌘ ↵ to send</span></div></div>
      </section>
      <aside className="details"><div className="details-head"><h2>Project details</h2><button onClick={() => setShowSettings(true)}>···</button></div><div className="details-block"><div className="section-label">ENVIRONMENT</div>{currentEnvironment ? <><div className="env-card"><div className="env-symbol">▣</div><div className="env-info"><strong>{currentEnvironment.name}</strong><span><span className={`dot ${currentEnvironment.status === "running" ? "green" : ""}`}/> {currentEnvironment.status} · isolated Docker</span></div></div><button className="outline-button" onClick={() => setTab("Terminal")}>View terminal <span>↗</span></button></> : <button className="outline-button" onClick={() => void createEnvironment()} disabled={!projectId || busy}>＋ Create environment</button>}</div><div className="details-block repo-block"><div className="section-label">REPOSITORY</div><div className="repo-name"><span className="github-mark">◉</span><span>{currentProject?.repo_url ?? "No repository linked"}</span></div><button className="outline-button" onClick={() => setShowNewProject(true)}>{currentProject?.repo_url ? "Edit project" : "Add a repository URL"}</button></div><div className="details-block"><div className="section-label">CONNECTED TOOLS</div><div className="tool-line"><span className="tool-badge github-badge">WK</span><span><strong>Workspace access</strong><small>Signed in</small></span><span className="tool-check">✓</span></div><div className="tool-line"><span className="tool-badge mcp-badge">✳</span><span><strong>AI provider</strong><small>{currentProvider?.model ?? "Not configured"}</small></span><span className="tool-check">{currentProvider ? "✓" : "·"}</span></div><button className="add-connector" onClick={() => setShowSettings(true)}>＋ Manage connections</button></div><div className="security-note"><span>◇</span><p>Provider keys are encrypted on the server and never returned to the browser.</p></div></aside></div>
    </section><nav className="mobile-nav"><button className="mobile-selected" onClick={() => setTab("Chat")}>◈<span>Workspace</span></button><button onClick={() => void createEnvironment()}>⌁<span>Environments</span></button><button onClick={() => setShowSettings(true)}>⌘<span>Connect</span></button><button onClick={() => setShowSettings(true)}>⚙<span>Settings</span></button></nav>
    {showSettings && <div className="modal-backdrop" onClick={() => setShowSettings(false)}><section className="settings-modal" onClick={(event) => event.stopPropagation()}><div className="modal-heading"><div><span className="section-label">WORKSPACE SETTINGS</span><h2>Connections</h2></div><button className="dismiss-button" onClick={() => setShowSettings(false)}>×</button></div><form className="settings-section" onSubmit={saveProvider}><h3>AI provider</h3><p>{providers.length ? `Saved provider: ${currentProvider?.model ?? providers[0].model}. Add a new key to replace it.` : "Your key is encrypted before it is saved."}</p><label>Provider type<select value={providerKind} onChange={(event) => { const kind = event.target.value as Provider["kind"]; setProviderKind(kind); setProviderModel(kind === "anthropic" ? "claude-sonnet-4-20250514" : "gpt-4.1"); }}><option value="anthropic">Anthropic Messages API</option><option value="openai-compatible">OpenAI-compatible API</option></select></label>{providerKind === "openai-compatible" && <label>API base URL<input type="url" required value={providerUrl} onChange={(event) => setProviderUrl(event.target.value)} placeholder="https://api.example.com/v1"/></label>}<div className="field-row"><label>API key<input type="password" required autoComplete="new-password" value={providerKey} onChange={(event) => setProviderKey(event.target.value)} placeholder="sk-…"/></label><label>Model<input required value={providerModel} onChange={(event) => setProviderModel(event.target.value)} placeholder="model name"/></label></div><button className="primary-button" disabled={busy}>{busy ? "Saving…" : "Save provider securely"}</button></form><div className="settings-section connector-section"><h3>GitHub</h3><p>Repository links can be attached to projects. OAuth repository access is not configured yet.</p><button className="outline-button" onClick={() => void signOut({ callbackUrl: "/" })}>Sign out <span>↗</span></button></div><div className="settings-section connector-section"><h3>VPS environment</h3><p>Provisioning uses the server-side gateway configured by the workspace operator.</p><button type="button" className="outline-button" onClick={() => { setShowSettings(false); void createEnvironment(); }}>Create project environment <span>＋</span></button></div></section></div>}
    {showNewProject && <div className="modal-backdrop" onClick={() => setShowNewProject(false)}><section className="settings-modal project-modal" onClick={(event) => event.stopPropagation()}><div className="modal-heading"><div><span className="section-label">NEW WORKSPACE</span><h2>Create a project</h2></div><button className="dismiss-button" onClick={() => setShowNewProject(false)}>×</button></div><form className="settings-section" onSubmit={createProject}><label>Project name<input required autoFocus value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="my-app" maxLength={100}/></label><label>Repository URL <span className="field-optional">optional</span><input type="url" value={repositoryUrl} onChange={(event) => setRepositoryUrl(event.target.value)} placeholder="https://github.com/you/repository" maxLength={500}/></label><button className="primary-button" disabled={busy}>{busy ? "Creating…" : "Create project"}</button></form></section></div>}
  </main>;
}
