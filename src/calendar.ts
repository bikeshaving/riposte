export interface Property {
	name: string;
	params: Record<string, string>;
	value: string;
	raw: string;
}

export interface Person {
	name: string;
	address: string;
	status: string;
}

export interface CalendarTime {
	date: Date;
	allDay: boolean;
	zone: string | null;
}

export interface CalendarEvent {
	method: string;
	uid: string;
	sequence: number;
	summary: string;
	location: string;
	description: string;
	status: string;
	start: CalendarTime | null;
	end: CalendarTime | null;
	repeats: boolean;
	organizer: Person | null;
	attendees: Person[];
	properties: Property[];
	zones: string[];
}

export type Answer = "ACCEPTED" | "DECLINED" | "TENTATIVE";

const WINDOWS_ZONES: Record<string, string> = {
	"Dateline Standard Time": "Etc/GMT+12",
	"Hawaiian Standard Time": "Pacific/Honolulu",
	"Alaskan Standard Time": "America/Anchorage",
	"Pacific Standard Time": "America/Los_Angeles",
	"Mountain Standard Time": "America/Denver",
	"US Mountain Standard Time": "America/Phoenix",
	"Central Standard Time": "America/Chicago",
	"Eastern Standard Time": "America/New_York",
	"Atlantic Standard Time": "America/Halifax",
	"SA Pacific Standard Time": "America/Bogota",
	"E. South America Standard Time": "America/Sao_Paulo",
	UTC: "UTC",
	"GMT Standard Time": "Europe/London",
	"Greenwich Standard Time": "Atlantic/Reykjavik",
	"W. Europe Standard Time": "Europe/Berlin",
	"Romance Standard Time": "Europe/Paris",
	"Central Europe Standard Time": "Europe/Budapest",
	"Central European Standard Time": "Europe/Warsaw",
	"E. Europe Standard Time": "Europe/Chisinau",
	"FLE Standard Time": "Europe/Kiev",
	"GTB Standard Time": "Europe/Bucharest",
	"Israel Standard Time": "Asia/Jerusalem",
	"Russian Standard Time": "Europe/Moscow",
	"Arabian Standard Time": "Asia/Dubai",
	"India Standard Time": "Asia/Kolkata",
	"China Standard Time": "Asia/Shanghai",
	"Singapore Standard Time": "Asia/Singapore",
	"Tokyo Standard Time": "Asia/Tokyo",
	"Korea Standard Time": "Asia/Seoul",
	"AUS Eastern Standard Time": "Australia/Sydney",
	"New Zealand Standard Time": "Pacific/Auckland",
};

export function unfold(text: string): string[] {
	const lines: string[] = [];
	for (const line of text.split(/\r?\n/)) {
		if ((line.startsWith(" ") || line.startsWith("\t")) && lines.length) {
			lines[lines.length - 1] += line.slice(1);
		} else if (line) {
			lines.push(line);
		}
	}

	return lines;
}

export function parseLine(line: string): Property {
	let i = 0;
	let quoted = false;
	for (; i < line.length; i++) {
		const char = line[i];
		if (char === '"') {
			quoted = !quoted;
		} else if (char === ":" && !quoted) {
			break;
		}
	}

	const head = line.slice(0, i);
	const parts: string[] = [];
	let current = "";
	quoted = false;
	for (const char of head) {
		if (char === '"') {
			quoted = !quoted;
		} else if (char === ";" && !quoted) {
			parts.push(current);
			current = "";
			continue;
		}

		current += char;
	}

	parts.push(current);
	const params: Record<string, string> = {};
	for (const part of parts.slice(1)) {
		const equals = part.indexOf("=");
		if (equals > 0) {
			params[part.slice(0, equals).toUpperCase()] = part
				.slice(equals + 1)
				.replace(/^"|"$/g, "");
		}
	}

	return {
		name: parts[0].toUpperCase(),
		params,
		value: line.slice(i + 1),
		raw: line,
	};
}

function unescape(value: string): string {
	return value.replace(/\\([nN,;\\])/g, (_, char: string) =>
		char === "n" || char === "N" ? "\n" : char,
	);
}

