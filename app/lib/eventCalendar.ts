import type { ThreadEventItem } from "@/app/types/interfaces";

function toUtcBasic(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `${y}${m}${d}T${hh}${mm}${ss}Z`;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function foldIcsLine(line: string): string {
  if (line.length <= 75) {
    return line;
  }
  const parts: string[] = [];
  let remaining = line;
  parts.push(remaining.slice(0, 75));
  remaining = remaining.slice(75);
  while (remaining.length > 0) {
    parts.push(` ${remaining.slice(0, 74)}`);
    remaining = remaining.slice(74);
  }
  return parts.join("\r\n");
}

export function buildEventDeepLinkUrl(eventId: string, origin?: string): string {
  const base =
    origin ??
    (typeof window !== "undefined" ? window.location.origin : "");
  return `${base}/events/${encodeURIComponent(eventId)}`;
}

function buildCalendarDescription(event: ThreadEventItem, deepLinkUrl: string): string {
  const parts: string[] = [];
  if (event.description?.trim()) {
    parts.push(event.description.trim());
  }
  parts.push(deepLinkUrl);
  return parts.join("\n\n");
}

export function buildGoogleCalendarUrl(event: ThreadEventItem, origin?: string): string {
  const start = toUtcBasic(event.starts_at);
  const end = toUtcBasic(event.ends_at);
  const deepLinkUrl = buildEventDeepLinkUrl(event.id, origin);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.name,
    dates: `${start}/${end}`,
    details: buildCalendarDescription(event, deepLinkUrl),
  });
  if (event.location?.trim()) {
    params.set("location", event.location.trim());
  }
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function buildEventIcs(event: ThreadEventItem, origin?: string): string {
  const start = toUtcBasic(event.starts_at);
  const end = toUtcBasic(event.ends_at);
  const stamp = toUtcBasic(new Date().toISOString());
  const deepLinkUrl = buildEventDeepLinkUrl(event.id, origin);
  const description = buildCalendarDescription(event, deepLinkUrl);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Social//Event//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${event.id}@social-event`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${start}`,
    `DTEND:${end}`,
    `SUMMARY:${escapeIcsText(event.name)}`,
  ];
  if (event.location?.trim()) {
    lines.push(`LOCATION:${escapeIcsText(event.location.trim())}`);
  }
  lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
  lines.push(`URL:${deepLinkUrl}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

function slugifyFileName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "event";
}

export function downloadEventIcs(event: ThreadEventItem, origin?: string): void {
  const ics = buildEventIcs(event, origin);
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = `${slugifyFileName(event.name)}.ics`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1_000);
}
