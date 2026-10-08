import type {Element} from "@b9g/crank";

import {
	type Answer,
	ANSWER_WORDS,
	type CalendarEvent,
	find,
	parseCalendar,
} from "./calendar.ts";
import type {MailEvent} from "./store.ts";

export const AGENDA_STYLE = `
	.agenda { width: 40ch; flex: none; overflow: auto; border-left: 1px solid #444444; }
	.agenda .day { padding: 0 1ch; color: #6c6c6c; }
	.agenda .item { display: flex; padding: 0 1ch; white-space: nowrap; color: #bcbcbc; }
	.agenda .item .time { width: 8ch; flex: none; color: #8a8a8a; }
	.agenda .item .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
	.agenda .item .mark { width: 2ch; flex: none; text-align: right; }
	.agenda .item .mark.yes { color: #87d787; }
	.agenda .item .mark.no { color: #ff5f5f; }
	.agenda .item .mark.maybe { color: #ffd75f; }
	.agenda .item .mark.ask { color: #ffaf00; }
	.agenda .item.canceled .title { text-decoration: line-through; color: #6c6c6c; }
	.agenda .item.cursor { background-color: #303030; color: #ffffff; }
	.agenda .item.linked { background-color: #262626; }
	.agenda .item.cursor .time { color: #bcbcbc; }
	.agenda .empty { padding: 0 1ch; color: #808080; white-space: normal; }
`;

export interface AgendaItem {
	key: string;
	event: CalendarEvent;
	mail: MailEvent;
}

const KINDS: Record<string, number> = {REPLY: 0, COUNTER: 0};

const MARKS: Record<string, [string, string]> = {
	ACCEPTED: ["✓", "mark yes"],
	DECLINED: ["✗", "mark no"],
	TENTATIVE: ["?", "mark maybe"],
	"NEEDS-ACTION": ["●", "mark ask"],
};

const CLOCK = new Intl.DateTimeFormat("en-GB", {
	hour: "2-digit",
	minute: "2-digit",
	hourCycle: "h23",
});

function startOf(item: AgendaItem): number {
	return item.event.start ? item.event.start.date.getTime() : 0;
}

function endOf(item: AgendaItem): number {
	const {start, end} = item.event;
	if (end) {
		return end.date.getTime();
	}

	return start ? start.date.getTime() + (start.allDay ? 86400_000 : 0) : 0;
}

export function indexEvents(mails: MailEvent[]): Map<string, AgendaItem> {
	const byId = new Map<string, AgendaItem>();
	for (const mail of mails) {
		const event = parseCalendar(mail.calendar);
		if (event && event.start) {
			byId.set(mail.id, {key: event.uid || mail.id, event, mail});
		}
	}

	return byId;
}

export function isUpcoming(item: AgendaItem, now: Date): boolean {
	return endOf(item) > now.getTime();
}

export interface RowEvent {
	text: string;
	mark: string;
	markClass: string;
	canceled: boolean;
}

const WEEKDAY = new Intl.DateTimeFormat("en-GB", {weekday: "short"});
const DAY_MONTH = new Intl.DateTimeFormat("en-GB", {
	day: "numeric",
	month: "short",
});

export function rowEvent(
	item: AgendaItem,
	now: Date,
	me: string,
	answers: Map<string, Answer>,
): RowEvent | null {
	if (!isUpcoming(item, now)) {
		return null;
	}

	const start = item.event.start!.date;
	const days = Math.round(
		(new Date(start).setHours(0, 0, 0, 0) -
			new Date(now).setHours(0, 0, 0, 0)) /
		86400_000,
	);
	const when = days <= 0
		? item.event.start!.allDay ? "today" : CLOCK.format(start)
		: days < 7 ? WEEKDAY.format(start) : DAY_MONTH.format(start);
	const answer = answerOf(item, me, answers);
	const [mark, markClass] = answer ? MARKS[answer] : ["", "mark"];
	return {text: `→ ${when}`, mark, markClass, canceled: isCanceled(item.event)};
}

