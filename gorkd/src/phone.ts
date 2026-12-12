import type { Bot } from "./db";
import type { Tool, ToolCall } from "./llm";
import { askApproval, type ShellCard } from "./shell";
import { events } from "./tasks";

// ---- The Android phone as a tool: the app keeps /api/events?client=phone open, gorkd sends it a `phone_request`
// there, and the app answers with POST /api/phone/:id. Reads SMS, notifications, contacts and the phone's own
// calendars (Samsung too), sends texts, and waits for OTPs. ----

let phones = 0; // open phone streams
const waiting = new Map<string, (r: { result?: unknown; error?: string }) => void>();

export const phone = {
  connected: () => phones > 0,
  /** Counts a phone stream as connected; call the returned function once when it closes. */
  attach() {
    phones++;
    let done = false;
    return () => void (done || ((done = true), phones--));
  },
  /** The app's answer to a request. False if nothing is waiting for it (timed out or answered). */
  answer(id: string, body: { result?: unknown; error?: string }) {
    const w = waiting.get(id);
    if (!w) return false;
    w(body);
    return true;
  },
};

/** Sends one request to the phone and waits for its answer. */
export function askPhone(op: string, args: Record<string, unknown>, timeoutMs = 20_000): Promise<any> {
  if (!phones) return Promise.reject(new Error("The phone isn't connected. Open Gork on the Android phone (Tailscale on) and try again."));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => (waiting.delete(id), reject(new Error("The phone didn't answer in time."))), timeoutMs);
    waiting.set(id, (r) => {
      clearTimeout(timer);
      waiting.delete(id);
      r.error ? reject(new Error(r.error)) : resolve(r.result);
    });
    events.emit({ type: "phone_request", id, op, args });
  });
}

export const hasPhone = (bot: Bot) => !!bot.is_master || bot.skills.includes("phone");

export const PHONE_GUIDE = `You can use the user's Android phone: read text messages (phone_messages), recent notifications from any app such as WhatsApp or bank alerts (phone_notifications), contacts (phone_contacts) and the phone's calendars, including Samsung-only ones (phone_calendar), and send a text (phone_send_sms, the user approves first).
When a website sends a one-time code to the phone, call phone_otp right after triggering it and type the code in; don't ask the user for it.`;

const fn = (name: string, description: string, properties: Record<string, object>, required: string[] = []): Tool => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

const otpTool = fn("phone_otp", "Wait for a one-time code (OTP) to arrive on the user's phone by SMS or notification, and return it. Call it right after asking a site to send the code.", {
  from: { type: "string", description: "Optional: who sends it, e.g. the bank or site name, to pick the right code" },
  wait_seconds: { type: "number", description: "How long to wait (default 90, max 180)" },
});

export function phoneTools(bot: Bot, browser: boolean): Tool[] {
  if (!hasPhone(bot)) return browser ? [otpTool] : [];
  return [
    fn("phone_messages", "Search text messages (SMS) on the user's phone, newest first.", {
      query: { type: "string", description: "Text to look for in the message (optional)" },
      from: { type: "string", description: "Sender name or number (optional)" },
      days: { type: "number", description: "How far back, in days (default 7)" },
      limit: { type: "number", description: "Most messages to return (default 30)" },
    }),
    fn("phone_notifications", "Recent notifications on the user's phone (WhatsApp, bank alerts, deliveries…), newest first.", {
      app: { type: "string", description: "App name to filter by, e.g. WhatsApp (optional)" },
      minutes: { type: "number", description: "How far back, in minutes (default 240)" },
    }),
    fn("phone_contacts", "Look up contacts on the user's phone by name, number or email.", { query: { type: "string" } }, ["query"]),
    fn("phone_calendar", "Events from every calendar on the phone (Google, Samsung, Outlook…) between two dates.", {
      from: { type: "string", description: "Start, YYYY-MM-DD (default today)" },
      to: { type: "string", description: "End, YYYY-MM-DD inclusive (default from + 7 days)" },
    }),
    fn("phone_send_sms", "Send a text message (SMS) from the user's phone. The user approves first.", {
      to: { type: "string", description: "Phone number, or a contact's exact name" },
      text: { type: "string" },
    }, ["to", "text"]),
    otpTool,
  ];
}

export const PHONE_TOOL_NAMES = new Set(["phone_messages", "phone_notifications", "phone_contacts", "phone_calendar", "phone_send_sms", "phone_otp"]);

