"use client";

/* Signed private Blob URLs cannot use the Next image optimizer. */
/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  appendMomoClientMessage,
  confirmAllMomoOwnerTruth,
  configureMomoClient,
  createMomoClientRequest,
  decideMomoClientAction,
  getMomoClientMediaPreview,
  loadMomoClientMessages,
  loadMomoClientRequests,
  loadMomoClientSnapshot,
  loadMomoOwnerTruthSubjectSnapshots,
  revokeMomoClientMediaRights,
  revokeMomoClientAction,
  signOutMomoClient,
  submitMomoClientDecision,
  uploadMomoClientMedia,
  MomoClientMediaUploadRetryError,
  type MomoClientMessage,
  type MomoClientMediaUploadOutcome,
  type MomoClientAttentionReason,
  type MomoClientPublicConfig,
  type MomoClientRequest,
  type MomoClientSnapshot,
} from "./momo-client-data";
import {
  MOMO_OWNER_TRUTH_FIELD_INPUTS,
  momoOwnerTruthEditableValue,
  momoOwnerTruthStoredValue,
} from "./momo-owner-truth-contract";
import type { MomoMediaFinalizeFailureReceipt } from "./momo-media-finalize-contract";
import { resolveMomoMediaWorkflow } from "./momo-media-guidance";
import { hasStrongPrivateFoodEvidence } from "./veroxa-private-media-assessment";

type ClientView =
  | "dashboard"
  | "requests"
  | "setup"
  | "media"
  | "content"
  | "reports"
  | "services";
type MomoClientAction = () => Promise<void | string>;
type MomoClientRun = (
  action: MomoClientAction,
  success: string,
) => Promise<void>;

const clientRoutes: Record<ClientView, string> = {
  dashboard: "/client/dashboard",
  requests: "/client/requests",
  setup: "/client/onboarding",
  media: "/client/media",
  content: "/client/content",
  reports: "/client/reports",
  services: "/client/services",
};

const clientLabels: Record<ClientView, string> = {
  dashboard: "Overview",
  requests: "Requests",
  setup: "Setup",
  media: "Media",
  content: "Content",
  reports: "Reports",
  services: "Services",
};

const MOMO_CLIENT_UPLOAD_SCOPE = [
  "instagram",
  "facebook",
  "google_business",
] as const;
const MEDIA_UPLOAD_RETRY_MESSAGE =
  "Your private file reached storage, but Veroxa could not confirm a durable media record. Keep this file selected and choose Confirm and upload again so the reserved upload can be reconciled safely. Nothing was posted, scheduled, or connected.";
const clientRequestReasonLabels: Record<
  NonNullable<MomoClientRequest["requestCategory"]>,
  string
> = {
  factual_error: "Factual error",
  seo_improvement: "SEO improvement",
  missing_evidence: "Missing evidence",
  outdated_information: "Outdated information",
  compliance: "Compliance",
  owner_clarification: "Owner clarification",
  operational_change: "Operational change",
};

const pathToView = (path: string): ClientView =>
  (Object.entries(clientRoutes).find(([, value]) => value === path)?.[0] as
    | ClientView
    | undefined) ?? "dashboard";

const EMPTY_SNAPSHOT: MomoClientSnapshot = {
  mediaReadbackAvailable: false,
  mediaPipelineReadbackAvailable: false,
  mediaAssessmentReadbackAvailable: false,
  profile: { truthFields: [], contacts: [], steps: [], presence: [] },
  decisions: [],
  actionConsents: [],
  media: [],
  contentDirections: [],
  schedule: [],
  reports: [],
};

const label = (value: string) =>
  value
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
const restaurantInitials = (value: string) =>
  value
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("") || "R";
const clientAttentionMessage: Record<MomoClientAttentionReason, string> = {
  permission_needs_update:
    "Permission needs to be renewed or confirmed before preparation can continue.",
  image_needs_replacement:
    "This image needs a clearer replacement before preparation can continue.",
  checking_temporarily_unavailable:
    "Veroxa cannot confirm this image right now. Please try again later.",
  preparation_needs_veroxa_review:
    "Team Faraz is reviewing this image and will ask if you need to act.",
};
const when = (value: string | null) => {
  if (!value || !Number.isFinite(Date.parse(value))) return "Not recorded";
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
};
const compactValue = (value: unknown): string => {
  if (value === null || value === undefined) return "Not recorded";
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return String(value);
  if (Array.isArray(value))
    return value.map(compactValue).join(", ") || "Not recorded";
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    return Object.entries(record)
      .map(([key, item]) => `${label(key)}: ${compactValue(item)}`)
      .join(" · ");
  }
  return "Not recorded";
};

function Mark({ children }: { children: ReactNode }) {
  return (
    <span className="brand-mark">
      <span>{children}</span>
    </span>
  );
}

function Status({ value }: { value: string }) {
  return <span className={`status-badge ${value}`}>{label(value)}</span>;
}

function Intro({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string;
  title: string;
  description: string;
}) {
  return (
    <header className="momo-intro">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
    </header>
  );
}

function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="empty-state">
      <strong>{title}</strong>
      <p>{detail}</p>
    </div>
  );
}