function personOf(property: Property | undefined): Person | null {
	if (!property) {
		return null;
	}

	return {
		name: property.params.CN ?? "",
		address: property.value.replace(/^mailto:/i, "").trim().toLowerCase(),
		status: (property.params.PARTSTAT ?? "NEEDS-ACTION").toUpperCase(),
	};
}

export function parseCalendar(text: string): CalendarEvent | null {
	let method = "";
	const stack: string[] = [];
	let event: Property[] | null = null;
	let found: Property[] | null = null;
	const zones: string[] = [];
	let zone: string[] | null = null;
	for (const line of unfold(text)) {
		const property = parseLine(line);
		if (zone) {
			zone.push(line);
		}

		if (property.name === "BEGIN") {
			const kind = property.value.toUpperCase();
			stack.push(kind);
			if (kind === "VEVENT" && stack.length === 2 && !found) {
				event = [];
			} else if (kind === "VTIMEZONE" && stack.length === 2) {
				zone = [line];
			}

			continue;
		}

		if (property.name === "END") {
			const kind = stack.pop();
			if (kind === "VEVENT" && event) {
				found = event;
				event = null;
			} else if (kind === "VTIMEZONE" && zone) {
				zones.push(zone.join("\r\n"));
				zone = null;
			}

			continue;
		}

		if (stack.length === 1 && property.name === "METHOD") {
			method = property.value.trim().toUpperCase();
		} else if (event && stack.length === 2) {
			event.push(property);
		}
	}

	if (!found) {
		return null;
	}

	const get = (name: string) => found!.find((p) => p.name === name);
	const text_ = (name: string) => {
		const property = get(name);
		return property ? unescape(property.value).trim() : "";
	};
	const start = timeOf(get("DTSTART"));
	let end = timeOf(get("DTEND"));
	const duration = get("DURATION");
	if (!end && start && duration) {
		const ms = durationOf(duration.value);
		if (ms !== null) {
			end = {...start, date: new Date(start.date.getTime() + ms)};
		}
	}

	return {
		method,
		uid: text_("UID"),
		sequence: Number(get("SEQUENCE")?.value ?? 0) || 0,
		summary: text_("SUMMARY"),
		location: text_("LOCATION"),
		description: text_("DESCRIPTION"),
		status: text_("STATUS").toUpperCase(),
		start,
		end,
		repeats: !!get("RRULE"),
		organizer: personOf(get("ORGANIZER")),
		attendees: found
			.filter((p) => p.name === "ATTENDEE")
			.map((p) => personOf(p)!),
		properties: found,
		zones,
	};
}

export function durationOf(value: string): number | null {
	const match = value.match(
		/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/,
	);
	if (!match) {
		return null;
	}

	const [, sign, w, d, h, m, s] = match;
	const ms =
		((Number(w ?? 0) * 7 + Number(d ?? 0)) * 86400 +
			Number(h ?? 0) * 3600 +
			Number(m ?? 0) * 60 +
			Number(s ?? 0)) * 1000;
	return sign === "-" ? -ms : ms;
}

export function timeOf(property: Property | undefined): CalendarTime | null {
	if (!property) {
		return null;
	}

	const match = property.value
		.trim()
		.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
	if (!match) {
		return null;
	}

	const [, y, mo, d, h, mi, s, utc] = match.map((part) => part);
	const parts = [
		Number(y),
		Number(mo) - 1,
		Number(d),
		Number(h ?? 0),
		Number(mi ?? 0),
		Number(s ?? 0),
	] as const;
	if (h === undefined || property.params.VALUE === "DATE") {
		return {
			date: new Date(parts[0], parts[1], parts[2]),
			allDay: true,
			zone: null,
		};
	}

	if (utc) {
		return {date: new Date(Date.UTC(...parts)), allDay: false, zone: "UTC"};
	}

	const zone = zoneOf(property.params.TZID);
	if (zone) {
		return {date: zonedTime(parts, zone), allDay: false, zone};
	}

	return {date: new Date(...parts), allDay: false, zone: null};
}

