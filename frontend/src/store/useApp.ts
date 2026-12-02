import { create } from "zustand";
import { api, ApiError } from "../api/client";
import type { AppConfig, Project, Step } from "../types";

export interface Toast { id: number; kind: "success" | "error" | "info"; title: string; body?: string }

interface AppState {
  config: AppConfig | null;
  project: Project | null;
  projectId: string | null;
  step: Step;
  loading: boolean;
  toasts: Toast[];
  selectedRowId: string | null;
  focusedProtectedId: string | null;
  focusedElementId: string | null;
  focusTick: number;                 // bumps when the viewer should pan/zoom + pulse
  recentlyChanged: string[];         // row ids updated by the last answer/resolution
  hoverSentence: string | null;
  hoverChange: string | null;

  loadConfig: () => Promise<void>;
  go: (step: Step, id?: string | null) => void;
  syncFromHash: () => void;
  fetchProject: (id?: string) => Promise<Project | null>;
  setProject: (p: Project) => void;
  toast: (t: Omit<Toast, "id">) => void;
  dismiss: (id: number) => void;
  selectRow: (id: string | null, focus?: boolean) => void;
  focusProtected: (id: string | null) => void;
  focusElement: (id: string | null, focus?: boolean) => void;
  setRecentlyChanged: (ids: string[]) => void;
  setHover: (s: string | null, c: string | null) => void;
}

const STEPS: Step[] = ["upload", "analysis", "verify", "understand", "impacts", "questions", "review", "export"];
let toastId = 1;

export const useApp = create<AppState>((set, get) => ({
  config: null,
  project: null,
  projectId: null,
  step: "upload",
  loading: false,
  toasts: [],
  selectedRowId: null,
  focusedProtectedId: null,
  focusedElementId: null,
  focusTick: 0,
  recentlyChanged: [],
  hoverSentence: null,
  hoverChange: null,

  loadConfig: async () => {
    try {
      set({ config: await api.config() });
    } catch (e) {
      get().toast({ kind: "error", title: "Backend unavailable", body: (e as Error).message });
    }
  },

  go: (step, id) => {
    const pid = id === undefined ? get().projectId : id;
    const hash = step === "upload" || !pid ? "#/" : `#/p/${pid}/${step}`;
    if (window.location.hash !== hash) window.history.pushState(null, "", hash);
    set({ step, projectId: pid ?? null });
    window.scrollTo({ top: 0 });
  },

  syncFromHash: () => {
    const m = window.location.hash.match(/^#\/p\/([0-9a-f-]{36})\/(\w+)/);
    if (m && STEPS.includes(m[2] as Step)) {
      const changed = m[1] !== get().projectId;
      set({ projectId: m[1], step: m[2] as Step, ...(changed ? { project: null } : {}) });
      if (changed || !get().project) void get().fetchProject(m[1]);
    } else {
      set({ step: "upload" });
    }
  },

  fetchProject: async (id) => {
    const pid = id ?? get().projectId;
    if (!pid) return null;
    set({ loading: true });
    try {
      const p = await api.get(pid);
      set({ project: p, projectId: pid, loading: false });
      return p;
    } catch (e) {
      set({ loading: false });
      const err = e as ApiError;
      get().toast({ kind: "error", title: err.status === 404 ? "Project not found" : "Couldn't load project", body: err.message });
      if (err.status === 404) get().go("upload", null);
      return null;
    }
  },

  setProject: (p) => set({ project: p }),

  toast: (t) => {
    const id = toastId++;
    set({ toasts: [...get().toasts, { ...t, id }].slice(-3) });
    setTimeout(() => get().dismiss(id), t.kind === "error" ? 7000 : 3800);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),

  selectRow: (id, focus = true) =>
    set({ selectedRowId: id, focusedProtectedId: null, focusedElementId: null, focusTick: focus ? get().focusTick + 1 : get().focusTick }),
  focusProtected: (id) => set({ focusedProtectedId: id, selectedRowId: null, focusedElementId: null, focusTick: get().focusTick + 1 }),
  focusElement: (id, focus = true) =>
    set({ focusedElementId: id, selectedRowId: null, focusedProtectedId: null, focusTick: focus ? get().focusTick + 1 : get().focusTick }),
  setRecentlyChanged: (ids) => {
    set({ recentlyChanged: ids });
    setTimeout(() => set({ recentlyChanged: [] }), 2600);
  },
  setHover: (s, c) => set({ hoverSentence: s, hoverChange: c }),
}));

export const STEP_ORDER = STEPS;
