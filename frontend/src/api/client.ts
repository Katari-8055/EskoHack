import type { AppConfig, ArtworkElement, BriefRow, ExtractionSummary, Project, ProtectedItem, Readiness, Stage } from "../types";

export class ApiError extends Error {
  status: number;
  blockers?: string[];
  constructor(message: string, status: number, blockers?: string[]) {
    super(message);
    this.status = status;
    this.blockers = blockers;
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError("Can't reach the PackPilot server. Is the backend running on port 8000?", 0);
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    let blockers: string[] | undefined;
    try {
      const body = await res.json();
      const d = body.detail;
      if (typeof d === "string") msg = d;
      else if (d && typeof d === "object") {
        msg = d.message ?? msg;
        blockers = d.blockers;
      } else if (Array.isArray(d)) msg = d.map((x: { msg?: string }) => x.msg).join("; ");
      blockers = blockers ?? body.blockers;
    } catch {
      /* non-JSON error */
    }
    throw new ApiError(msg, res.status, blockers);
  }
  return res.json() as Promise<T>;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  config: () => req<AppConfig>("/config"),
  create: (file: File, email: string) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("email", email);
    return req<{ project_id: string }>("/projects", { method: "POST", body: fd });
  },
  analyze: (id: string) => req<{ started: boolean }>(`/projects/${id}/analyze`, { method: "POST" }),
  continueAnalysis: (id: string) => req<{ started: boolean }>(`/projects/${id}/continue`, { method: "POST" }),
  patchElement: (id: string, elementId: string, body: { text?: string; verification_status?: "unverified" | "verified" | "corrected" }) =>
    req<{ element: ArtworkElement; extraction_summary: ExtractionSummary | null; state: Project["state"] }>(
      `/projects/${id}/elements/${elementId}`,
      { ...json(body), method: "PATCH" },
    ),
  demo: () => req<{ project_id: string }>("/demo", { method: "POST" }),
  get: (id: string) => req<Project>(`/projects/${id}`),
  status: (id: string) =>
    req<{ state: Project["state"]; stages: Stage[]; error?: string | null; warnings: string[] }>(`/projects/${id}/status`),
  patchRow: (id: string, rowId: string, body: { status?: string; edited_values?: Record<string, string> }) =>
    req<{ row: BriefRow; readiness: Readiness; state: Project["state"]; protected_items: ProtectedItem[] }>(
      `/projects/${id}/rows/${rowId}`,
      { ...json(body), method: "PATCH" },
    ),
  answer: (id: string, qid: string, answer: string) =>
    req<{ changed_row_ids: string[]; project: Project }>(`/projects/${id}/questions/${qid}/answer`, json({ answer })),
  resolve: (id: string, cid: string, body: { option_id?: string; custom_text?: string }) =>
    req<{ changed_row_ids: string[]; project: Project }>(`/projects/${id}/conflicts/${cid}/resolve`, json(body)),
  patchProtected: (id: string, itemId: string, body: { why_protected?: string; status?: string }) =>
    req<{ item: ProtectedItem; state: Project["state"] }>(`/projects/${id}/protected/${itemId}`, { ...json(body), method: "PATCH" }),
  finalize: (id: string) => req<Project>(`/projects/${id}/finalize`, { method: "POST" }),
  pageUrl: (id: string, n: number) => `/api/projects/${id}/pages/${n}.png`,
  exportUrl: (id: string, kind: "pdf" | "json" | "annotated.png" | "preview.png") => `/api/projects/${id}/export/${kind}`,
};