const time = (ms: number) => new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
const DAY = 86_400_000;

/** Runs one phone tool call; sending a text goes through the approval card. */
export async function runPhoneTool(bot: Bot, call: ToolCall, conversationId: number, card: (c: ShellCard) => void): Promise<{ result: string; card?: ShellCard }> {
  let a: Record<string, any>;
  try {
    a = JSON.parse(call.arguments || "{}");
  } catch {
    return { result: "Error: arguments were not valid JSON" };
  }
  try {
    switch (call.name) {
      case "phone_messages": {
        const since = Date.now() - Math.min(365, Math.max(1, Number(a.days) || 7)) * DAY;
        const list: { from: string; body: string; at: number; sent: boolean }[] = await askPhone("messages", { query: a.query ?? "", from: a.from ?? "", since, limit: Math.min(100, Number(a.limit) || 30) });
        return { result: list.length ? list.map((m) => `[${time(m.at)}] ${m.sent ? `to ${m.from}` : m.from}: ${m.body}`).join("\n") : "No matching messages." };
      }
      case "phone_notifications": {
        const since = Date.now() - Math.min(7 * 24 * 60, Math.max(1, Number(a.minutes) || 240)) * 60_000;
        const list: { app: string; title: string; text: string; at: number }[] = await askPhone("notifications", { app: a.app ?? "", since });
        return { result: list.length ? list.map((n) => `[${time(n.at)}] ${n.app}: ${n.title} — ${n.text}`).join("\n") : "No notifications in that time (or Gork can't see notifications yet: the user turns it on in the app's Settings)." };
      }
      case "phone_contacts": {
        if (!String(a.query ?? "").trim()) return { result: "Error: query is required" };
        const list: { name: string; phones: string[]; emails: string[] }[] = await askPhone("contacts", { query: String(a.query) });
        return { result: list.length ? list.map((c) => `${c.name}: ${[...c.phones, ...c.emails].join(", ")}`).join("\n") : "No matching contacts." };
      }
      case "phone_calendar": {
        const from = /^\d{4}-\d{2}-\d{2}$/.test(a.from ?? "") ? new Date(`${a.from}T00:00`).getTime() : new Date().setHours(0, 0, 0, 0);
        const to = /^\d{4}-\d{2}-\d{2}$/.test(a.to ?? "") ? new Date(`${a.to}T00:00`).getTime() + DAY : from + 7 * DAY;
        const list: { title: string; start: number; end: number; allDay: boolean; calendar: string; location: string }[] = await askPhone("calendar", { from, to });
        return { result: list.length ? list.map((e) => `${e.allDay ? new Date(e.start).toDateString() + " (all day)" : `${time(e.start)} – ${time(e.end)}`}: ${e.title}${e.location ? ` @ ${e.location}` : ""} [${e.calendar}]`).join("\n") : "No events in that range." };
      }
      case "phone_send_sms": {
        const to = String(a.to ?? "").trim(), text = String(a.text ?? "").trim();
        if (!to || !text) return { result: "Error: to and text are required" };
        const c: ShellCard = { id: call.id, command: `Text ${to}: “${text}”`, reason: "Send a text from your phone", kind: "phone", status: "running" };
        // ponytail: every text asks, even in Auto mode; relax for known contacts if it gets in the way.
        if (!(await askApproval(bot, c, conversationId, card))) return { result: "The user did not approve, so the text wasn't sent.", card: { ...c, status: "denied" } };
        const sentTo: string = await askPhone("send_sms", { to, text });
        card({ ...c, status: "done" });
        return { result: `Sent to ${sentTo}.`, card: { ...c, status: "done" } };
      }
      case "phone_otp": {
        const wait = Math.min(180, Math.max(5, Number(a.wait_seconds) || 90)) * 1000;
        const since = Date.now() - 3 * 60_000; // the code may have landed just before the call
        const end = Date.now() + wait;
        while (Date.now() < end) {
          const codes: { code: string; from: string; at: number }[] = await askPhone("otp", { since, from: a.from ?? "" });
          if (codes.length) return { result: `Code ${codes[0].code} (from ${codes[0].from}, ${time(codes[0].at)})` };
          await Bun.sleep(3000);
        }
        return { result: "Error: no code arrived on the phone in time" };
      }
    }
    return { result: `Error: unknown tool ${call.name}` };
  } catch (e) {
    return { result: `Error: ${(e as Error).message}` };
  }
}
