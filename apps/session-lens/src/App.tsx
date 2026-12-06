import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { SegmentedControl } from "@deepseek-ai/dsh-client-ui-primitives";
import type { SeqEvent } from "../../../skills/session-lens/scripts/events.ts";
import { TrajectoryView } from "../vendor/dsh/trajectory/TrajectoryView.tsx";
import { StatsView } from "../vendor/dsh/stats/StatsView.tsx";
import * as trajectoryLocale from "../vendor/dsh/trajectory/locales.ts";
import * as statsLocale from "../vendor/dsh/stats/locales.ts";
import { buildModel, type Model } from "./model.ts";

type View = "trajectory" | "stats";
type Dict = Record<string, string>;

const zh = navigator.language.toLowerCase().startsWith("zh");
const translator = (dict: Dict) => (key: string, params?: Record<string, unknown>) =>
  (dict[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) => String(params?.[name] ?? ""));
const tTrajectory = translator(zh ? trajectoryLocale.zh : trajectoryLocale.en) as any;
const tStats = translator(zh ? statsLocale.zh : statsLocale.en) as any;
const label = zh
  ? { view: "视图", trajectory: "轨迹", stats: "统计", live: "实时", offline: "已断开", waiting: "正在读取会话…", missing: "找不到这个会话" }
  : { view: "View", trajectory: "Trajectory", stats: "Statistics", live: "Live", offline: "Disconnected", waiting: "Reading session…", missing: "Session not found" };

const REBUILD_MS = 400;
const SESSION = { openState: "ready", loadingOlder: false, hasMore: false };
const noImage = Object.assign(async () => "", { peek: () => undefined }) as any;
const loadNoTrajectory = async () => false;
const loadNoStats = async () => "exhausted" as const;
const consumeNothing = () => false;
const cancelNothing = () => {};
const noProjection = () => undefined;

const PREFERENCES_KEY = "session-lens.stats.preferences";
const DEFAULT_PREFERENCES = { mode: "newest", showTotals: false, showEvents: false, showContextDelta: false, contextMode: "latest" };
type Preferences = typeof DEFAULT_PREFERENCES;

function readPreferences(): Preferences {
  try {
    return { ...DEFAULT_PREFERENCES, ...JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? "{}") };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

/** Holds the event log, rebuilds the model at most every REBUILD_MS. */
class Store {
  private events: SeqEvent[] = [];
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  model: Model = buildModel([]);
  status: "connecting" | "live" | "offline" | "missing" = "connecting";

  constructor(sessionId: string) {
    const source = new EventSource(`/api/sessions/${encodeURIComponent(sessionId)}/events`);
    source.onopen = () => this.setStatus("live");
    source.onerror = () => this.setStatus(source.readyState === EventSource.CLOSED ? "offline" : "connecting");
    source.addEventListener("missing", () => {
      source.close();
      this.setStatus("missing");
    });
    source.onmessage = (message) => {
      const batch = JSON.parse(message.data) as SeqEvent[];
      const last = this.events.at(-1)?.seq ?? -1;
      for (const event of batch) if (event.seq > last) this.events.push(event);
      this.schedule();
    };
  }

  private setStatus(status: Store["status"]) {
    if (this.status === status) return;
    this.status = status;
    this.emit();
  }

  private schedule() {
    if (this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.model = buildModel(this.events);
      this.emit();
    }, this.model.trajectory.eventNodes.length === 0 ? 0 : REBUILD_MS);
  }

  private version = 0;
  private emit() {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getVersion = () => this.version;
}

const sessionId = decodeURIComponent(location.pathname.replace(/^\/s\//, "").replace(/\/$/, ""));
const store = new Store(sessionId);

function shortPath(cwd: string | undefined): string {
  if (cwd === undefined) return "";
  const parts = cwd.split("/").filter(Boolean);
  return parts.length <= 2 ? cwd : `…/${parts.slice(-2).join("/")}`;
}

export function App() {
  useSyncExternalStore(store.subscribe, store.getVersion);
  const model = store.model;
  const [view, setView] = useState<View>(location.hash === "#stats" ? "stats" : "trajectory");
  const [actualDuration, setActualDuration] = useState(true);
  const [preferences, setPreferenceState] = useState(readPreferences);
  const usePreferences = useCallback((select: (value: Preferences) => any) => select(preferences), [preferences]);
  const setPreferences = useCallback((patch: Partial<Preferences>) => {
    setPreferenceState((previous) => {
      const next = { ...previous, ...patch };
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  useEffect(() => {
    history.replaceState(null, "", view === "stats" ? "#stats" : location.pathname);
  }, [view]);
  useEffect(() => {
    document.title = model.meta.title ?? sessionId;
  }, [model.meta.title]);

  const useTrajectory = useCallback((select: (value: any) => any) => select(model.trajectory), [model]);
  const useStats = useCallback((select: (value: any) => any) => select(model.stats), [model]);
  const useSession = useCallback((select: (value: any) => any) => select(SESSION), []);
  const useDuration = useCallback((select: (value: boolean) => any) => select(actualDuration), [actualDuration]);
  const options = useMemo(() => [
    { value: "trajectory", label: label.trajectory },
    { value: "stats", label: label.stats },
  ], []);
  const empty = model.trajectory.eventNodes.length === 0;
  const Trajectory = TrajectoryView as any;
  const Stats = StatsView as any;

  return (
    <div className="lens">
      <header className="lens-bar">
        <div className="lens-title">
          <strong title={model.meta.title ?? sessionId}>{model.meta.title ?? sessionId}</strong>
          <span>{[model.meta.source, model.meta.model, shortPath(model.meta.cwd), sessionId.slice(0, 8)].filter(Boolean).join(" · ")}</span>
        </div>
        <SegmentedControl id="lens-view" label={label.view} options={options} value={view} onChange={(next) => setView(next as View)} />
        <span className="lens-status" data-status={store.status}>
          <i />{store.status === "live" ? label.live : store.status === "offline" ? label.offline : ""}
        </span>
      </header>
      <main className="lens-body" id={`lens-view-${view}-panel`} role="tabpanel" aria-labelledby={`lens-view-${view}`}>
        {empty
          ? <p className="lens-empty">{store.status === "missing" ? label.missing : label.waiting}</p>
          : view === "trajectory"
            ? <Trajectory
                useSession={useSession} useTrajectory={useTrajectory} useDuration={useDuration}
                setActualDuration={setActualDuration} loadOlder={loadNoTrajectory} loadImage={noImage}
                viewRequest={undefined} completeViewRequest={() => {}} renderSlot={() => null} t={tTrajectory}
              />
            : <Stats
                useStats={useStats} usePreferences={usePreferences} setPreferences={setPreferences} t={tStats}
                loadOlder={loadNoStats} consumeOlder={consumeNothing} loadImage={noImage}
                useProjection={noProjection} cancel={cancelNothing}
              />}
      </main>
    </div>
  );
}
