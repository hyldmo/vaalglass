import {
  ArrowDownToLine,
  Check,
  ChevronDown,
  CircleAlert,
  CodeXml,
  Copy,
  FileText,
  Gem,
  Layers3,
  LogIn,
  LogOut,
  Save,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import keywords from "../workers/src/data/poe2-keywords.json";
import starterThemes from "../workers/src/data/starter-themes.json";
import { authClient } from "./lib/auth";
import { trpc } from "./lib/trpc";

export function meta() {
  return [
    { title: "Vaalglass · PoE 2 filter studio" },
    {
      name: "description",
      content:
        "Build, theme, and validate a Path of Exile 2 loot filter in your browser.",
    },
  ];
}

function titleCase(text: string) {
  return text
    .toLowerCase()
    .replaceAll("-", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function downloadFilter(text: string, filename: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${filename.replace(/[^\w .-]/g, "_") || "vaalglass"}.filter`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Studio() {
  const [source, setSource] = useState<"neversink" | "local">("neversink");
  const [strictness, setStrictness] = useState("4-VERY-STRICT");
  const [style, setStyle] = useState("NORMAL");
  const [theme, setTheme] = useState("obsidian_neon");
  const [customTheme, setCustomTheme] = useState("");
  const [consoleSafe, setConsoleSafe] = useState(false);
  const [local, setLocal] = useState("");
  const [fileName, setFileName] = useState("");
  const [name, setName] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [authPending, setAuthPending] = useState(false);
  const [authMode, setAuthMode] = useState<"sign-in" | "sign-up" | null>(null);

  const account = trpc.account.session.useQuery(undefined, { retry: false });
  const user = account.data?.user;
  const preview = trpc.filter.preview.useMutation();
  const utils = trpc.useUtils();
  const library = trpc.saved.list.useQuery(undefined, {
    enabled: Boolean(user),
  });
  const save = trpc.saved.create.useMutation({
    onSuccess: () => utils.saved.list.invalidate(),
  });
  const remove = trpc.saved.remove.useMutation({
    onSuccess: () => utils.saved.list.invalidate(),
  });

  const result = preview.data;
  const currentTheme = starterThemes.themes.find((entry) => entry.id === theme);
  const filterSource =
    source === "neversink" ? `neversink:${strictness}:${style}` : local;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    preview.mutate(
      {
        filter_source: filterSource,
        theme: theme === "custom" ? customTheme : theme,
        console_safe: consoleSafe,
      },
      {
        onSuccess: (output) =>
          setName(
            `${source === "neversink" ? titleCase(strictness.slice(2)) : fileName.replace(/\.filter$/i, "") || "Custom"} - ${output.theme_name}`,
          ),
      },
    );
  }

  async function signInWithPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const credentials = {
      username: String(form.get("username") ?? "").trim(),
      password: String(form.get("password") ?? ""),
    };
    setError("");
    setAuthPending(true);
    try {
      const { error } =
        authMode === "sign-up"
          ? await authClient.$fetch("/sign-up/username", {
              method: "POST",
              body: credentials,
            })
          : await authClient.signIn.username(credentials);
      if (error)
        throw new Error(error.message || "Could not complete sign-in.");
      await utils.account.session.invalidate();
      setAuthMode(null);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not complete sign-in.",
      );
    } finally {
      setAuthPending(false);
    }
  }

  async function signInWithSteam() {
    setError("");
    setAuthPending(true);
    try {
      const { error } = await authClient.steam.login({
        callbackURL: "/",
        errorCallbackURL: "/",
      });
      if (error) throw new Error(error.message ?? "Steam sign-in failed.");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Steam sign-in failed.",
      );
    } finally {
      setAuthPending(false);
    }
  }

  async function signOut() {
    setError("");
    setAuthPending(true);
    try {
      const { error } = await authClient.signOut();
      if (error) throw new Error(error.message ?? "Could not sign out.");
      await utils.account.session.invalidate();
      await Promise.all([utils.saved.list.reset(), utils.saved.get.reset()]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out.");
    } finally {
      setAuthPending(false);
    }
  }

  async function downloadSaved(id: string) {
    setError("");
    try {
      const saved = await utils.saved.get.fetch({ id });
      downloadFilter(saved.text, saved.name);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not download the saved filter.",
      );
    }
  }

  async function copyEndpoint() {
    setError("");
    const endpoint = new URL("/mcp", window.location.href).href;
    try {
      await navigator.clipboard.writeText(endpoint);
      setNotice(`Copied ${endpoint}`);
    } catch {
      setNotice(endpoint);
    }
  }

  const callbackError =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).has("error");
  const activeError =
    error ||
    preview.error?.message ||
    save.error?.message ||
    remove.error?.message ||
    library.error?.message ||
    (callbackError
      ? "Steam could not complete sign-in. Please try again."
      : "");

  return (
    <>
      <header className="topbar">
        <div className="shell topbar-inner">
          <a className="brand" href="/" aria-label="Vaalglass home">
            <span className="brand-icon">
              <Gem size={19} aria-hidden="true" />
            </span>
            Vaalglass
          </a>
          <div className="header-actions">
            <button
              className="quiet-button"
              type="button"
              onClick={copyEndpoint}
            >
              <Copy size={15} aria-hidden="true" /> MCP URL
            </button>
            {user ? (
              <button
                className="outline-button"
                disabled={authPending}
                type="button"
                onClick={signOut}
              >
                <LogOut size={15} aria-hidden="true" /> Sign out
              </button>
            ) : account.data?.passwordSignInAvailable ? (
              <button
                className="outline-button"
                disabled={authPending}
                type="button"
                aria-expanded={authMode !== null}
                aria-controls="account-form"
                onClick={() => {
                  setError("");
                  setAuthMode(authMode ? null : "sign-in");
                }}
              >
                <LogIn size={15} aria-hidden="true" /> Sign in
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <main className="shell main">
        <div className="intro">
          <h1>Loot filter studio</h1>
          <p>Theme, validate, and download your Path of Exile 2 loot filter.</p>
        </div>

        <div aria-live="polite">
          {notice && <p className="message">{notice}</p>}
          {activeError && (
            <p className="message error">
              <CircleAlert size={17} aria-hidden="true" />
              {activeError}
            </p>
          )}
        </div>

        {!user && authMode && (
          <section
            className="panel account-panel"
            id="account-form"
            aria-labelledby="account-title"
          >
            <form
              className="settings"
              key={authMode}
              onSubmit={signInWithPassword}
            >
              <h2 id="account-title">
                {authMode === "sign-up" ? "Create an account" : "Sign in"}
              </h2>
              <label className="field">
                Username
                <input
                  name="username"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                />
              </label>
              <label className="field">
                Password
                <input
                  name="password"
                  type="password"
                  autoComplete={
                    authMode === "sign-up" ? "new-password" : "current-password"
                  }
                  required
                />
              </label>
              <button
                className="primary-button"
                type="submit"
                disabled={authPending}
              >
                {authMode === "sign-up" ? "Create account" : "Sign in"}
              </button>
            </form>
            <div className="header-actions">
              {account.data?.steamSignInAvailable && (
                <button
                  className="outline-button"
                  type="button"
                  disabled={authPending}
                  onClick={signInWithSteam}
                >
                  Sign in with Steam
                </button>
              )}
              <button
                className="quiet-button"
                type="button"
                disabled={authPending}
                onClick={() => {
                  setError("");
                  setAuthMode(authMode === "sign-up" ? "sign-in" : "sign-up");
                }}
              >
                {authMode === "sign-up"
                  ? "Back to sign in"
                  : "Create an account"}
              </button>
            </div>
          </section>
        )}

        <div className="studio-grid">
          <form className="panel settings" onSubmit={submit}>
            <h2>
              <SlidersHorizontal size={19} aria-hidden="true" /> Filter setup
            </h2>

            <fieldset>
              <legend>Base filter</legend>
              <div className="segmented">
                <label>
                  <input
                    type="radio"
                    name="source"
                    checked={source === "neversink"}
                    onChange={() => setSource("neversink")}
                  />
                  NeverSink
                </label>
                <label>
                  <input
                    type="radio"
                    name="source"
                    checked={source === "local"}
                    onChange={() => setSource("local")}
                  />
                  Upload or paste
                </label>
              </div>
            </fieldset>

            {source === "neversink" ? (
              <div className="field-pair">
                <label className="field">
                  Strictness
                  <span className="select">
                    <select
                      value={strictness}
                      onChange={(event) => setStrictness(event.target.value)}
                    >
                      {keywords.strictness_levels.map((value) => (
                        <option key={value} value={value}>
                          {value[0]} · {titleCase(value.slice(2))}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={15} aria-hidden="true" />
                  </span>
                </label>
                <label className="field">
                  Base style
                  <span className="select">
                    <select
                      value={style}
                      onChange={(event) => setStyle(event.target.value)}
                    >
                      {keywords.neversink_styles.map((value) => (
                        <option key={value} value={value}>
                          {titleCase(value)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={15} aria-hidden="true" />
                  </span>
                </label>
              </div>
            ) : (
              <>
                <label className="file-button outline-button">
                  <Upload size={15} aria-hidden="true" />{" "}
                  {fileName || "Choose .filter file"}
                  <input
                    className="sr-only"
                    type="file"
                    accept=".filter,.txt,text/plain"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      try {
                        setLocal(await file.text());
                        setFileName(file.name);
                      } catch {
                        setError("Could not read the selected filter file.");
                      }
                    }}
                  />
                </label>
                <label className="field">
                  Filter text
                  <textarea
                    required
                    value={local}
                    onChange={(event) => setLocal(event.target.value)}
                    rows={4}
                    placeholder="Show…"
                  />
                </label>
              </>
            )}

            <label className="field">
              Theme
              <span className="select">
                <select
                  value={theme}
                  onChange={(event) => setTheme(event.target.value)}
                >
                  {starterThemes.themes.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                  <option value="custom">Custom theme</option>
                </select>
                <ChevronDown size={15} aria-hidden="true" />
              </span>
              {currentTheme && (
                <span className="helper">{currentTheme.tagline}</span>
              )}
            </label>
            {theme === "custom" && (
              <label className="field">
                Theme JSON or HTTPS URL
                <textarea
                  required
                  value={customTheme}
                  onChange={(event) => setCustomTheme(event.target.value)}
                  rows={4}
                />
              </label>
            )}

            <label className="toggle">
              <input
                type="checkbox"
                checked={consoleSafe}
                onChange={(event) => setConsoleSafe(event.target.checked)}
              />
              <span>
                <strong>Console-compatible sounds</strong>
                <small>Replace PC-only audio with built-in game sounds.</small>
              </span>
            </label>

            <button
              className="primary-button"
              type="submit"
              disabled={preview.isPending}
            >
              <Layers3 size={17} aria-hidden="true" />{" "}
              {preview.isPending ? "Building filter…" : "Build filter"}
            </button>
          </form>

          <section className="panel output" aria-busy={preview.isPending}>
            <div className="output-header">
              <h2>
                <CodeXml size={19} aria-hidden="true" /> Filter preview
              </h2>
              {result && (
                <button
                  className="outline-button"
                  type="button"
                  onClick={() => downloadFilter(result.patched_text, name)}
                >
                  <ArrowDownToLine size={15} aria-hidden="true" /> Download
                </button>
              )}
            </div>
            {result ? (
              <>
                <div className="stats">
                  <span>
                    <strong>{result.validation.block_count}</strong> blocks
                  </span>
                  <span>
                    <strong>{result.total_patched}</strong> themed
                  </span>
                  <span
                    className={result.validation.valid ? "valid" : "invalid"}
                  >
                    {result.validation.valid ? (
                      <Check size={16} aria-hidden="true" />
                    ) : (
                      <CircleAlert size={16} aria-hidden="true" />
                    )}
                    {result.validation.valid
                      ? "Syntax valid"
                      : `${result.validation.error_count} errors`}
                  </span>
                </div>
                <pre tabIndex={0}>
                  <code>{result.preview_snippet}</code>
                </pre>
                {(result.validation.issues.length > 0 ||
                  result.warnings.length > 0) && (
                  <details
                    className="diagnostics"
                    open={!result.validation.valid || undefined}
                  >
                    <summary>
                      Filter diagnostics (
                      {result.validation.issues.length + result.warnings.length}
                      )
                    </summary>
                    <ul>
                      {result.validation.issues.map((issue, index) => (
                        <li key={`issue-${index}`}>
                          Line {issue.line} · {issue.message}
                        </li>
                      ))}
                      {result.warnings.map((warning, index) => (
                        <li key={`warning-${index}`}>{warning}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {user && (
                  <form
                    className="save-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      save.mutate(
                        { name, text: result.patched_text },
                        { onSuccess: () => setNotice("Filter saved.") },
                      );
                    }}
                  >
                    <label className="field">
                      Save to your filters
                      <input
                        required
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                      />
                    </label>
                    <button
                      className="outline-button"
                      type="submit"
                      disabled={save.isPending}
                    >
                      <Save size={16} aria-hidden="true" /> Save
                    </button>
                  </form>
                )}
              </>
            ) : (
              <div className="empty">
                <span>
                  <FileText size={25} aria-hidden="true" />
                </span>
                <p>
                  {preview.isPending
                    ? "Building your preview…"
                    : "Build a filter to preview its rules here."}
                </p>
              </div>
            )}
          </section>
        </div>

        {user && (
          <section className="panel saved">
            <h2>
              <Save size={18} aria-hidden="true" /> Saved filters
            </h2>
            {library.isPending ? (
              <p>Loading…</p>
            ) : !library.data?.length ? (
              <p>Save a built filter to find it here.</p>
            ) : (
              <ul>
                {library.data.map((item) => (
                  <li key={item.id}>
                    <strong>{item.name}</strong>
                    <div className="header-actions">
                      <button
                        className="quiet-button"
                        type="button"
                        aria-label={`Download ${item.name}`}
                        onClick={() => downloadSaved(item.id)}
                      >
                        <ArrowDownToLine size={17} aria-hidden="true" />
                      </button>
                      <button
                        className="quiet-button"
                        type="button"
                        aria-label={`Delete ${item.name}`}
                        disabled={remove.isPending}
                        onClick={() => remove.mutate({ id: item.id })}
                      >
                        <Trash2 size={17} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <footer>
          <a href="https://github.com/hyldmo/vaalglass">Source code</a>
          <a href="https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2">
            NeverSink filters
          </a>
        </footer>
      </main>
    </>
  );
}