export function buildAgenda(mails: MailEvent[], now: Date): AgendaItem[] {
	const byKey = new Map<string, AgendaItem>();
	const rank = (item: AgendaItem) => [
		KINDS[item.event.method] ?? 1,
		item.event.sequence,
		item.mail.date ? item.mail.date.getTime() : 0,
		isCanceled(item.event) ? 1 : 0,
	];
	for (const mail of mails) {
		const event = parseCalendar(mail.calendar);
		if (!event || !event.start) {
			continue;
		}

		const key = event.uid || mail.id;
		const item = {key, event, mail};
		const known = byKey.get(key);
		if (!known) {
			byKey.set(key, item);
			continue;
		}

		const [a, b] = [rank(item), rank(known)];
		const newer = a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
		if (newer > 0) {
			byKey.set(key, item);
		}
	}

	return [...byKey.values()]
		.filter((item) => endOf(item) > now.getTime())
		.sort((a, b) => startOf(a) - startOf(b) || a.key.localeCompare(b.key));
}

export function isCanceled(event: CalendarEvent): boolean {
	return event.method === "CANCEL" || event.status === "CANCELLED";
}

export function answerOf(
	item: AgendaItem,
	me: string,
	answers: Map<string, Answer>,
): Answer | "NEEDS-ACTION" | null {
	const answered = answers.get(item.key);
	if (answered) {
		return answered;
	}

	const mine = me ? find(item.event, me) : null;
	if (!mine) {
		return null;
	}

	if (mine.status in ANSWER_WORDS) {
		return mine.status as Answer;
	}

	return item.event.method === "REQUEST" ? "NEEDS-ACTION" : null;
}

function dayKey(date: Date): string {
	return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function dayLabel(date: Date, now: Date): string {
	const tomorrow = new Date(now);
	tomorrow.setDate(now.getDate() + 1);
	if (dayKey(date) === dayKey(now)) {
		return "Today";
	}

	if (dayKey(date) === dayKey(tomorrow)) {
		return "Tomorrow";
	}

	return new Intl.DateTimeFormat("en-GB", {
		weekday: "short",
		day: "numeric",
		month: "short",
		year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
	}).format(date);
}

export interface AgendaProps {
	items: AgendaItem[] | null;
	cursor: number;
	focused: boolean;
	linked?: string | null;
	me: string;
	answers: Map<string, Answer>;
	now: Date;
	error?: string;
}

export function Agenda({
	items,
	cursor,
	focused,
	linked,
	me,
	answers,
	now,
	error,
}: AgendaProps): Element {
	const rows: Element[] = [];
	let day = "";
	for (const [i, item] of (items ?? []).entries()) {
		const start = item.event.start!;
		const begins = new Date(Math.max(start.date.getTime(), now.getTime()));
		const label = start.date < now && endOf(item) > now.getTime()
			? dayLabel(begins, now)
			: dayLabel(start.date, now);
		if (label !== day) {
			day = label;
			rows.push(<div class="day">{label}</div>);
		}

		const classes = ["item"];
		if (isCanceled(item.event)) {
			classes.push("canceled");
		}

		if (focused && i === cursor) {
			classes.push("cursor");
		} else if (!focused && linked === item.key) {
			classes.push("linked");
		}

		const answer = answerOf(item, me, answers);
		const [mark, markClass] = answer ? MARKS[answer] : ["", "mark"];
		rows.push(
			<div class={classes.join(" ")} data-index={i}>
				<span class="time">
					{start.allDay ? "all day" : CLOCK.format(start.date)}
				</span>
				<span class="title">{item.event.summary || item.mail.subject}</span>
				<span class={markClass}>{mark}</span>
			</div>,
		);
	}

	return (
		<div class="agenda">
			{error
				? <div class="empty">{error}</div>
				: items === null
				? <div class="empty">Looking for invitations…</div>
				: items.length === 0
				? <div class="empty">No upcoming events in your invitations.</div>
				: rows}
		</div>
	);
}
