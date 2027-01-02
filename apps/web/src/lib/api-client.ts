export interface ProblemDetails {
  type?: string;
  title: string;
  status: number;
  detail: string;
  code: string;
  instance?: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly detail: string,
    public readonly title = "Request Error",
  ) {
    super(detail);
    this.name = "ApiError";
  }
}

export interface AuthUserSummary {
  id: string;
  role:
    | "PATIENT"
    | "CLINIC_ADMIN"
    | "CLINIC_STAFF"
    | "PATIENT_GUIDE"
    | "PLATFORM_ADMIN"
    | "SUPER_ADMIN";
  clinicId: string | null;
  mfaRequired: boolean;
  mfaEnrolled: boolean;
  mfaVerified: boolean;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  emailNotificationsOptIn: boolean;
  shouldPromptForEmail: boolean;
  isAdminPreview?: boolean;
  caseReference?: string | null;
}

export interface AuthResponse {
  accessToken: string;
  user: AuthUserSummary;
}

// Strictly in-memory token store (NEVER persisted to localStorage or sessionStorage)
let inMemoryAccessToken: string | null = null;
let inflightRefreshPromise: Promise<AuthResponse | null> | null = null;

export function getInMemoryAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setInMemoryAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
}

/**
 * Single-flight refresh lock prevents concurrent 401s from replaying
 * the same opaque refresh cookie and tripping reuse detection.
 */
export async function refreshSessionSingleFlight(): Promise<AuthResponse | null> {
  if (inflightRefreshPromise) {
    return inflightRefreshPromise;
  }

  inflightRefreshPromise = (async () => {
    try {
      const res = await fetch("/api/v1/auth/refresh", {
        method: "POST",
        credentials: "include",
        headers: {
          "X-SYC-CSRF": "1",
        },
      });
      if (!res.ok) {
        inMemoryAccessToken = null;
        return null;
      }
      const data = (await res.json()) as AuthResponse;
      inMemoryAccessToken = data.accessToken;
      return data;
    } catch {
      inMemoryAccessToken = null;
      return null;
    } finally {
      inflightRefreshPromise = null;
    }
  })();

  return inflightRefreshPromise;
}

async function parseErrorResponse(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as Partial<ProblemDetails>;
    return new ApiError(
      res.status,
      body.code ?? "API_ERROR",
      body.detail ?? `Request failed (${res.status})`,
      body.title ?? "Error",
    );
  } catch {
    return new ApiError(res.status, "API_ERROR", `Request failed (${res.status})`);
  }
}

export interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  auth?: boolean;
  retryOnUnauthorized?: boolean;
}

export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const {
    method = "GET",
    body,
    headers = {},
    auth = true,
    retryOnUnauthorized = true,
  } = options;

  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  const finalHeaders: Record<string, string> = { ...headers };

  if (body !== undefined && !isFormData && !finalHeaders["Content-Type"]) {
    finalHeaders["Content-Type"] = "application/json";
  }
  if (auth && inMemoryAccessToken) {
    finalHeaders["Authorization"] = `Bearer ${inMemoryAccessToken}`;
  }

  const init: RequestInit = {
    method,
    credentials: "include",
    headers: finalHeaders,
  };
  if (body !== undefined) {
    init.body = isFormData ? (body as FormData) : JSON.stringify(body);
  }

  const res = await fetch(path, init);

  if (res.status === 401 && auth && retryOnUnauthorized) {
    const refreshed = await refreshSessionSingleFlight();
    if (refreshed?.accessToken) {
      return apiRequest<T>(path, {
        ...options,
        retryOnUnauthorized: false,
      });
    }
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const data = (await res.json()) as T;
  if (
    res.status === 202 &&
    typeof window !== "undefined" &&
    data &&
    typeof data === "object" &&
    (data as Record<string, unknown>).status === "pending_approval"
  ) {
    window.dispatchEvent(
      new CustomEvent("syc:admin-approval-queued", { detail: data }),
    );
  }
  return data;
}
