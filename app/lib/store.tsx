"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  AnnouncementCategory,
  AppData,
  AttendanceStatus,
  NewCalendarEventInput,
  NewTicketInput,
  OccupancyType,
  TicketStatus,
  User,
} from "./types";

const REFRESH_MS = 30_000;
/** Stop refreshing when nobody touches the page, so the database can go to sleep. */
const IDLE_MS = 5 * 60_000;

const EMPTY_DATA: AppData = {
  apartments: [],
  users: [],
  tickets: [],
  payments: [],
  announcements: [],
  polls: [],
  packages: [],
  meetings: [],
  calendarEvents: [],
  registrations: [],
  notifications: [],
  transfers: [],
};

const OFFLINE = "Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.";

export type Result = { ok: boolean; error?: string; id?: string; password?: string };
type LoginResult = Result & { user?: User };
type Reply = LoginResult & { data?: AppData; needsSetup?: boolean };

interface StoreValue {
  data: AppData;
  user: User | null;
  hydrated: boolean;
  /** Why the first load failed, if it did. */
  loadError: string | null;
  /** No administrator exists yet. */
  needsSetup: boolean;
  reload: () => void;
  login: (email: string, password: string) => Promise<LoginResult>;
  setupAdmin: (input: { code: string; name: string; email: string; password: string }) => Promise<LoginResult>;
  registerResident: (input: {
    block: string;
    no: string;
    ownerName: string;
    residentCount: number;
    occupancyType: OccupancyType;
    name: string;
    email: string;
    phone: string;
    password: string;
    vehiclePlate?: string;
    emergencyContactName?: string;
    emergencyContactPhone?: string;
    note?: string;
  }) => Promise<Result>;
  approveRegistration: (requestId: string, reviewNote?: string) => Promise<Result>;
  rejectRegistration: (requestId: string, reviewNote?: string) => Promise<Result>;
  updateProfile: (input: { name: string; email: string; phone: string }) => Promise<Result>;
  changePassword: (input: { currentPassword: string; newPassword: string }) => Promise<Result>;
  /** Gives the resident a new temporary password, returned once in the result. */
  resetPassword: (userId: string) => Promise<Result>;
  logout: () => Promise<void>;
  createTicket: (input: NewTicketInput) => Promise<Result>;
  addTicketMessage: (ticketId: string, text: string) => Promise<Result>;
  updateTicketStatus: (ticketId: string, status: TicketStatus, assignedTo?: string) => Promise<Result>;
  reportPayment: (paymentId: string, method: string) => Promise<Result>;
  confirmPayment: (paymentId: string) => Promise<Result>;
  addPayment: (input: {
    apartmentId: string;
    period: string;
    amount: number;
    dueDate: string;
  }) => Promise<Result>;
  markNotificationRead: (notificationId: string) => Promise<Result>;
  markAllNotificationsRead: () => Promise<Result>;
  transferRights: (input: { toApartmentId: string; count: number; note: string }) => Promise<Result>;
  addPackage: (input: { apartmentId: string; courier: string; description: string }) => Promise<Result>;
  deliverPackage: (packageId: string, code: string) => Promise<Result>;
  vote: (pollId: string, optionId: string) => Promise<Result>;
  createPoll: (input: {
    question: string;
    description: string;
    options: string[];
    endsAt: string;
  }) => Promise<Result>;
  createAnnouncement: (input: {
    title: string;
    body: string;
    category: AnnouncementCategory;
    important: boolean;
    blocks: string[];
  }) => Promise<Result>;
  sendPaymentReminder: (apartmentId: string) => Promise<Result>;
  rsvp: (meetingId: string, status: AttendanceStatus) => Promise<Result>;
  createMeeting: (input: {
    title: string;
    date: string;
    location: string;
    agenda: string[];
  }) => Promise<Result>;
  addCalendarEvent: (input: NewCalendarEventInput) => Promise<Result>;
  removeCalendarEvent: (eventId: string) => Promise<Result>;
  createApartment: (input: {
    block: string;
    no: string;
    ownerName: string;
    residentCount: number;
    totalRights: number;
  }) => Promise<Result>;
  addResident: (input: {
    name: string;
    email: string;
    phone: string;
    apartmentId: string;
  }) => Promise<Result>;
  updateRights: (apartmentId: string, total: number) => Promise<Result>;
}

const StoreContext = createContext<StoreValue | null>(null);

