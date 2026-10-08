import type {Element} from "@b9g/crank";

import {
	type Answer,
	ANSWER_WORDS,
	type CalendarEvent,
	formatWhen,
	type Person,
} from "./calendar.ts";

export const INVITE_STYLE = `
	.invite { padding: 0 1ch; }
	.invite .label { color: #ffaf00; font-weight: bold; margin-right: 2ch; }
	.invite .label.canceled { color: #ff5f5f; }
	.invite .title { font-weight: bold; }
	.invite.canceled .title { text-decoration: line-through; color: #8a8a8a; }
	.invite .meta { color: #8a8a8a; }
	.invite kbd { color: #5fafd7; }
	.invite .choice { margin-left: 2ch; color: #bcbcbc; }
	.invite .choice.chosen { color: #87d787; font-weight: bold; }
	.invite .ask { color: #bcbcbc; }
`;

const STATUS_WORDS: Record<string, string> = {
	ACCEPTED: "said yes",
	DECLINED: "said no",
	TENTATIVE: "said maybe",
	DELEGATED: "passed it on",
	"NEEDS-ACTION": "hasn't answered",
};

export interface InviteProps {
	event: CalendarEvent;
	answer: Answer | null;
	me: string;
	sender?: string;
	now?: Date;
}

function nameOf(person: Person): string {
	return person.name && !person.name.includes("@")
		? person.name
		: person.address;
}

export function Invite({event, answer, me, sender, now}: InviteProps): Element {
	const canceled = event.method === "CANCEL" || event.status === "CANCELLED";
	const others = event.attendees.filter(
		(person) => person.address !== me &&
			person.address !== event.organizer?.address,
	);
	const meta = [
		event.location,
		event.organizer &&
		event.organizer.address !== me &&
		event.organizer.address !== sender &&
			`from ${nameOf(event.organizer)}`,
		event.method !== "REPLY" &&
		others.length > 0 &&
			(others.length === 1
				? `with ${nameOf(others[0])}`
				: `with ${nameOf(others[0])} and ${others.length - 1} more`),
	].filter(Boolean).join(" · ");
	let label = "Event";
	let labelClass = "label";
	if (canceled) {
		label = "Canceled";
		labelClass = "label canceled";
	} else if (event.method === "REQUEST") {
		label = "Invitation";
	} else if (event.method === "REPLY") {
		const who = event.attendees[0];
		label = who
			? `${nameOf(who)} ${STATUS_WORDS[who.status] ?? "answered"}`
			: "Reply";
	} else if (event.method === "COUNTER") {
		label = "New time proposed";
	}

	const choice = (key: string, value: Answer) => (
		<span class={answer === value ? "choice chosen" : "choice"}>
			<kbd>{key}</kbd>
			{` ${ANSWER_WORDS[value].said}`}
		</span>
	);
	return (
		<div class={canceled ? "invite canceled" : "invite"}>
			<div>
				<span class={labelClass}>{label}</span>
				<span>{formatWhen(event, now)}</span>
			</div>
			<div class="title">{event.summary || "(no title)"}</div>
			{meta && <div class="meta">{meta}</div>}
			{!canceled && (
				<div>
					{event.method === "REQUEST" && (
						<>
							<span class="ask">Going?</span>
							{choice("iy", "ACCEPTED")}
							{choice("in", "DECLINED")}
							{choice("im", "TENTATIVE")}
						</>
					)}
					<span class={event.method === "REQUEST" ? "choice" : "ask"}>
						<kbd>ic</kbd> add to calendar
					</span>
				</div>
			)}
		</div>
	);
}