export function readCalendarTime(line: string): CalendarTime | null {
	return timeOf(parseLine(line));
}

export function zoneOf(tzid: string | undefined): string | null {
	if (!tzid) {
		return null;
	}

	const name = tzid.replace(/^\/+/, "").replace(/^"|"$/g, "");
	const candidates = [
		name,
		WINDOWS_ZONES[name],
		name.match(/[A-Za-z]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?$/)?.[0],
	];
	for (const candidate of candidates) {
		if (candidate && isZone(candidate)) {
			return candidate;
		}
	}

	return null;
}

function isZone(name: string): boolean {
	try {
		new Intl.DateTimeFormat("en-US", {timeZone: name});
		return true;
	} catch (error) {
		if (!(error instanceof RangeError)) {
			throw error;
		}

		return false;
	}
}

function offsetIn(time: number, zone: string): number {
	const parts = new Intl.DateTimeFormat("en-US", {
		timeZone: zone,
		hourCycle: "h23",
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		second: "numeric",
	}).formatToParts(new Date(time));
	const get = (type: string) =>
		Number(parts.find((part) => part.type === type)?.value ?? 0);
	const wall = Date.UTC(
		get("year"),
		get("month") - 1,
		get("day"),
		get("hour"),
		get("minute"),
		get("second"),
	);
	return wall - Math.floor(time / 1000) * 1000;
}

export function zonedTime(
	parts: readonly [number, number, number, number, number, number],
	zone: string,
): Date {
	const wall = Date.UTC(...parts);
	let time = wall - offsetIn(wall, zone);
	time = wall - offsetIn(time, zone);
	return new Date(time);
}

export function localZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function sameDay(a: Date, b: Date, zone?: string): boolean {
	const format = new Intl.DateTimeFormat("en-CA", {timeZone: zone});
	return format.format(a) === format.format(b);
}

export function formatWhen(
	event: CalendarEvent,
	now = new Date(),
	zone = localZone(),
): string {
	const {start, end} = event;
	if (!start) {
		return "";
	}

	const showYear = start.date.getFullYear() !== now.getFullYear();
	const day = new Intl.DateTimeFormat("en-GB", {
		weekday: "short",
		day: "numeric",
		month: "short",
		year: showYear ? "numeric" : undefined,
		timeZone: start.allDay ? undefined : zone,
	});
	if (start.allDay) {
		const last = end ? new Date(end.date.getTime() - 86400_000) : start.date;
		return last > start.date
			? `${day.format(start.date)} – ${day.format(last)}, all day`
			: `${day.format(start.date)}, all day`;
	}

	const clock = (date: Date, where: string) =>
		new Intl.DateTimeFormat("en-GB", {
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
			timeZone: where,
		}).format(date);
	const span = (where: string) => {
		if (!end) {
			return clock(start.date, where);
		}

		return sameDay(start.date, end.date, where)
			? `${clock(start.date, where)}–${clock(end.date, where)}`
			: `${clock(start.date, where)} – ${day.format(end.date)} ${
				clock(end.date, where)
			}`;
	};
	let when = `${day.format(start.date)} · ${span(zone)}`;
	if (
		start.zone &&
		start.zone !== "UTC" &&
		offsetIn(start.date.getTime(), start.zone) !==
			offsetIn(start.date.getTime(), zone)
	) {
		when += ` (${span(start.zone)} ${cityOf(start.zone)})`;
	}

	if (event.repeats) {
		when += " · repeats";
	}

	return when;
}

function cityOf(zone: string): string {
	return zone.split("/").pop()!.replace(/_/g, " ");
}

export function find(event: CalendarEvent, address: string): Person | null {
	const wanted = address.toLowerCase();
	return event.attendees.find((person) => person.address === wanted) ?? null;
}

export function fold(line: string): string {
	const bytes = new TextEncoder().encode(line);
	if (bytes.length <= 75) {
		return line;
	}

	const out: string[] = [];
	let current = "";
	let size = 0;
	for (const char of line) {
		const length = new TextEncoder().encode(char).length;
		if (size + length > (out.length ? 74 : 75)) {
			out.push(current);
			current = "";
			size = 0;
		}

		current += char;
		size += length;
	}

	out.push(current);
	return out.join("\r\n ");
}