async function request(path: string, body?: unknown): Promise<Reply & { status: number }> {
  try {
    const response = await fetch(path, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    return { ...((await response.json()) as Reply), status: response.status };
  } catch {
    return { ok: false, error: OFFLINE, status: 0 };
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<AppData>(EMPTY_DATA);
  const [user, setUser] = useState<User | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Every request gets a number, so a slow answer never overwrites a newer one.
  const sequence = useRef(0);
  const applied = useRef(0);
  const inFlight = useRef(new Map<string, Promise<Reply>>());

  const send = useCallback(async (path: string, body?: unknown): Promise<Reply> => {
    const number = ++sequence.current;
    const reply = await request(path, body);
    if (reply.status === 401 && path === "/api/action") {
      applied.current = sequence.current;
      setUser(null);
      setData(EMPTY_DATA);
    } else if (reply.ok && reply.user !== undefined && number > applied.current) {
      applied.current = number;
      setUser(reply.user);
      setData(reply.data ?? EMPTY_DATA);
      setNeedsSetup(Boolean(reply.needsSetup));
    }
    return reply;
  }, []);

  const reload = useCallback(async () => {
    const reply = await send("/api/state");
    if (reply.ok) setHydrated(true);
    setLoadError(reply.ok ? null : (reply.error ?? OFFLINE));
  }, [send]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the shared data after mount
    void reload();
  }, [reload]);

  const signedIn = user !== null;
  useEffect(() => {
    if (!signedIn) return;
    let lastActive = Date.now();
    let lastLoad = Date.now();
    const refresh = () => {
      lastLoad = Date.now();
      void send("/api/state");
    };
    const onActivity = () => {
      lastActive = Date.now();
      if (document.visibilityState === "visible" && lastActive - lastLoad > REFRESH_MS) refresh();
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - lastActive < IDLE_MS) refresh();
    }, REFRESH_MS);
    window.addEventListener("pointerdown", onActivity);
    window.addEventListener("keydown", onActivity);
    document.addEventListener("visibilitychange", onActivity);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("keydown", onActivity);
      document.removeEventListener("visibilitychange", onActivity);
    };
  }, [signedIn, send]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const actions = useMemo(() => {
    /** A second identical click while the first is still running shares its result. */
    const once = (path: string, body: unknown) => {
      const key = path + JSON.stringify(body);
      const running = inFlight.current.get(key);
      if (running) return running;
      const promise = send(path, body).finally(() => inFlight.current.delete(key));
      inFlight.current.set(key, promise);
      return promise;
    };
    const act = (name: string, input: object = {}): Promise<Result> =>
      once("/api/action", { name, input });
    /** For buttons without their own error line. */
    const actWithToast = async (name: string, input: object = {}) => {
      const result = await act(name, input);
      if (!result.ok) setToast(result.error ?? "İşlem tamamlanamadı.");
      return result;
    };

    return {
      login: (email: string, password: string) => once("/api/auth/login", { email, password }),
      setupAdmin: (input) => once("/api/auth/setup", input),
      registerResident: (input) => once("/api/auth/register", input),
      logout: async () => {
        const reply = await request("/api/auth/logout", {});
        if (!reply.ok) {
          setToast(reply.error ?? OFFLINE);
          return;
        }
        applied.current = sequence.current;
        setUser(null);
        setData(EMPTY_DATA);
      },
      approveRegistration: (requestId, reviewNote) => act("approveRegistration", { requestId, reviewNote }),
      rejectRegistration: (requestId, reviewNote) => act("rejectRegistration", { requestId, reviewNote }),
      updateProfile: (input) => act("updateProfile", input),
      changePassword: (input) => act("changePassword", input),
      resetPassword: (userId) => actWithToast("resetPassword", { userId }),
      createTicket: (input) => act("createTicket", input),
      addTicketMessage: (ticketId, text) => actWithToast("addTicketMessage", { ticketId, text }),
      updateTicketStatus: (ticketId, status, assignedTo) =>
        actWithToast("updateTicketStatus", { ticketId, status, assignedTo }),
      reportPayment: (paymentId, method) => act("reportPayment", { paymentId, method }),
      confirmPayment: (paymentId) => actWithToast("confirmPayment", { paymentId }),
      addPayment: (input) => act("addPayment", input),
      markNotificationRead: (notificationId) => actWithToast("markNotificationsRead", { notificationId }),
      markAllNotificationsRead: () => actWithToast("markNotificationsRead"),
      transferRights: (input) => act("transferRights", input),
      addPackage: (input) => act("addPackage", input),
      deliverPackage: (packageId, code) => act("deliverPackage", { packageId, code }),
      vote: (pollId, optionId) => actWithToast("vote", { pollId, optionId }),
      createPoll: (input) => act("createPoll", input),
      createAnnouncement: (input) => act("createAnnouncement", input),
      sendPaymentReminder: (apartmentId) => actWithToast("sendPaymentReminder", { apartmentId }),
      rsvp: (meetingId, status) => actWithToast("rsvp", { meetingId, status }),
      createMeeting: (input) => act("createMeeting", input),
      addCalendarEvent: (input) => act("addCalendarEvent", input),
      removeCalendarEvent: (eventId) => actWithToast("removeCalendarEvent", { eventId }),
      createApartment: (input) => act("createApartment", input),
      addResident: (input) => act("addResident", input),
      updateRights: (apartmentId, total) => actWithToast("updateRights", { apartmentId, total }),
    } satisfies Omit<StoreValue, "data" | "user" | "hydrated" | "loadError" | "needsSetup" | "reload">;
  }, [send]);

  return (
    <StoreContext.Provider value={{ data, user, hydrated, loadError, needsSetup, reload, ...actions }}>
      {children}
      {toast ? (
        <div
          role="alert"
          className="fixed inset-x-4 top-4 z-[100] mx-auto max-w-md rounded-2xl bg-[#161a21] px-4 py-3 text-center text-[16px] font-medium text-white shadow-xl"
        >
          {toast}
        </div>
      ) : null}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const context = useContext(StoreContext);
  if (!context) {
    throw new Error("useStore must be used within StoreProvider");
  }
  return context;
}