export function MomoClientPortal({
  initialPath,
  displayName,
  restaurantName,
  restaurantId,
  supabaseConfig,
}: {
  initialPath: string;
  displayName: string;
  restaurantName: string;
  restaurantId: string;
  supabaseConfig: MomoClientPublicConfig;
}) {
  configureMomoClient(supabaseConfig);
  const [view, setView] = useState<ClientView>(() => pathToView(initialPath));
  const [snapshot, setSnapshot] = useState<MomoClientSnapshot>(EMPTY_SNAPSHOT);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState("");
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  const mobileMoreCloseRef = useRef<HTMLButtonElement>(null);
  const mobileMoreDialogRef = useRef<HTMLElement>(null);

  const refresh = async () => {
    setState("loading");
    try {
      setSnapshot(await loadMomoClientSnapshot(restaurantId));
      setState("ready");
    } catch {
      setState("error");
    }
  };

  useEffect(() => {
    let active = true;
    void loadMomoClientSnapshot(restaurantId)
      .then((value) => {
        if (!active) return;
        setSnapshot(value);
        setState("ready");
      })
      .catch(() => {
        if (active) setState("error");
      });
    return () => {
      active = false;
    };
  }, [restaurantId]);
  useEffect(() => {
    const sync = () => setView(pathToView(window.location.pathname));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  useEffect(() => {
    if (!mobileMoreOpen) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    const handleModalKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMoreOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = Array.from(
        mobileMoreDialogRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) || [],
      ).filter((element) => element.getAttribute("aria-hidden") !== "true");
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) {
        event.preventDefault();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.body.style.overflow = "hidden";
    mobileMoreCloseRef.current?.focus();
    window.addEventListener("keydown", handleModalKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleModalKey);
      previouslyFocused?.focus();
    };
  }, [mobileMoreOpen]);

  const navigate = (next: ClientView) => {
    const path = clientRoutes[next];
    setMobileMoreOpen(false);
    if (window.location.pathname === path) {
      setView(next);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    window.location.assign(path);
  };

  const run = async (action: MomoClientAction, success: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const outcomeMessage = await action();
      await refresh();
      setToast(outcomeMessage || success);
    } catch (error) {
      setToast(
        error instanceof MomoClientMediaUploadRetryError
          ? MEDIA_UPLOAD_RETRY_MESSAGE
          : "That update was not saved. Nothing was changed; please try again.",
      );
    } finally {
      setBusy(false);
      window.setTimeout(() => setToast(""), 4200);
    }
  };
  const signOut = () =>
    void signOutMomoClient().then(() => window.location.assign("/"));

  const nav = Object.keys(clientRoutes) as ClientView[];
  const mobilePrimaryNav: ClientView[] = [
    "dashboard",
    "requests",
    "media",
    "content",
  ];
  const mobileMoreNav: ClientView[] = ["setup", "reports", "services"];
  const restaurantEyebrow = restaurantName.toLocaleUpperCase("en-US");
  const initials = restaurantInitials(restaurantName);
  return (
    <main
      className="app-shell"
      aria-label={`Secure ${restaurantName} client portal`}
    >
      <aside className="sidebar">
        <a
          className="brand"
          href={clientRoutes.dashboard}
          aria-label="Veroxa home"
        >
          <Mark>V</Mark>
          <span className="brand-copy">
            <strong>VEROXA</strong>
            <small>GROWTH SYSTEMS</small>
          </span>
        </a>
        <nav className="main-nav" aria-label="Main navigation">
          <p className="nav-label">CLIENT PORTAL</p>
          {nav.map((item) => (
            <a
              key={item}
              href={clientRoutes[item]}
              className={view === item ? "nav-item active" : "nav-item"}
              aria-current={view === item ? "page" : undefined}
            >
              <span>{clientLabels[item]}</span>
            </a>
          ))}
        </nav>
        <div className="sidebar-spacer" />
        <div className="help-card">
          <strong>Need something?</strong>
          <p>
            Send Veroxa a private request. Nothing becomes public without your
            decision.
          </p>
          <a href={clientRoutes.requests}>Open requests</a>
        </div>
        <Link className="profile-card" href="/account/security">
          <span className="avatar">{initials}</span>
          <span>
            <strong>{displayName}</strong>
            <small>Account security · password</small>
          </span>
        </Link>
      </aside>
      <section className="workspace">
        <header className="topbar">
          <div className="mobile-brand">
            <Mark>V</Mark>
            <strong>VEROXA</strong>
          </div>
          <div className="breadcrumbs">
            <span>{restaurantName}</span>
            <b>/</b>
            <strong>{clientLabels[view]}</strong>
          </div>
          <div className="top-actions">
            <span className="live-pill">
              <i /> Signed in
            </span>
            <Link
              className="top-avatar"
              href="/account/security"
              aria-label="Open account security"
              title="Account security"
            >
              {initials}
            </Link>
            <button type="button" className="client-sign-out" onClick={signOut}>
              Sign out
            </button>
          </div>
        </header>
        <div className="content">
          {state === "loading" && (
            <div className="view">
              <Intro
                eyebrow={restaurantEyebrow}
                title="Loading your workspace…"
                description="Veroxa is checking your private restaurant records."
              />
            </div>
          )}
          {state === "error" && (
            <div className="view">
              <Intro
                eyebrow="PRIVATE WORKSPACE"
                title="Workspace temporarily unavailable"
                description="No data was changed. Try loading the private workspace again."
              />
              <button className="primary-button" onClick={() => void refresh()}>
                Try again
              </button>
            </div>
          )}
          {state === "ready" && view === "dashboard" && (
            <Dashboard snapshot={snapshot} restaurantName={restaurantName} />
          )}
          {state === "ready" && view === "requests" && (
            <MomoClientRequests restaurantId={restaurantId} busy={busy} />
          )}
          {state === "ready" && view === "setup" && (
            <Setup
              snapshot={snapshot}
              restaurantName={restaurantName}
              restaurantId={restaurantId}
              busy={busy}
              run={run}
            />
          )}
          {state === "ready" && view === "media" && (
            <Media
              snapshot={snapshot}
              restaurantName={restaurantName}
              restaurantId={restaurantId}
              busy={busy}
              run={run}
            />
          )}
          {state === "ready" && view === "content" && (
            <Content
              snapshot={snapshot}
              restaurantId={restaurantId}
              busy={busy}
              run={run}
            />
          )}
          {state === "ready" && view === "reports" && (
            <Reports snapshot={snapshot} restaurantName={restaurantName} />
          )}
          {state === "ready" && view === "services" && (
            <Services snapshot={snapshot} navigate={navigate} />
          )}
        </div>
        <nav
          className="mobile-nav client-mobile-nav"
          aria-label="Mobile navigation"
        >
          {mobilePrimaryNav.map((item) => (
            <a
              key={item}
              href={clientRoutes[item]}
              className={view === item ? "active" : ""}
              aria-current={view === item ? "page" : undefined}
            >
              <span>{clientLabels[item]}</span>
            </a>
          ))}
          <button
            type="button"
            className={
              mobileMoreOpen || mobileMoreNav.includes(view) ? "active" : ""
            }
            aria-expanded={mobileMoreOpen}
            aria-controls="client-mobile-more"
            onClick={() => setMobileMoreOpen((open) => !open)}
          >
            <span>More</span>
          </button>
        </nav>
      </section>
      {mobileMoreOpen && (
        <div
          className="client-mobile-more-backdrop"
          onClick={() => setMobileMoreOpen(false)}
        >
          <section
            ref={mobileMoreDialogRef}
            id="client-mobile-more"
            className="client-mobile-more"
            role="dialog"
            aria-modal="true"
            aria-labelledby="client-mobile-more-title"
            onClick={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <p className="eyebrow">{restaurantEyebrow}</p>
                <h2 id="client-mobile-more-title">More</h2>
              </div>
              <button
                ref={mobileMoreCloseRef}
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                aria-label="Close more menu"
              >
                Close
              </button>
            </header>
            {mobileMoreNav.map((item) => (
              <a
                key={item}
                href={clientRoutes[item]}
                className={view === item ? "active" : ""}
              >
                <strong>{clientLabels[item]}</strong>
                <span>
                  {item === "setup"
                    ? "Review restaurant details"
                    : item === "reports"
                      ? "Read approved updates"
                      : "Review online presence records"}
                </span>
              </a>
            ))}
            <Link href="/account/security">
              <strong>Account</strong>
              <span>Password and sign-in security</span>
            </Link>
            <button
              type="button"
              className="client-more-sign-out"
              onClick={signOut}
            >
              Sign out of Veroxa
            </button>
          </section>
        </div>
      )}
      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </main>
  );
}

function Dashboard({
  snapshot,
  restaurantName,
}: {
  snapshot: MomoClientSnapshot;
  restaurantName: string;
}) {
  const pendingDecisions = snapshot.contentDirections.filter(
    (item) =>
      !["pending", "in_review", "approved"].includes(
        item.confirmationStatus || "",
      ),
  ).length;
  return (
    <div className="view">
      <Intro
        eyebrow={restaurantName.toLocaleUpperCase("en-US")}
        title={`${restaurantName} workspace`}
        description="Review restaurant details, share media, make content decisions, send requests, and read approved updates."
      />
      <section className="momo-boundary">
        <strong>Your decisions stay in your control</strong>
        <span>
          Veroxa keeps work private until the required review and your approval
          are recorded.
        </span>
        <em>Private</em>
      </section>
      <section className="momo-metrics">
        <article>
          <span>Profile details</span>
          <strong>{snapshot.profile.truthFields.length}</strong>
          <small>restaurant facts on file</small>
        </article>
        <article>
          <span>Media</span>
          <strong>{snapshot.media.length}</strong>
          <small>private items shared</small>
        </article>
        <article>
          <span>Content decisions</span>
          <strong>{pendingDecisions}</strong>
          <small>waiting for you</small>
        </article>
        <article>
          <span>Approved updates</span>
          <strong>{snapshot.reports.length}</strong>
          <small>available reports</small>
        </article>
      </section>
      <section className="momo-module-grid client-action-grid">
        <a href={clientRoutes.requests}>
          <strong>Requests</strong>
          <span>Ask Veroxa for help and keep the conversation together.</span>
          <b>Open requests →</b>
        </a>
        <a href={clientRoutes.setup}>
          <strong>Restaurant setup</strong>
          <span>Review the business details Veroxa has on file.</span>
          <b>Review setup →</b>
        </a>
        <a href={clientRoutes.media}>
          <strong>Media library</strong>
          <span>
            Share a private JPG food image and follow it to unscheduled Veroxa
            Ready.
          </span>
          <b>Open media →</b>
        </a>
        <a href={clientRoutes.content}>
          <strong>Content</strong>
          <span>
            Review only directions that need your decision; routine preparation
            continues privately.
          </span>
          <b>Open content →</b>
        </a>
        <a href={clientRoutes.reports}>
          <strong>Reports</strong>
          <span>Read only approved, evidence-backed updates.</span>
          <b>Open reports →</b>
        </a>
        <a href={clientRoutes.services}>
          <strong>Services</strong>
          <span>
            See public profile records and what information may be needed later.
          </span>
          <b>Review records →</b>
        </a>
      </section>
    </div>
  );
}

export function MomoClientRequests({
  restaurantId,
  busy,
}: {
  restaurantId: string;
  busy: boolean;
}) {
  const [requests, setRequests] = useState<MomoClientRequest[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const selectedRef = useRef<string | null>(null);
  const selectionGeneration = useRef(0);
  const listLoadSequence = useRef(0);
  const [listState, setListState] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [messages, setMessages] = useState<MomoClientMessage[]>([]);
  const [threadState, setThreadState] = useState<
    "idle" | "loading" | "ready" | "error"
  >("idle");
  const [threadRequestId, setThreadRequestId] = useState<string | null>(null);
  const threadLoadSequence = useRef(0);
  const [requestType, setRequestType] =
    useState<MomoClientRequest["requestType"]>("support");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [priority, setPriority] =
    useState<MomoClientRequest["priority"]>("normal");
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestFeedback, setRequestFeedback] = useState<{
    kind: "status" | "error";
    text: string;
  } | null>(null);
  const [message, setMessage] = useState("");
  const [messageBusy, setMessageBusy] = useState(false);
  const [messageFeedback, setMessageFeedback] = useState<{
    kind: "status" | "error";
    text: string;
  } | null>(null);
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [messageKey, setMessageKey] = useState(() => crypto.randomUUID());

  const refreshRequests = useCallback(async (): Promise<
    MomoClientRequest[] | null
  > => {
    const sequence = ++listLoadSequence.current;
    setListState("loading");
    try {
      const next = await loadMomoClientRequests(restaurantId);
      if (sequence !== listLoadSequence.current) return null;
      setRequests(next);
      setListState("ready");
      return next;
    } catch {
      if (sequence !== listLoadSequence.current) return null;
      setRequests([]);
      setListState("error");
      throw new Error("requests_unavailable");
    }
  }, [restaurantId]);

  const reloadThread = useCallback(
    async (requestId: string): Promise<MomoClientMessage[] | null> => {
      const sequence = ++threadLoadSequence.current;
      setMessages([]);
      setThreadRequestId(null);
      setThreadState("loading");
      try {
        const next = await loadMomoClientMessages(requestId);
        if (sequence !== threadLoadSequence.current) return null;
        setMessages(next);
        setThreadRequestId(requestId);
        setThreadState("ready");
        return next;
      } catch {
        if (sequence !== threadLoadSequence.current) return null;
        setMessages([]);
        setThreadRequestId(requestId);
        setThreadState("error");
        throw new Error("conversation_unavailable");
      }
    },
    [],
  );

  const selectRequest = useCallback(
    (requestId: string | null) => {
      selectionGeneration.current += 1;
      threadLoadSequence.current += 1;
      selectedRef.current = requestId;
      setSelected(requestId);
      setMessages([]);
      setThreadRequestId(null);
      setThreadState(requestId ? "loading" : "idle");
      setMessage("");
      setMessageKey(crypto.randomUUID());
      setMessageFeedback(null);
      if (requestId) void reloadThread(requestId).catch(() => undefined);
    },
    [reloadThread],
  );

  useEffect(() => {
    void Promise.resolve()
      .then(() => refreshRequests())
      .catch(() => undefined);
    return () => {
      listLoadSequence.current += 1;
      threadLoadSequence.current += 1;
      selectionGeneration.current += 1;
    };
  }, [refreshRequests]);

  const retryRequestList = async () => {
    try {
      const next = await refreshRequests();
      if (
        next &&
        selectedRef.current &&
        !next.some((item) => item.id === selectedRef.current)
      ) {
        selectRequest(null);
      }
    } catch {
      // The explicit list error remains visible and no empty history is inferred.
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      busy ||
      requestBusy ||
      title.trim().length < 3 ||
      details.trim().length < 10
    )
      return;
    setRequestBusy(true);
    setRequestFeedback(null);
    let createdRequestId: string | null = null;
    try {
      createdRequestId = await createMomoClientRequest({
        restaurantId,
        requestType,
        title,
        details,
        priority,
        idempotencyKey: requestKey,
      });
      const next = await refreshRequests();
      if (!next?.some((item) => item.id === createdRequestId))
        throw new Error("request_readback_unavailable");
      selectRequest(createdRequestId);
      setTitle("");
      setDetails("");
      setPriority("normal");
      setRequestKey(crypto.randomUUID());
      setRequestFeedback({
        kind: "status",
        text: "Your private request was sent to Veroxa.",
      });
    } catch {
      setRequestFeedback({
        kind: "error",
        text: createdRequestId
          ? "Your request was accepted, but its private record could not be loaded yet. Retry with the same details to confirm it without creating a duplicate."
          : "Veroxa could not confirm whether this request was saved. Your details and retry key are unchanged; try again before starting a different request.",
      });
    } finally {
      setRequestBusy(false);
    }
  };

  const submitMessage = async (
    event: FormEvent<HTMLFormElement>,
    item: MomoClientRequest,
  ) => {
    event.preventDefault();
    const generation = selectionGeneration.current;
    const body = message.trim();
    if (
      busy ||
      messageBusy ||
      selectedRef.current !== item.id ||
      threadRequestId !== item.id ||
      threadState !== "ready" ||
      !body ||
      ["completed", "cancelled"].includes(item.status)
    )
      return;
    setMessageBusy(true);
    setMessageFeedback(null);
    let savedMessageId: string | null = null;
    try {
      savedMessageId = await appendMomoClientMessage(item.id, body, messageKey);
      if (
        generation !== selectionGeneration.current ||
        selectedRef.current !== item.id
      )
        return;
      const next = await reloadThread(item.id);
      if (
        generation !== selectionGeneration.current ||
        selectedRef.current !== item.id
      )
        return;
      if (!next?.some((entry) => entry.id === savedMessageId)) {
        setThreadRequestId(item.id);
        setThreadState("error");
        throw new Error("message_readback_unavailable");
      }
      setMessage("");
      setMessageKey(crypto.randomUUID());
      setMessageFeedback({ kind: "status", text: "Your message was added." });
    } catch {
      if (
        generation === selectionGeneration.current &&
        selectedRef.current === item.id
      ) {
        setMessageFeedback({
          kind: "error",
          text: savedMessageId
            ? "Your message was accepted, but the thread could not be confirmed. Reload the thread before replying again."
            : "Your message was not confirmed. The draft and retry key are unchanged; reload the thread and try again.",
        });
      }
    } finally {
      setMessageBusy(false);
    }
  };

  const requestDraftChanged = () => {
    setRequestKey(crypto.randomUUID());
    setRequestFeedback(null);
  };
  const visibleMessages = threadRequestId === selected ? messages : [];
  const visibleThreadState =
    threadRequestId === selected ? threadState : selected ? "loading" : "idle";

  return (
    <div className="view">
      <Intro
        eyebrow="PRIVATE REQUESTS"
        title="Ask Veroxa for help"
        description="Create a request and keep its conversation in one private place."
      />
      <form
        className="momo-panel momo-form"
        onSubmit={(event) => void submit(event)}
      >
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">NEW REQUEST</p>
            <h2>What do you need?</h2>
          </div>
        </div>
        <label>
          Request type
          <select
            disabled={busy || requestBusy}
            value={requestType}
            onChange={(event) => {
              setRequestType(
                event.target.value as MomoClientRequest["requestType"],
              );
              requestDraftChanged();
            }}
          >
            <option value="support">General help</option>
            <option value="onboarding">Restaurant setup</option>
            <option value="truth_update">Business detail update</option>
            <option value="media">Media</option>
            <option value="content">Content</option>
            <option value="website">Website</option>
            <option value="reporting">Report question</option>
          </select>
        </label>
        <label>
          Title
          <input
            disabled={busy || requestBusy}
            value={title}
            minLength={3}
            maxLength={120}
            required
            onChange={(event) => {
              setTitle(event.target.value);
              requestDraftChanged();
            }}
          />
        </label>
        <label>
          Details
          <textarea
            disabled={busy || requestBusy}
            value={details}
            minLength={10}
            maxLength={4000}
            required
            rows={4}
            onChange={(event) => {
              setDetails(event.target.value);
              requestDraftChanged();
            }}
          />
        </label>
        <label>
          Priority
          <select
            disabled={busy || requestBusy}
            value={priority}
            onChange={(event) => {
              setPriority(event.target.value as MomoClientRequest["priority"]);
              requestDraftChanged();
            }}
          >
            <option value="normal">Normal</option>
            <option value="urgent">Urgent</option>
          </select>
        </label>
        {requestFeedback && (
          <p
            className={
              requestFeedback.kind === "error"
                ? "momo-warning"
                : "momo-form-note"
            }
            role={requestFeedback.kind === "error" ? "alert" : "status"}
          >
            {requestFeedback.text}
          </p>
        )}
        <button
          type="submit"
          className="primary-button"
          disabled={
            busy ||
            requestBusy ||
            title.trim().length < 3 ||
            details.trim().length < 10
          }
        >
          {requestBusy ? "Confirming request…" : "Send request"}
        </button>
      </form>
      <section className="momo-panel">
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">YOUR REQUESTS</p>
            <h2>Private history</h2>
          </div>
          <span>{listState === "ready" ? requests.length : "—"}</span>
        </div>
        {listState === "loading" ? (
          <Empty
            title="Loading your requests…"
            detail="Only confirmed private records will be shown."
          />
        ) : listState === "error" ? (
          <div>
            <Empty
              title="Requests are temporarily unavailable."
              detail="No empty history is being inferred. Try loading the private records again."
            />
            <button
              type="button"
              className="secondary-button"
              onClick={() => void retryRequestList()}
            >
              Try again
            </button>
          </div>
        ) : requests.length === 0 ? (
          <Empty
            title="No requests yet."
            detail="Create one above when you need Veroxa’s help."
          />
        ) : (
          <div className="momo-record-list">
            {requests.map((item) => {
              const isSelected = selected === item.id;
              const context = [
                item.context.affectedField
                  ? `Affected detail: ${item.context.affectedField}`
                  : "",
                item.context.affectedPlatform
                  ? `Affected surface: ${item.context.affectedPlatform}`
                  : "",
                item.context.suggestedCorrection
                  ? `Suggested correction: ${item.context.suggestedCorrection}`
                  : "",
              ].filter(Boolean);
              return (
                <article key={item.id}>
                  <button
                    type="button"
                    className="momo-record-button"
                    onClick={() => selectRequest(item.id)}
                    aria-expanded={isSelected}
                  >
                    <span>
                      <strong>{item.title}</strong>
                      <small>
                        {item.createdByRole === "team"
                          ? "From Veroxa"
                          : "From you"}{" "}
                        ·{" "}
                        {item.requestCategory
                          ? clientRequestReasonLabels[item.requestCategory]
                          : label(item.requestType)}{" "}
                        · {when(item.updatedAt)}
                      </small>
                    </span>
                    <Status value={item.status} />
                  </button>
                  {isSelected && (
                    <div className="momo-thread">
                      <section
                        className="momo-request-reference"
                        aria-label="Request details"
                      >
                        <strong>Request details</strong>
                        <p>{item.details}</p>
                        {item.subjectType && (
                          <small>
                            Linked record: {label(item.subjectType)}
                          </small>
                        )}
                        {context.map((entry) => (
                          <small key={entry}>{entry}</small>
                        ))}
                      </section>
                      {visibleThreadState === "loading" ? (
                        <Empty
                          title="Loading the private conversation…"
                          detail="A previous request’s messages are never shown here."
                        />
                      ) : visibleThreadState === "error" ? (
                        <div>
                          <Empty
                            title="Conversation temporarily unavailable."
                            detail="No messages are being inferred. Reload before sending another reply."
                          />
                          <button
                            type="button"
                            disabled={busy || messageBusy}
                            onClick={() =>
                              void reloadThread(item.id).catch(() => undefined)
                            }
                          >
                            Reload conversation
                          </button>
                        </div>
                      ) : visibleMessages.length === 0 ? (
                        <Empty
                          title="No messages yet."
                          detail="The complete request details above are the persisted context."
                        />
                      ) : (
                        visibleMessages.map((entry) => (
                          <p key={entry.id}>
                            <strong>
                              {entry.senderRole === "client" ? "You" : "Veroxa"}
                            </strong>
                            <span>{entry.body}</span>
                            <small>{when(entry.createdAt)}</small>
                          </p>
                        ))
                      )}
                      {messageFeedback && (
                        <p
                          className={
                            messageFeedback.kind === "error"
                              ? "momo-warning"
                              : "momo-form-note"
                          }
                          role={
                            messageFeedback.kind === "error"
                              ? "alert"
                              : "status"
                          }
                        >
                          {messageFeedback.text}
                        </p>
                      )}
                      {["completed", "cancelled"].includes(item.status) ? (
                        <p className="momo-form-note">
                          This request is closed. Its confirmed private history
                          remains available, but new replies cannot be added.
                        </p>
                      ) : (
                        visibleThreadState === "ready" && (
                          <form
                            onSubmit={(event) =>
                              void submitMessage(event, item)
                            }
                          >
                            <label>
                              Reply
                              <textarea
                                disabled={busy || messageBusy}
                                value={message}
                                minLength={1}
                                maxLength={4000}
                                onChange={(event) => {
                                  setMessage(event.target.value);
                                  setMessageKey(crypto.randomUUID());
                                  setMessageFeedback(null);
                                }}
                              />
                            </label>
                            <button
                              type="submit"
                              disabled={busy || messageBusy || !message.trim()}
                            >
                              {messageBusy ? "Confirming reply…" : "Send reply"}
                            </button>
                          </form>
                        )
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function Setup({
  snapshot,
  restaurantName,
  restaurantId,
  busy,
  run,
}: {
  snapshot: MomoClientSnapshot;
  restaurantName: string;
  restaurantId: string;
  busy: boolean;
  run: MomoClientRun;
}) {
  const currentValues = useMemo(
    () =>
      Object.fromEntries(
        snapshot.profile.truthFields.map((item) => [
          item.id,
          momoOwnerTruthEditableValue(item.value),
        ]),
      ),
    [snapshot.profile.truthFields],
  );
  const truthSignature = useMemo(
    () =>
      snapshot.profile.truthFields
        .map((item) => `${item.id}:${item.updatedAt || ""}`)
        .sort()
        .join("|"),
    [snapshot.profile.truthFields],
  );
  const [draft, setDraft] = useState<{
    signature: string;
    values: Record<string, string>;
  }>({ signature: truthSignature, values: currentValues });
  const values =
    draft.signature === truthSignature ? draft.values : currentValues;
  const setValues = (
    update: (current: Record<string, string>) => Record<string, string>,
  ) =>
    setDraft((current) => ({
      signature: truthSignature,
      values: update(
        current.signature === truthSignature ? current.values : currentValues,
      ),
    }));
  const [ownerSnapshotLoad, setOwnerSnapshotLoad] = useState<{
    signature: string;
    state: "ready" | "error";
    snapshots: Record<string, string>;
  }>({ signature: "", state: "error", snapshots: {} });
  const ownerSnapshots =
    ownerSnapshotLoad.signature === truthSignature
      ? ownerSnapshotLoad.snapshots
      : {};
  const ownerSnapshotState =
    ownerSnapshotLoad.signature === truthSignature
      ? ownerSnapshotLoad.state
      : "loading";
  const pendingFor = (subjectId: string) =>
    snapshot.decisions.some(
      (item) =>
        item.subjectId === subjectId &&
        ["pending", "in_review"].includes(item.status),
    );

  useEffect(() => {
    let active = true;
    void loadMomoOwnerTruthSubjectSnapshots(restaurantId)
      .then((items) => {
        if (!active) return;
        setOwnerSnapshotLoad({
          signature: truthSignature,
          state: "ready",
          snapshots: Object.fromEntries(
            items.map((item) => [
              item.truthFieldId,
              item.subjectSnapshotSha256,
            ]),
          ),
        });
      })
      .catch(() => {
        if (!active) return;
        setOwnerSnapshotLoad({
          signature: truthSignature,
          state: "error",
          snapshots: {},
        });
      });
    return () => {
      active = false;
    };
  }, [restaurantId, truthSignature]);

  const changedCount = snapshot.profile.truthFields.filter(
    (item) =>
      (values[item.id] || "").trim() !== (currentValues[item.id] || "").trim(),
  ).length;
  const completeProfile =
    snapshot.profile.truthFields.length > 0 &&
    snapshot.profile.truthFields.every((item) =>
      Boolean(ownerSnapshots[item.id] && (values[item.id] || "").trim()),
    );
  const confirmCompleteProfile = async (): Promise<string> => {
    if (!completeProfile) throw new Error("owner_truth_confirmation_invalid");
    const result = await confirmAllMomoOwnerTruth({
      restaurantId,
      items: snapshot.profile.truthFields.map((item) => {
        const raw = values[item.id].trim();
        const corrected = raw !== (currentValues[item.id] || "").trim();
        return {
          truthFieldId: item.id,
          subjectSnapshotSha256: ownerSnapshots[item.id],
          decision: corrected ? ("correct" as const) : ("confirm" as const),
          proposedValue: corrected
            ? momoOwnerTruthStoredValue(item.fieldKey, raw)
            : null,
          notes: corrected
            ? `${restaurantName} corrected ${item.fieldKey} while confirming the complete restaurant profile.`
            : null,
        };
      }),
    });
    return `${result.confirmationsApplied} restaurant details were confirmed directly by ${restaurantName}.`;
  };

  return (
    <div className="view">
      <Intro
        eyebrow="RESTAURANT SETUP"
        title={`Confirm ${restaurantName} details`}
        description="Review every business detail, correct anything that is wrong, then confirm the complete restaurant profile directly."
      />
      <section className="momo-boundary">
        <strong>The restaurant owns these facts</strong>
        <span>
          Your complete confirmation applies directly as owner-confirmed
          business truth. Team Faraz cannot approve, replace, or partially apply
          it.
        </span>
        <em>Restaurant decision</em>
      </section>
      <section className="momo-panel">
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">BUSINESS DETAILS</p>
            <h2>Complete restaurant profile</h2>
          </div>
          <span>{snapshot.profile.truthFields.length}</span>
        </div>
        {snapshot.profile.truthFields.length === 0 ? (
          <Empty
            title="No business details are ready."
            detail="Veroxa will add the complete reviewable profile here first."
          />
        ) : (
          <div className="momo-record-list">
            {snapshot.profile.truthFields.map((item) => {
              const definition = MOMO_OWNER_TRUTH_FIELD_INPUTS.find(
                ([key]) => key === item.fieldKey,
              );
              const inputType = definition?.[3] || "textarea";
              const raw = values[item.id] || "";
              const changed =
                raw.trim() !== (currentValues[item.id] || "").trim();
              const update = (value: string) =>
                setValues((current) => ({ ...current, [item.id]: value }));
              return (
                <article key={item.id}>
                  <div>
                    <strong>{definition?.[2] || label(item.fieldKey)}</strong>
                    {inputType === "textarea" ? (
                      <textarea
                        rows={2}
                        required
                        value={raw}
                        onChange={(event) => update(event.target.value)}
                      />
                    ) : inputType === "halal_select" ? (
                      <select
                        required
                        value={raw}
                        onChange={(event) => update(event.target.value)}
                      >
                        <option value="">Select the restaurant’s status</option>
                        <option value="yes">Yes</option>
                        <option value="no">No</option>
                      </select>
                    ) : (
                      <input
                        type={inputType}
                        required
                        value={raw}
                        onChange={(event) => update(event.target.value)}
                      />
                    )}
                    <small>
                      {changed
                        ? "Your correction will replace the current value."
                        : label(item.status)}
                    </small>
                  </div>
                  <Status
                    value={changed ? "restaurant_correction" : item.status}
                  />
                </article>
              );
            })}
          </div>
        )}
        {ownerSnapshotState === "error" && (
          <p className="momo-warning" role="alert">
            The exact profile version could not be verified. Refresh before
            confirming; no details were changed.
          </p>
        )}
        {snapshot.profile.truthFields.length > 0 && (
          <>
            <div className="momo-review-save-status" aria-live="polite">
              <strong>
                {changedCount > 0
                  ? `${changedCount} restaurant correction${changedCount === 1 ? "" : "s"}`
                  : "All shown values are unchanged"}
              </strong>
              <span>
                All details apply together or none do. This is not a Team Veroxa
                confirmation step.
              </span>
            </div>
            <div className="momo-decision">
              <button
                className="primary-button"
                disabled={
                  busy || ownerSnapshotState !== "ready" || !completeProfile
                }
                onClick={() =>
                  void run(
                    confirmCompleteProfile,
                    `All restaurant details were confirmed directly by ${restaurantName}.`,
                  )
                }
              >
                {busy
                  ? "Confirming complete profile…"
                  : "Confirm all restaurant details"}
              </button>
              <a className="secondary-button" href={clientRoutes.requests}>
                Ask Veroxa for help
              </a>
            </div>
          </>
        )}
      </section>
      <section className="momo-panel">
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">SETUP CHECKLIST</p>
            <h2>Items for your review</h2>
          </div>
          <span>{snapshot.profile.steps.length}</span>
        </div>
        {snapshot.profile.steps.map((step) => {
          const pending = pendingFor(step.id);
          return (
            <article className="momo-mini" key={step.id}>
              <span>
                <strong>{step.title}</strong>
                <small>{label(step.status)}</small>
              </span>
              <Status value={pending ? "pending" : step.status} />
              <div className="momo-decision">
                <button
                  disabled={
                    busy || pending || step.status !== "ready_for_review"
                  }
                  onClick={() =>
                    void run(
                      () =>
                        submitMomoClientDecision({
                          restaurantId,
                          subjectType: "onboarding_step",
                          subjectId: step.id,
                          kind: "onboarding",
                          decision: "confirm",
                          proposedValue: { stepKey: step.stepKey },
                        }),
                      "This setup item was submitted as complete.",
                    )
                  }
                >
                  Confirm complete
                </button>
                <button
                  disabled={busy || pending}
                  onClick={() =>
                    void run(
                      () =>
                        submitMomoClientDecision({
                          restaurantId,
                          subjectType: "onboarding_step",
                          subjectId: step.id,
                          kind: "onboarding",
                          decision: "needs_help",
                          notes: `Help requested for ${step.title}.`,
                        }),
                      "Veroxa was asked to help with this setup item.",
                    )
                  }
                >
                  Need help
                </button>
              </div>
            </article>
          );
        })}
      </section>
    </div>
  );
}

function mediaUploadAttentionMessage(
  errorCode: string,
  failureReceipt: MomoMediaFinalizeFailureReceipt | null,
): string {
  const handoff =
    failureReceipt?.status === "team_exception_recorded"
      ? " The exception receipt is recorded, so Team Faraz owns the next step; you do not need to retry or upload another copy."
      : " Your upload is saved and queued for private recovery. Veroxa is confirming its recovery status; do not upload another copy. Nothing was posted or connected.";
  if (errorCode === "media_not_platform_ready") {
    return `Your original and upload instruction were saved privately. Veroxa found a file-fit exception.${handoff}`;
  }
  if (errorCode === "media_verification_failed") {
    return `Your original and upload instruction were saved privately. Veroxa found a secure-check exception.${handoff}`;
  }
  if (errorCode === "media_registration_response_invalid") {
    return `Your original was saved privately while Veroxa confirms its upload receipt.${handoff}`;
  }
  return `Your original and upload instruction were saved privately. Veroxa is handling a processing exception.${handoff} Nothing was posted or connected.`;
}

function Media({
  snapshot,
  restaurantName,
  restaurantId,
  busy,
  run,
}: {
  snapshot: MomoClientSnapshot;
  restaurantName: string;
  restaurantId: string;
  busy: boolean;
  run: MomoClientRun;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [uploadKey, setUploadKey] = useState(0);
  const [uploadAttested, setUploadAttested] = useState(false);
  const [selectedFileToken, setSelectedFileToken] = useState<number | null>(
    null,
  );
  const [attestedFileToken, setAttestedFileToken] = useState<number | null>(
    null,
  );
  const [fileValidationBusy, setFileValidationBusy] = useState(false);
  const fileSelectionSequence = useRef(0);
  const [uploadError, setUploadError] = useState("");
  const [revokeReason, setRevokeReason] = useState<Record<string, string>>({});
  const chooseFile = async (next: File | null) => {
    const selectionToken = ++fileSelectionSequence.current;
    setUploadError("");
    setUploadAttested(false);
    setAttestedFileToken(null);
    setSelectedFileToken(null);
    setFile(null);
    setFileValidationBusy(Boolean(next));
    if (!next) return;
    if (next.type !== "image/jpeg") {
      setUploadError(
        "Choose a JPEG image. PNG, WebP, HEIC/HEIF, and video can be assessed separately but do not enter this Ready workflow.",
      );
      setFileValidationBusy(false);
      return;
    }
    if (next.size < 10 * 1024 || next.size > 5 * 1024 * 1024) {
      setUploadError("Choose a JPEG between 10 KB and 5 MB.");
      setFileValidationBusy(false);
      return;
    }
    if (typeof createImageBitmap === "function") {
      try {
        const bitmap = await createImageBitmap(next);
        const ratio = bitmap.width / bitmap.height;
        const readyDimensions =
          bitmap.width >= 320 &&
          bitmap.height >= 250 &&
          bitmap.width <= 12_000 &&
          bitmap.height <= 12_000 &&
          ratio >= 0.8 &&
          ratio <= 1.91;
        bitmap.close();
        if (!readyDimensions) {
          setUploadError(
            "Choose a JPEG at least 320 × 250 px, no more than 12,000 px on either edge, with a 4:5 to 1.91:1 aspect ratio.",
          );
          setFileValidationBusy(false);
          return;
        }
      } catch {
        if (selectionToken !== fileSelectionSequence.current) return;
        setUploadError(
          "This image could not be fully decoded. Choose a valid JPEG file.",
        );
        setFileValidationBusy(false);
        return;
      }
    }
    if (selectionToken !== fileSelectionSequence.current) return;
    setFile(next);
    setSelectedFileToken(selectionToken);
    setFileValidationBusy(false);
  };
  const finishUploadOutcome = (
    outcome: MomoClientMediaUploadOutcome,
  ): string => {
    if (outcome.status === "uploaded_but_needs_attention") {
      if (
        outcome.assetId === null &&
        outcome.failureReceipt?.status !== "team_exception_recorded"
      ) {
        throw new MomoClientMediaUploadRetryError(
          outcome.errorCode,
          outcome.storagePath,
        );
      }
      const message = mediaUploadAttentionMessage(
        outcome.errorCode,
        outcome.failureReceipt,
      );
      fileSelectionSequence.current += 1;
      setFile(null);
      setSelectedFileToken(null);
      setAttestedFileToken(null);
      setUploadKey((value) => value + 1);
      setUploadAttested(false);
      setUploadError(message);
      return message;
    }
    fileSelectionSequence.current += 1;
    setFile(null);
    setSelectedFileToken(null);
    setAttestedFileToken(null);
    setUploadKey((value) => value + 1);
    setUploadAttested(false);
    setUploadError("");
    if (!outcome.assessment) {
      return "Your image and upload instruction were saved. Veroxa is handling the remaining private assessment; you do not need to do anything. Nothing was posted or connected.";
    }
    if (!outcome.associationRecorded) {
      return "Your image was assessed privately and its upload instruction is saved. Veroxa is confirming the remaining association record; you do not need to upload another copy.";
    }
    return outcome.assessment.reused
      ? "Veroxa reused the same byte-level assessment. This upload keeps its own permission and restaurant-association record. Nothing was posted."
      : "Your image was assessed and tagged privately. Nothing was posted, scheduled, or connected.";
  };
  const submitUpload = async (): Promise<string> => {
    if (!file) throw new Error("media_file_required");
    if (!uploadAttested) throw new Error("media_rights_attestation_required");
    if (selectedFileToken === null || attestedFileToken !== selectedFileToken) {
      throw new Error("media_rights_attestation_required");
    }
    const submittedFile = file;
    setUploadError("");
    try {
      return finishUploadOutcome(
        await uploadMomoClientMedia({
          restaurantId,
          file: submittedFile,
          usageScope: [...MOMO_CLIENT_UPLOAD_SCOPE],
          restaurantAssociation: "represents_current_restaurant_offering",
          associationNote:
            "Authenticated restaurant uploader attested that this image depicts a current restaurant offering.",
          rightsAttested: uploadAttested,
        }),
      );
    } catch (error) {
      if (error instanceof MomoClientMediaUploadRetryError) {
        setUploadError(MEDIA_UPLOAD_RETRY_MESSAGE);
      }
      throw error;
    }
  };
  const newest = snapshot.media[0];
  const newestAssessable = Boolean(
    newest && ["image/jpeg", "image/png"].includes(newest.mimeType),
  );
  const newestSourceMediaDiscarded = newest?.sourceMediaDiscarded === true;
  const newestRestaurantContentEligible = Boolean(
    newest &&
    !newestSourceMediaDiscarded &&
    newest.privateAssessmentStatus === "completed" &&
    newest.platformReady &&
    hasStrongPrivateFoodEvidence(newest.privateAssessment) &&
    newest.mimeType === "image/jpeg" &&
    newest.restaurantAssociation === "represents_current_restaurant_offering" &&
    newest.associationEvidenceClass === "real_owner",
  );
  const newestWorkflow = resolveMomoMediaWorkflow({
    hasAsset: Boolean(newest),
    assetStatus: newest?.status,
    rightsStatus: newest?.rightsStatus,
    rightsValidFrom: newest?.validFrom,
    rightsExpiresAt: newest?.expiresAt,
    reviewStatus: newest?.reviewStatus,
    publicUseApproved: newest?.publicUseApproved,
    renditionStatus: newest?.renditionStatus,
  });
  const newestV2Known = Boolean(newest?.pipelineStatus);
  const newestV2Ready =
    !newestSourceMediaDiscarded &&
    newest?.pipelineStatus === "veroxa_ready" &&
    newestWorkflow.rightsConfirmed &&
    newestRestaurantContentEligible;
  const newestV2Verified = newest?.pipelineVerificationStatus === "verified";
  const newestV2Preparing =
    !newestSourceMediaDiscarded &&
    newest?.pipelineStatus === "processing" &&
    newestWorkflow.rightsConfirmed &&
    newestRestaurantContentEligible;
  const newestV2Attention =
    !newestSourceMediaDiscarded &&
    (newest?.pipelineStatus === "needs_attention" ||
      (newestV2Known && !newestWorkflow.rightsConfirmed));
  const newestReady = newestV2Ready;
  const newestVerified = newestV2Known
    ? newestV2Verified && !newestV2Attention
    : newestWorkflow.reviewApproved;
  const newestPrepared = newestV2Known
    ? newestV2Preparing || newestV2Ready
    : newestWorkflow.improvementReady;

  const readbackUnavailable = Boolean(
    newest && newestWorkflow.reviewApproved && !snapshot.mediaReadbackAvailable,
  );
  return (
    <div className="view">
      <Intro
        eyebrow="PRIVATE MEDIA"
        title="Upload once; Veroxa prepares the complete package"
        description="After your eligible JPEG upload, Veroxa handles private assessment, faithful image enhancement, factual copy, SEO, hashtags, alt text, and Instagram, Facebook, and Google Business variants. The original is preserved and every generated image is byte-verified. Nothing is posted from this screen."
      />
      <section className="momo-media-journey" aria-label="Media workflow">
        <div>
          <p className="eyebrow">WHAT HAPPENS NEXT</p>
          <h2>
            {newestSourceMediaDiscarded
              ? "Your newest image is excluded from future Ready use"
              : newestReady
                ? "Your newest image is Veroxa Ready"
                : newestV2Attention
                  ? "Team Faraz owns the current exception"
                  : newest?.privateAssessmentStatus === "failed"
                    ? "Team Faraz owns the assessment exception"
                    : newest?.privateAssessmentStatus === "completed"
                      ? "Veroxa is preparing your platform package"
                      : newest
                        ? "Veroxa is handling your newest upload"
                        : "Your first upload starts here"}
          </h2>
          <p>
            {newest && !snapshot.mediaAssessmentReadbackAvailable
              ? "Your original remains private and unchanged while Veroxa restores the status readback. No action is needed from you."
              : newestSourceMediaDiscarded
                ? "Team discarded these exact image bytes from future content and Veroxa Ready for this restaurant. Every duplicate upload and asset record with the same SHA-256 hash is excluded; the immutable original and audit evidence remain stored."
                : newest && !newestAssessable
                  ? "This earlier original remains private. Team Faraz will contact you only if a replacement is genuinely needed."
                  : newestV2Attention
                    ? "Preparation stopped safely and is in Team Faraz’s exception queue. You do not need to retry or upload another copy."
                    : newest?.privateAssessmentStatus === "failed"
                      ? "The private assessment stopped safely and is now a Team Faraz exception. You do not need to do anything."
                      : newest?.assessmentReusedFromId
                        ? "Veroxa reused only the identical-byte visual assessment. Permissions and restaurant association remain separate for this upload."
                        : newestV2Ready
                          ? "Image quality, factual copy, SEO, hashtags, alt text, and Instagram, Facebook, and Google Business variants are evidence-complete. Team’s Ready decision is separate; nothing was scheduled, posted, or connected."
                          : newest?.privateAssessmentStatus === "completed" &&
                              !newestRestaurantContentEligible
                            ? "Neutral tags are ready. Team Faraz will resolve any remaining rights or restaurant-fact gate and contact you only if needed."
                            : newestV2Preparing
                              ? "Veroxa is verifying image quality and preparing all three platform packages from current owner-confirmed facts. The original remains unchanged unless a separate enhancement is generated and verified."
                              : newestV2Verified
                                ? "Private checks passed; Veroxa is handling the remaining owner-rights and association gates."
                                : readbackUnavailable
                                  ? "Legacy rendition status is temporarily unavailable. Your original remains private and unchanged."
                                  : newestWorkflow.nextAction ===
                                      "confirm_rights"
                                    ? "Team Faraz will contact you if the permission record needs to be renewed."
                                    : newest
                                      ? "Your upload is saved and Veroxa is handling it."
                                      : "Choose an eligible JPEG. Veroxa will preserve the original, create only a faithful byte-verified enhancement, and prepare the complete platform package."}
          </p>
        </div>
        <ol>
          <li className={newestWorkflow.uploaded ? "done" : "current"}>
            <b>1</b>
            <span>
              <strong>Uploaded</strong>
              <small>
                {newestWorkflow.uploaded
                  ? "Private original saved"
                  : "Choose a file"}
              </small>
            </span>
          </li>
          <li
            className={
              newest?.privateAssessmentStatus === "completed"
                ? "done"
                : newestWorkflow.uploaded
                  ? "current"
                  : ""
            }
          >
            <b>2</b>
            <span>
              <strong>Assess privately</strong>
              <small>
                {newest?.privateAssessmentStatus === "completed"
                  ? "Neutral tags ready"
                  : newest?.privateAssessmentStatus === "failed"
                    ? "Assessment stopped safely"
                    : "Visible evidence only"}
              </small>
            </span>
          </li>
          <li
            className={
              !newestSourceMediaDiscarded && newestPrepared
                ? newestV2Ready
                  ? "done"
                  : "current"
                : !newestSourceMediaDiscarded && newestVerified
                  ? "current"
                  : ""
            }
          >
            <b>3</b>
            <span>
              <strong>Improve + package</strong>
              <small>
                {newestV2Ready
                  ? "Image, SEO, and 3 platforms ready"
                  : newestSourceMediaDiscarded
                    ? "Permanently excluded"
                    : "Veroxa handles preparation"}
              </small>
            </span>
          </li>
          <li className={newestReady ? "done" : ""}>
            <b>4</b>
            <span>
              <strong>Veroxa Ready</strong>
              <small>
                {newestReady
                  ? "Awaiting Team decision"
                  : newestSourceMediaDiscarded
                    ? "Future use excluded"
                    : "No schedule or posting"}
              </small>
            </span>
          </li>
        </ol>
        <em>Private · no posting</em>
      </section>
      <form
        id="client-media-upload"
        className="momo-panel momo-form client-media-upload"
        onSubmit={(event) => {
          event.preventDefault();
          if (!file || !uploadAttested) return;
          if (
            selectedFileToken === null ||
            attestedFileToken !== selectedFileToken
          )
            return;
          void run(
            submitUpload,
            "Your image and upload instruction were saved privately.",
          );
        }}
      >
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">STEP 1 · UPLOAD</p>
            <h2>Add a food image</h2>
            <small>
              JPEG · high-resolution originals supported · 10 KB to 5 MB · 320 ×
              250 px minimum · 12,000 px maximum edge · ratio 4:5–1.91:1 ·
              original unchanged.
            </small>
          </div>
        </div>
        <label className="client-file-picker">
          Food image
          <input
            key={uploadKey}
            type="file"
            disabled={busy}
            accept="image/jpeg,.jpg,.jpeg"
            onChange={(event) =>
              void chooseFile(event.target.files?.[0] || null)
            }
          />
          <span>
            {fileValidationBusy
              ? "Checking image…"
              : file
                ? file.name
                : "Choose from your phone or computer"}
          </span>
        </label>
        {uploadError && (
          <p className="momo-warning" role="alert">
            {uploadError}
          </p>
        )}
        <label className="momo-check client-rights-check">
          <input
            type="checkbox"
            checked={
              uploadAttested &&
              selectedFileToken !== null &&
              attestedFileToken === selectedFileToken
            }
            disabled={busy || fileValidationBusy || !file}
            onChange={(event) => {
              setUploadAttested(event.target.checked);
              setAttestedFileToken(
                event.target.checked ? selectedFileToken : null,
              );
            }}
            required
          />
          <span>
            I confirm I own this image or have permission to provide it, and
            that it depicts a current offering from {restaurantName}, for
            Instagram, Facebook, and Google Business content preparation. This
            attestation applies only to this upload and does not authorize
            posting or connect any account.
          </span>
        </label>
        <p className="momo-form-note">
          Choose the image, confirm permission and restaurant association, and
          stop there. Veroxa handles image-quality verification, SEO, and all
          three platform packages. A separate enhancement is represented only
          after its generated file is byte-verified. Team Faraz sees the
          completed package after Veroxa Ready, unless a specific exception
          needs attention. Nothing is scheduled, posted, or connected from this
          screen.
        </p>
        <button
          className="primary-button"
          disabled={busy || !file || !uploadAttested}
        >
          {busy ? "Saving your upload…" : "Confirm and upload"}
        </button>
      </form>
      {!snapshot.mediaPipelineReadbackAvailable &&
        snapshot.media.length > 0 && (
          <p className="momo-warning client-readback-warning" role="status">
            Preparation status is temporarily unavailable. Originals and
            permissions remain safe; refresh this page to check again.
          </p>
        )}
      <section className="momo-panel" id="client-media-library">
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">YOUR MEDIA</p>
            <h2>Private originals and verified history</h2>
            <small>
              Newest first. Veroxa uses an unchanged original when it already
              meets the platform-safe envelope; any actual legacy rendition is
              labeled separately.
            </small>
          </div>
          <span>{snapshot.media.length}</span>
        </div>
        {snapshot.media.length === 0 ? (
          <Empty
            title="No media has been shared."
            detail="Upload a first image above when it is ready."
          />
        ) : (
          <div className="momo-card-grid client-media-grid">
            {snapshot.media.map((item, index) => (
              <ClientMediaCard
                key={item.id}
                item={item}
                eager={index === 0}
                readbackAvailable={snapshot.mediaReadbackAvailable}
                restaurantId={restaurantId}
                busy={busy}
                revokeReason={revokeReason[item.id] || ""}
                setRevokeReason={(value) =>
                  setRevokeReason((current) => ({
                    ...current,
                    [item.id]: value,
                  }))
                }
                run={run}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ClientMediaCard({
  item,
  eager,
  readbackAvailable,
  restaurantId,
  busy,
  revokeReason,
  setRevokeReason,
  run,
}: {
  item: MomoClientSnapshot["media"][number];
  eager: boolean;
  readbackAvailable: boolean;
  restaurantId: string;
  busy: boolean;
  revokeReason: string;
  setRevokeReason: (value: string) => void;
  run: MomoClientRun;
}) {
  const workflow = resolveMomoMediaWorkflow({
    hasAsset: true,
    assetStatus: item.status,
    rightsStatus: item.rightsStatus,
    rightsValidFrom: item.validFrom,
    rightsExpiresAt: item.expiresAt,
    reviewStatus: item.reviewStatus,
    publicUseApproved: item.publicUseApproved,
    renditionStatus: item.renditionStatus,
  });

  const assessableImage = ["image/jpeg", "image/png"].includes(item.mimeType);
  const verificationPending =
    !item.sourceMediaDiscarded &&
    assessableImage &&
    item.status === "uploaded" &&
    item.privateAssessmentStatus === null;
  const restaurantContentEligible =
    !item.sourceMediaDiscarded &&
    item.privateAssessmentStatus === "completed" &&
    hasStrongPrivateFoodEvidence(item.privateAssessment) &&
    item.platformReady &&
    item.mimeType === "image/jpeg" &&
    item.restaurantAssociation === "represents_current_restaurant_offering" &&
    item.associationEvidenceClass === "real_owner";
  const v2Known = item.pipelineStatus !== null;
  const v2Ready =
    !item.sourceMediaDiscarded &&
    item.pipelineStatus === "veroxa_ready" &&
    workflow.rightsConfirmed &&
    restaurantContentEligible;
  const v2Verified = item.pipelineVerificationStatus === "verified";
  const v2Preparing =
    !item.sourceMediaDiscarded &&
    item.pipelineStatus === "processing" &&
    workflow.rightsConfirmed &&
    restaurantContentEligible;
  const v2Attention =
    !item.sourceMediaDiscarded &&
    (item.pipelineStatus === "needs_attention" ||
      (v2Known && !workflow.rightsConfirmed));
  const v2AttentionReasons: MomoClientAttentionReason[] =
    workflow.rightsConfirmed
      ? item.pipelineAttentionReasons
      : ["permission_needs_update"];
  const ready = v2Ready;
  const status = item.sourceMediaDiscarded
    ? "discarded"
    : v2Attention
      ? "needs_attention"
      : item.privateAssessmentStatus === "completed" &&
          !restaurantContentEligible
        ? "assessed_private"
        : (item.pipelineStatus ?? (item.reviewStatus || item.status));
  return (
    <article className="momo-small-card client-media-card">
      <div
        className={
          ready ? "client-media-comparison ready" : "client-media-comparison"
        }
      >
        <ClientPrivateMediaPreview
          storagePath={item.storagePath}
          mimeType={item.mimeType}
          alt={`Private original ${item.displayFileName}`}
          label="Original · unchanged"
          eager={eager}
        />
        {item.renditionStatus === "ready" && item.renditionStoragePath && (
          <ClientPrivateMediaPreview
            storagePath={item.renditionStoragePath}
            mimeType="image/jpeg"
            alt={
              item.renditionAltText ||
              `Prepared version of ${item.displayFileName}`
            }
            label={`Legacy rendition · ${item.renditionWidth}×${item.renditionHeight}`}
            eager={eager}
          />
        )}
      </div>
      <div>
        <strong>{item.displayFileName}</strong>
        <Status value={status} />
      </div>
      <p>
        {label(item.mimeType)} · {(item.fileSize / 1024 / 1024).toFixed(1)} MB
      </p>
      <div
        className="client-media-steps"
        aria-label={`Workflow status for ${item.displayFileName}`}
      >
        <span className="done">Uploaded</span>
        <span
          className={
            item.privateAssessmentStatus === "completed"
              ? "done"
              : item.sourceMediaDiscarded
                ? ""
                : "current"
          }
        >
          Assess privately
        </span>
        <span
          className={
            v2Ready
              ? "done"
              : !item.sourceMediaDiscarded &&
                  restaurantContentEligible &&
                  (v2Preparing || v2Verified)
                ? "current"
                : ""
          }
        >
          Prepare content
        </span>
        <span className={ready ? "done" : ""}>Veroxa Ready</span>
      </div>
      <small>
        Allowed: {item.usageScope.map(label).join(", ") || "No uses"} ·{" "}
        {item.expiresAt ? `expires ${when(item.expiresAt)}` : "no expiry set"}
      </small>
      {item.uploadInstruction && (
        <p className="momo-form-note">
          <strong>Upload instruction saved:</strong>{" "}
          {label(item.uploadInstruction)}
          {item.uploadInstructionNote ? ` · ${item.uploadInstructionNote}` : ""}
        </p>
      )}
      {item.sourceMediaDiscarded && (
        <div className="momo-warning">
          <strong>Discarded from future content and Veroxa Ready.</strong>
          <p>
            These exact image bytes and every duplicate upload and asset record
            for this restaurant with the same SHA-256 hash are permanently
            excluded from future preparation and Ready. The immutable original,
            private assessment, and audit evidence remain stored.
          </p>
          <small>
            Discarded {when(item.sourceMediaDiscardedAt)} · immutable original
            and audit retained
          </small>
        </div>
      )}
      {!item.sourceMediaDiscarded && !assessableImage && (
        <p className="momo-warning">
          This earlier file remains private, but its format cannot enter the
          current verified assessment workflow. Team Faraz will contact you only
          if a replacement is genuinely needed.
        </p>
      )}
      {assessableImage && item.mimeType !== "image/jpeg" && (
        <p className="momo-form-note">
          PNG can be fully assessed and tagged privately, but only an eligible
          unchanged JPEG can proceed to restaurant content or Veroxa Ready.
        </p>
      )}
      {item.privateAssessment && (
        <section
          className="client-private-assessment"
          aria-label={`Private visual assessment for ${item.displayFileName}`}
        >
          <p className="eyebrow">VISIBLE EVIDENCE ONLY</p>
          <strong>{item.privateAssessment.visualSummary}</strong>
          <div className="momo-tag-row">
            {item.privateAssessment.tags.map((tag) => (
              <span
                key={tag.slug}
                title={tag.uncertainty || "Directly visible"}
              >
                {tag.label} · {Math.round(tag.confidence * 100)}%
              </span>
            ))}
          </div>
          <small>{item.privateAssessment.uncertainties.join(" ")}</small>
        </section>
      )}
      {item.assessmentReusedFromId && (
        <p className="momo-form-note">
          Identical bytes reused only the private visual assessment. This upload
          keeps separate permission and restaurant-association records.
        </p>
      )}
      {item.exactDuplicate && !item.assessmentReusedFromId && (
        <p className="momo-form-note">
          Veroxa recognized the same bytes. Permission and restaurant
          association remain separate for this upload.
        </p>
      )}
      {verificationPending && (
        <div className="momo-warning">
          <strong>
            Your original is saved and queued for secure recovery.
          </strong>
          <p>
            {item.uploadInstruction
              ? `Your ${label(item.uploadInstruction).toLowerCase()} instruction is saved too. `
              : "The association selection from this earlier attempt could not be confirmed. "}
            Veroxa is confirming its recovery status. You do not need to retry
            or upload another copy.
          </p>
        </div>
      )}
      {!item.sourceMediaDiscarded &&
        assessableImage &&
        item.privateAssessmentStatus === null &&
        !verificationPending && (
          <p className="momo-form-note">
            Veroxa is continuing the private assessment. You do not need to
            start or retry anything.
          </p>
        )}
      {!item.sourceMediaDiscarded &&
        item.privateAssessmentStatus === "failed" && (
          <p className="momo-warning">
            The private assessment stopped safely and is now a Team Faraz
            exception. You do not need to retry or upload another copy. Nothing
            was posted or connected.
          </p>
        )}
      {item.privateAssessmentStatus === "completed" &&
        item.rightsId &&
        item.sourceContentSha256 &&
        (item.associationId ? (
          <details className="client-media-permission">
            <summary>
              <span>Restaurant association</span>
              <strong>
                {label(item.restaurantAssociation || "not_for_restaurant")}
              </strong>
            </summary>
            <p>
              {item.sourceMediaDiscarded ? (
                `This immutable association remains stored as evidence from ${when(item.associationRecordedAt)}. It cannot change the terminal exclusion from future content and Ready.`
              ) : (
                <>
                  This decision was recorded for the exact image bytes and
                  permission record on {when(item.associationRecordedAt)}. It is
                  immutable. To correct it, create a new permission record or{" "}
                  <a href={clientRoutes.requests}>ask Veroxa for help</a>.
                </>
              )}
            </p>
            <small>
              Media rights and restaurant association remain separate. This
              record does not authorize posting, scheduling, or account
              connection.
            </small>
          </details>
        ) : !item.sourceMediaDiscarded ? (
          <div className="momo-warning">
            <strong>
              Your upload instruction is awaiting Veroxa resolution.
            </strong>
            <p>
              Veroxa is confirming the remaining association record and will
              contact you only if restaurant facts or permission are genuinely
              needed.
            </p>
          </div>
        ) : null)}
      {v2Attention && (
        <p className="momo-warning">
          Preparation stopped safely.{" "}
          {v2AttentionReasons.length
            ? v2AttentionReasons
                .map((reason) => clientAttentionMessage[reason])
                .join(" ")
            : "Team Faraz is reviewing it and will ask if you need to act."}
        </p>
      )}
      {v2Preparing && restaurantContentEligible && (
        <p className="momo-form-note">
          Veroxa is verifying the exact image and preparing factual copy, SEO,
          hashtags, alt text, and Instagram, Facebook, and Google Business
          variants. The original remains unchanged unless a separate enhancement
          is generated and byte-verified.
        </p>
      )}
      {v2Ready && (
        <p className="momo-callout">
          <strong>Veroxa Ready · awaiting Team decision.</strong> The image
          workflow and all three platform packages are evidence-complete.
          Nothing was posted, scheduled, or connected.
        </p>
      )}
      {!item.sourceMediaDiscarded &&
        !v2Known &&
        workflow.nextAction === "team_review" && (
          <p className="momo-form-note">
            Private assessment may continue, but restaurant content stays
            blocked until current real-owner rights and association are
            available.
          </p>
        )}
      {!item.sourceMediaDiscarded &&
        !v2Known &&
        workflow.nextAction === "confirm_rights" && (
          <p className="momo-warning">
            Permission is missing, expired, or withdrawn.{" "}
            <a href={clientRoutes.requests}>
              Ask Veroxa to help renew or replace this image.
            </a>
          </p>
        )}
      {!item.sourceMediaDiscarded &&
        !v2Known &&
        workflow.nextAction === "improve" &&
        (readbackAvailable ? (
          <p className="momo-callout">
            This legacy item is approved for a separate private rendition. Its
            unchanged original remains preserved.
          </p>
        ) : (
          <p className="momo-warning">
            Veroxa cannot verify the legacy rendition status right now. Refresh
            this page before taking action.
          </p>
        ))}
      {!item.sourceMediaDiscarded &&
        !v2Known &&
        workflow.nextAction === "ready" && (
          <p className="momo-callout">
            <strong>Legacy private rendition ready.</strong> Compare any
            separately labeled rendition with the unchanged original above.
            Nothing was posted or connected.
          </p>
        )}
      {!item.sourceMediaDiscarded &&
        item.rightsId &&
        item.rightsStatus === "confirmed" && (
          <details className="client-media-permission">
            <summary>Withdraw future permission</summary>
            <label>
              Reason
              <input
                value={revokeReason}
                minLength={10}
                onChange={(event) => setRevokeReason(event.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={busy || revokeReason.trim().length < 10}
              onClick={() =>
                void run(
                  () =>
                    revokeMomoClientMediaRights(
                      restaurantId,
                      item.rightsId!,
                      revokeReason,
                    ),
                  "Permission was withdrawn; new public use is blocked.",
                )
              }
            >
              Withdraw permission
            </button>
          </details>
        )}
    </article>
  );
}

function ClientPrivateMediaPreview({
  storagePath,
  mimeType,
  alt,
  label: previewLabel,
  eager,
}: {
  storagePath: string;
  mimeType: string;
  alt: string;
  label: string;
  eager: boolean;
}) {
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewState, setPreviewState] = useState<
    "idle" | "loading" | "ready" | "error"
  >(eager ? "loading" : "idle");
  useEffect(() => {
    if (!eager) return;
    let active = true;
    void getMomoClientMediaPreview(storagePath)
      .then((url) => {
        if (active) {
          setPreviewUrl(url);
          setPreviewState("ready");
        }
      })
      .catch(() => {
        if (active) setPreviewState("error");
      });
    return () => {
      active = false;
    };
  }, [eager, storagePath]);
  const loadPreview = () => {
    setPreviewState("loading");
    void getMomoClientMediaPreview(storagePath)
      .then((url) => {
        setPreviewUrl(url);
        setPreviewState("ready");
      })
      .catch(() => setPreviewState("error"));
  };
  return (
    <figure className="client-media-preview">
      <figcaption>{previewLabel}</figcaption>
      {previewState === "idle" ? (
        <button type="button" onClick={loadPreview}>
          Load private preview
        </button>
      ) : previewState === "loading" ? (
        <span>Opening private preview…</span>
      ) : previewState === "error" ? (
        <>
          <span>Preview unavailable</span>
          <button type="button" onClick={loadPreview}>
            Try again
          </button>
        </>
      ) : (
        <>
          {mimeType.startsWith("video/") ? (
            <video src={previewUrl} controls preload="metadata" />
          ) : (
            <img
              src={previewUrl}
              alt={alt}
              loading={eager ? "eager" : "lazy"}
            />
          )}
          {previewUrl && (
            <a
              className="momo-preview-button"
              href={previewUrl}
              target="_blank"
              rel="noreferrer"
            >
              Open full size
            </a>
          )}
        </>
      )}
    </figure>
  );
}

function Content({
  snapshot,
  restaurantId,
  busy,
  run,
}: {
  snapshot: MomoClientSnapshot;
  restaurantId: string;
  busy: boolean;
  run: MomoClientRun;
}) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  return (
    <div className="view">
      <Intro
        eyebrow="CONTENT REVIEW"
        title="Content decisions and schedule"
        description="Only directions that need your decision and approved schedule items appear here."
      />
      <section className="momo-panel">
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">NEEDS YOUR DECISION</p>
            <h2>Content directions</h2>
          </div>
          <span>{snapshot.contentDirections.length}</span>
        </div>
        {snapshot.contentDirections.length === 0 ? (
          <Empty
            title="Nothing needs your decision."
            detail="A direction will appear here only when Veroxa asks you to review it."
          />
        ) : (
          <div className="momo-content-list">
            {snapshot.contentDirections.map((item) => {
              const waiting = ["pending", "in_review"].includes(
                item.confirmationStatus || "",
              );
              return (
                <article className="momo-content-card" key={item.contentItemId}>
                  <div className="momo-panel-heading">
                    <div>
                      <strong>{item.title}</strong>
                      <small>{item.concept}</small>
                    </div>
                    <Status value={item.confirmationStatus || "needs_review"} />
                  </div>
                  <p className="momo-caption">
                    {item.masterCaption || "No caption is included."}
                  </p>
                  <small>
                    {item.mediaDisplayFileName || "Text-only direction"}
                  </small>
                  <label>
                    Optional note
                    <textarea
                      rows={2}
                      value={notes[item.contentItemId] || ""}
                      onChange={(event) =>
                        setNotes((current) => ({
                          ...current,
                          [item.contentItemId]: event.target.value,
                        }))
                      }
                    />
                  </label>
                  <div className="momo-decision">
                    <button
                      disabled={busy || waiting}
                      onClick={() =>
                        void run(
                          () =>
                            submitMomoClientDecision({
                              restaurantId,
                              subjectType: "content_item",
                              subjectId: item.contentItemId,
                              kind: "content_direction",
                              decision: "confirm",
                              proposedValue: { confirmed: true },
                              notes: notes[item.contentItemId],
                            }),
                          "Your content decision was submitted for review.",
                        )
                      }
                    >
                      Confirm direction
                    </button>
                    <button
                      disabled={
                        busy ||
                        waiting ||
                        (notes[item.contentItemId] || "").trim().length < 3
                      }
                      onClick={() =>
                        void run(
                          () =>
                            submitMomoClientDecision({
                              restaurantId,
                              subjectType: "content_item",
                              subjectId: item.contentItemId,
                              kind: "content_direction",
                              decision: "reject",
                              notes: notes[item.contentItemId],
                            }),
                          "Your concern was submitted for review.",
                        )
                      }
                    >
                      Do not use
                    </button>
                    <button
                      disabled={busy || waiting}
                      onClick={() =>
                        void run(
                          () =>
                            submitMomoClientDecision({
                              restaurantId,
                              subjectType: "content_item",
                              subjectId: item.contentItemId,
                              kind: "content_direction",
                              decision: "needs_help",
                              notes:
                                notes[item.contentItemId] ||
                                "Help requested with this content direction.",
                            }),
                          "Veroxa was asked to help with this direction.",
                        )
                      }
                    >
                      Need help
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
      <section className="momo-panel">
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">APPROVED SCHEDULE</p>
            <h2>Upcoming and completed content</h2>
          </div>
          <span>{snapshot.schedule.length}</span>
        </div>
        {snapshot.schedule.length === 0 ? (
          <Empty
            title="No approved schedule is available."
            detail="Nothing is represented as scheduled or published."
          />
        ) : (
          <div className="momo-card-grid">
            {snapshot.schedule.map((item) => (
              <article className="momo-small-card" key={item.itemId}>
                <div>
                  <strong>{label(item.channel)}</strong>
                  <Status value={item.status} />
                </div>
                <p>{item.caption}</p>
                <small>
                  {item.status === "published"
                    ? `Published ${when(item.publishedAt)}`
                    : `Scheduled ${when(item.scheduledFor)} · ${item.timezone}`}
                </small>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function Reports({
  snapshot,
  restaurantName,
}: {
  snapshot: MomoClientSnapshot;
  restaurantName: string;
}) {
  return (
    <div className="view">
      <Intro
        eyebrow="APPROVED REPORTS"
        title="Evidence-backed updates"
        description={`Only reports reviewed and approved for ${restaurantName} appear here.`}
      />
      <section className="momo-panel">
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">REPORT HISTORY</p>
            <h2>Available updates</h2>
          </div>
          <span>{snapshot.reports.length}</span>
        </div>
        {snapshot.reports.length === 0 ? (
          <Empty
            title="No approved report is available."
            detail="Veroxa will show an update here only after its evidence and wording are reviewed."
          />
        ) : (
          <div className="momo-record-list">
            {snapshot.reports.map((report) => (
              <article key={report.id}>
                <div>
                  <strong>{label(report.reportType)}</strong>
                  <p>{compactValue(report.summary)}</p>
                  <small>
                    {report.periodStart} – {report.periodEnd} · approved{" "}
                    {when(report.approvedAt)}
                  </small>
                </div>
                <Status value={report.status} />
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function ActionScope({
  item,
}: {
  item: MomoClientSnapshot["actionConsents"][number];
}) {
  return (
    <div className="momo-callout">
      <strong>Exact scope</strong>
      <p>Target: {item.scope.target}</p>
      <p>Action: {item.scope.operation}</p>
      {item.scope.before !== undefined && (
        <p>Current value: {compactValue(item.scope.before)}</p>
      )}
      {item.scope.after !== undefined && (
        <p>Proposed value: {compactValue(item.scope.after)}</p>
      )}
      {item.scope.contentPreview && <p>Content: {item.scope.contentPreview}</p>}
      {item.scope.scheduledFor && (
        <p>Scheduled: {when(item.scope.scheduledFor)}</p>
      )}
      <small>
        {item.scope.batchSize
          ? `${item.scope.batchSize} action(s) only · `
          : ""}
        Expires {when(item.expiresAt)}
      </small>
    </div>
  );
}

function Services({
  snapshot,
  navigate,
}: {
  snapshot: MomoClientSnapshot;
  navigate: (view: ClientView) => void;
}) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [revocationReasons, setRevocationReasons] = useState<
    Record<string, string>
  >({});
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const pending = snapshot.actionConsents.filter(
    (item) => item.status === "pending",
  );
  const history = snapshot.actionConsents.filter(
    (item) => item.status !== "pending",
  );

  const perform = async (action: () => Promise<void>, failure: string) => {
    if (busy) return;
    setBusy(true);
    setFeedback("");
    try {
      await action();
      window.location.reload();
    } catch {
      setFeedback(failure);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="view">
      <Intro
        eyebrow="PUBLIC PROFILE RECORDS"
        title="Online presence setup"
        description="See public profile records and make a decision only when Veroxa presents an exact action."
      />
      <section className="momo-boundary">
        <strong>No account access is needed yet</strong>
        <span>
          Veroxa will explain the exact access request before any connection is
          made.
        </span>
        <em>Waiting</em>
      </section>
      {feedback && (
        <p className="notice" role="status">
          {feedback}
        </p>
      )}
      {pending.length > 0 && (
        <section className="momo-panel">
          <div className="momo-panel-heading">
            <div>
              <p className="eyebrow">SPECIFIC DECISIONS</p>
              <h2>Actions waiting for your decision</h2>
            </div>
            <span>{pending.length}</span>
          </div>
          <p className="momo-form-note">
            Your decision covers only the target, action, value or content,
            quantity, and time shown below.
          </p>
          <div className="momo-record-list">
            {pending.map((item) => (
              <article key={item.id}>
                <div>
                  <strong>{label(item.actionKind)}</strong>
                  <p>{item.description}</p>
                </div>
                <Status value={item.status} />
                <ActionScope item={item} />
                <label>
                  Optional note
                  <input
                    value={notes[item.id] || ""}
                    onChange={(event) =>
                      setNotes((current) => ({
                        ...current,
                        [item.id]: event.target.value,
                      }))
                    }
                  />
                </label>
                <div className="momo-decision">
                  <button
                    disabled={busy}
                    onClick={() =>
                      void perform(
                        () =>
                          decideMomoClientAction(
                            item.id,
                            "approved",
                            notes[item.id],
                          ),
                        "This decision could not be saved. It may have expired; ask Veroxa to send a new request.",
                      )
                    }
                  >
                    Approve this exact action
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      void perform(
                        () =>
                          decideMomoClientAction(
                            item.id,
                            "rejected",
                            notes[item.id],
                          ),
                        "This decision could not be saved. Please ask Veroxa for help.",
                      )
                    }
                  >
                    Do not proceed
                  </button>
                  <button disabled={busy} onClick={() => navigate("requests")}>
                    Ask a question
                  </button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
      {history.length > 0 && (
        <section className="momo-panel">
          <div className="momo-panel-heading">
            <div>
              <p className="eyebrow">DECISION HISTORY</p>
              <h2>Past exact actions</h2>
            </div>
            <span>{history.length}</span>
          </div>
          <div className="momo-record-list">
            {history.map((item) => (
              <article key={item.id}>
                <div>
                  <strong>{label(item.actionKind)}</strong>
                  <p>{item.description}</p>
                  <small>
                    Decided {when(item.decidedAt)}
                    {item.revokedAt
                      ? ` · withdrawn ${when(item.revokedAt)}`
                      : ""}
                  </small>
                </div>
                <Status value={item.status} />
                <ActionScope item={item} />
                {item.status === "approved" && (
                  <>
                    <label>
                      Reason to withdraw approval
                      <input
                        minLength={10}
                        value={revocationReasons[item.id] || ""}
                        onChange={(event) =>
                          setRevocationReasons((current) => ({
                            ...current,
                            [item.id]: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <button
                      disabled={
                        busy ||
                        (revocationReasons[item.id] || "").trim().length < 10
                      }
                      onClick={() =>
                        void perform(
                          () =>
                            revokeMomoClientAction(
                              item.id,
                              revocationReasons[item.id],
                            ),
                          "Approval could not be withdrawn. Please ask Veroxa for help.",
                        )
                      }
                    >
                      Withdraw this approval
                    </button>
                  </>
                )}
              </article>
            ))}
          </div>
        </section>
      )}
      <section className="momo-panel">
        <div className="momo-panel-heading">
          <div>
            <p className="eyebrow">PROFILE RECORDS</p>
            <h2>Known public locations</h2>
          </div>
          <span>{snapshot.profile.presence.length}</span>
        </div>
        {snapshot.profile.presence.length === 0 ? (
          <Empty
            title="No public profile record is ready."
            detail="Veroxa will add a reviewable record before asking for anything."
          />
        ) : (
          <div className="momo-card-grid">
            {snapshot.profile.presence.map((item) => (
              <article className="momo-small-card" key={item.id}>
                <div>
                  <strong>{label(item.channel)}</strong>
                  <Status value="on_file" />
                </div>
                <p>{item.publicUrl || "No public URL recorded"}</p>
              </article>
            ))}
          </div>
        )}
        <button
          className="secondary-button"
          onClick={() => navigate("requests")}
        >
          Ask a question about access
        </button>
      </section>
    </div>
  );
}