function escapeText(value: string): string {
	return value
		.replace(/\\/g, "\\\\")
		.replace(/;/g, "\\;")
		.replace(/,/g, "\\,")
		.replace(/\r?\n/g, "\\n");
}

function stamp(date: Date): string {
	return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
}

const KEPT = new Set([
	"UID",
	"SEQUENCE",
	"DTSTART",
	"DTEND",
	"DURATION",
	"RECURRENCE-ID",
	"ORGANIZER",
	"SUMMARY",
	"LOCATION",
]);

export function replyCalendar(
	event: CalendarEvent,
	me: {name: string; address: string},
	answer: Answer,
	now = new Date(),
): string {
	const lines = [
		"BEGIN:VCALENDAR",
		"PRODID:-//riposte//EN",
		"VERSION:2.0",
		"METHOD:REPLY",
		...event.zones,
		"BEGIN:VEVENT",
		`DTSTAMP:${stamp(now)}`,
		...event.properties
			.filter((property) => KEPT.has(property.name))
			.map((property) => fold(property.raw)),
		fold(
			`ATTENDEE;PARTSTAT=${answer}${
				me.name ? `;CN="${me.name.replace(/"/g, "")}"` : ""
			}:mailto:${me.address}`,
		),
		"END:VEVENT",
		"END:VCALENDAR",
	];
	return lines.join("\r\n") + "\r\n";
}

export const ANSWER_WORDS: Record<Answer, {subject: string; said: string}> = {
	ACCEPTED: {subject: "Accepted", said: "yes"},
	DECLINED: {subject: "Declined", said: "no"},
	TENTATIVE: {subject: "Tentative", said: "maybe"},
};

export interface EventFields {
	uid: string;
	summary: string;
	start: Date;
	end?: Date;
	allDay?: boolean;
	location?: string;
	description?: string;
	organizer: {name: string; address: string};
	attendees?: Array<{name: string; address: string; status?: string}>;
	method?: string;
	sequence?: number;
	floating?: boolean;
}

export function writeCalendar(fields: EventFields, now = new Date()): string {
	const time = (date: Date) => {
		if (fields.allDay) {
			return `;VALUE=DATE:${stamp(date).slice(0, 8)}`;
		}

		if (fields.floating) {
			const pad = (n: number) => String(n).padStart(2, "0");
			return `:${date.getFullYear()}${pad(date.getMonth() + 1)}${
				pad(date.getDate())
			}T${pad(date.getHours())}${pad(date.getMinutes())}00`;
		}

		return `:${stamp(date)}`;
	};
	const method = fields.method ?? "REQUEST";
	const lines = [
		"BEGIN:VCALENDAR",
		"PRODID:-//riposte//EN",
		"VERSION:2.0",
		`METHOD:${method}`,
		"BEGIN:VEVENT",
		`UID:${fields.uid}`,
		`SEQUENCE:${fields.sequence ?? 0}`,
		`DTSTAMP:${stamp(now)}`,
		`DTSTART${time(fields.start)}`,
		...fields.end ? [`DTEND${time(fields.end)}`] : [],
		`SUMMARY:${escapeText(fields.summary)}`,
		...fields.location ? [`LOCATION:${escapeText(fields.location)}`] : [],
		...fields.description
			? [`DESCRIPTION:${escapeText(fields.description)}`]
			: [],
		...method === "CANCEL" ? ["STATUS:CANCELLED"] : [],
		`ORGANIZER;CN="${fields.organizer.name}":mailto:${fields.organizer.address}`,
		...(fields.attendees ?? []).map((person) =>
			`ATTENDEE;CN="${person.name}";PARTSTAT=${
				person.status ?? "NEEDS-ACTION"
			}:mailto:${person.address}`,
		),
		"END:VEVENT",
		"END:VCALENDAR",
	];
	return lines.map(fold).join("\r\n") + "\r\n";
}
