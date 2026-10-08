import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import MailComposer from "nodemailer/lib/mail-composer";
import {SMTPServer} from "smtp-server";

import {
	formatWhen,
	parseCalendar,
	readCalendarTime,
	replyCalendar,
	writeCalendar,
} from "../src/calendar.ts";
import type {Config} from "../src/config.ts";
import {LocalStore} from "../src/mailbox.ts";
import {readMessage} from "../src/message.ts";
import {openApp} from "../src/start.tsx";
import {CELL, FakeTerminal, type} from "./terminal.ts";

const GOOGLE = [
	"BEGIN:VCALENDAR",
	"PRODID:-//Google Inc//Google Calendar 70.9054//EN",
	"VERSION:2.0",
	"METHOD:REQUEST",
	"BEGIN:VTIMEZONE",
	"TZID:Europe/London",
	"END:VTIMEZONE",
	"BEGIN:VEVENT",
	"DTSTART;TZID=Europe/London:20261015T140000",
	"DTEND;TZID=Europe/London:20261015T153000",
	"DTSTAMP:20261008T120000Z",
	"ORGANIZER;CN=Charles Babbage:mailto:babbage@example.com",
	"UID:abc123@google.com",
	"ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=",
	" TRUE;CN=ada@example.com;X-NUM-GUESTS=0:mailto:ada@example.com",
	'ATTENDEE;PARTSTAT=ACCEPTED;CN="Babbage, Charles":mailto:babbage@example.com',
	"SUMMARY:Engine review\\, with tea",
	"LOCATION:1 Dorset Street\\, London",
	"SEQUENCE:2",
	"END:VEVENT",
	"END:VCALENDAR",
	"",
].join("\r\n");

test("an invitation's folded lines, escapes and guests are read", () => {
	const event = parseCalendar(GOOGLE)!;
	expect(event.method).toBe("REQUEST");
	expect(event.uid).toBe("abc123@google.com");
	expect(event.sequence).toBe(2);
	expect(event.summary).toBe("Engine review, with tea");
	expect(event.location).toBe("1 Dorset Street, London");
	expect(event.organizer).toEqual({
		name: "Charles Babbage",
		address: "babbage@example.com",
		status: "NEEDS-ACTION",
	});
	expect(event.attendees.map((person) => [person.address, person.status]))
		.toEqual([
			["ada@example.com", "NEEDS-ACTION"],
			["babbage@example.com", "ACCEPTED"],
		]);
	expect(event.start!.date.toISOString()).toBe("2026-10-15T13:00:00.000Z");
	expect(event.end!.date.toISOString()).toBe("2026-10-15T14:30:00.000Z");
});

test("times show in your zone, with the event's own zone when it differs", () => {
	const event = parseCalendar(GOOGLE)!;
	const now = new Date("2026-10-08T12:00:00Z");
	expect(formatWhen(event, now, "Europe/London"))
		.toBe("Thu 15 Oct · 14:00–15:30");
	expect(formatWhen(event, now, "America/New_York"))
		.toBe("Thu 15 Oct · 09:00–10:30 (14:00–15:30 London)");
});

test("Outlook's Windows zone names and all-day events are understood", () => {
	const outlook = GOOGLE
		.replace(/TZID=Europe\/London/g, 'TZID="Pacific Standard Time"');
	const event = parseCalendar(outlook)!;
	expect(event.start!.zone).toBe("America/Los_Angeles");
	expect(event.start!.date.toISOString()).toBe("2026-10-15T21:00:00.000Z");
	const allDay = parseCalendar(
		GOOGLE.replace(
			/DTSTART;TZID=Europe\/London:20261015T140000/,
			"DTSTART;VALUE=DATE:20261020",
		)
			.replace(
				/DTEND;TZID=Europe\/London:20261015T153000/,
				"DTEND;VALUE=DATE:20261022",
			),
	)!;
	expect(formatWhen(allDay, new Date("2026-10-08T12:00:00Z")))
		.toBe("Tue 20 Oct – Wed 21 Oct, all day");
});

test("a reply keeps the event's identity and says only your answer", () => {
	const event = parseCalendar(GOOGLE)!;
	const reply = replyCalendar(
		event,
		{name: "Ada Lovelace", address: "ada@example.com"},
		"DECLINED",
		new Date("2026-10-08T12:00:00Z"),
	);
	expect(reply).toContain("METHOD:REPLY\r\n");
	expect(reply).toContain("UID:abc123@google.com\r\n");
	expect(reply).toContain("SEQUENCE:2\r\n");
	expect(reply).toContain("DTSTART;TZID=Europe/London:20261015T140000\r\n");
	expect(reply).toContain("BEGIN:VTIMEZONE\r\nTZID:Europe/London");
	expect(reply).toContain(
		'ATTENDEE;PARTSTAT=DECLINED;CN="Ada Lovelace":mailto:ada@example.com\r\n',
	);
	expect(reply.match(/ATTENDEE/g)!.length).toBe(1);
	const again = parseCalendar(reply)!;
	expect(again.attendees[0].status).toBe("DECLINED");
});

test("long lines are folded at 75 bytes without splitting a character", () => {
	const text = writeCalendar({
		uid: "x",
		summary: "Ünïcödé ".repeat(20),
		start: new Date("2026-10-15T13:00:00Z"),
		organizer: {name: "Ada", address: "ada@example.com"},
	});
	for (const line of text.split("\r\n")) {
		expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
	}

	expect(parseCalendar(text)!.summary).toBe("Ünïcödé ".repeat(20).trim());
});

test("a DATE-TIME without a zone stays at the time written", () => {
	const time = readCalendarTime("DTSTART:18431014T210000")!;
	expect(time.zone).toBe(null);
	expect(time.date.getHours()).toBe(21);
	expect(time.date.getFullYear()).toBe(1843);
});

const delivered: string[] = [];
const server = new SMTPServer({
	secure: false,
	disableReverseLookup: true,
	closeTimeout: 100,
	authOptional: true,
	disabledCommands: ["STARTTLS"],
	onData(stream, _session, callback) {
		const chunks: Buffer[] = [];
		stream.on("data", (chunk: Buffer) => chunks.push(chunk));
		stream.on("end", () => {
			delivered.push(Buffer.concat(chunks).toString());
			callback();
		});
	},
});

test("iy answers an invitation by email and the card shows the answer", async () => {
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.server.address() as {port: number}).port;
	const root = await mkdtemp(join(tmpdir(), "riposte-invite-"));
	const store = new LocalStore(root);
	const raw = await new MailComposer({
		from: "Charles Babbage <babbage@example.com>",
		to: "Ada Lovelace <ada@example.com>",
		subject: "Invitation: Engine review, with tea",
		text: "Do come.",
		icalEvent: {method: "REQUEST", content: GOOGLE},
	}).compile().build();
	expect((await readMessage(raw)).calendar).toContain("UID:abc123@google.com");
	await store.saveTo(".", raw);
	const config: Config = {
		from: "Ada Lovelace <ada@example.com>",
		maildir: root,
		remote: false,
		smtp: {host: "127.0.0.1", port, secure: false},
		imap: null,
		bindings: {mailbox: {}, message: {}},
		statePath: join(root, "state.json"),
	};
	const terminal = new FakeTerminal({cols: 100, rows: 30});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 300 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	await until(() => document.querySelector(".row"));
	await press("\r");
	await until(() => document.querySelector(".invite"));
	const card = document.querySelector(".invite").textContent;
	expect(card).toContain("Invitation");
	expect(card).toContain("Engine review, with tea");
	expect(card).toContain("1 Dorset Street, London");
	expect(document.querySelector(".invite .chosen")).toBe(null);
	await press("iy");
	await until(() => delivered.length === 1);
	await until(() => document.querySelector(".invite .chosen"));
	expect(document.querySelector(".invite .chosen").textContent).toBe("iy yes");
	expect(document.querySelector(".status .notice").textContent)
		.toBe("Told Charles Babbage you said yes.");
	const sent = delivered[0].replace(/=\r\n/g, "");
	expect(sent).toContain("To: Charles Babbage <babbage@example.com>");
	expect(sent).toContain("Subject: Accepted: Engine review, with tea");
	expect(sent).toMatch(/text\/calendar; charset=utf-8; method=REPLY/i);
	terminal.send("q");
	terminal.send("q");
	await session.closed;
	await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("l from an email opens the calendar beside it, and moving shows each invitation", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-agenda-"));
	const store = new LocalStore(root);
	const day = 86400_000;
	const invite = async (summary: string, start: number, method = "REQUEST") =>
		new MailComposer({
			from: "Charles Babbage <babbage@example.com>",
			to: "Ada Lovelace <ada@example.com>",
			subject: `Invitation: ${summary}`,
			text: "Do come.",
			icalEvent: {
				method,
				content: writeCalendar({
					uid: summary,
					method,
					summary,
					start: new Date(start),
					end: new Date(start + 3600_000),
					organizer: {name: "Charles Babbage", address: "babbage@example.com"},
					attendees: [{name: "Ada Lovelace", address: "ada@example.com"}],
				}),
			},
		}).compile().build();
	const now = Date.now();
	await store.saveTo(".", await invite("Last week's tea", now - 7 * day));
	await store.saveTo(".", await invite("The soirée", now + 3 * day));
	await store.saveTo(".", await invite("The lecture", now + 1 * day));
	await store.saveTo(".", await invite("The lecture", now + 1 * day, "CANCEL"));
	const config: Config = {
		from: "Ada Lovelace <ada@example.com>",
		maildir: root,
		remote: false,
		smtp: null,
		imap: null,
		bindings: {mailbox: {}, message: {}},
		statePath: join(root, "state.json"),
	};
	const terminal = new FakeTerminal({cols: 120, rows: 30});
	const session = await openApp(store, config, {
		transport: terminal.transport,
		cellSize: CELL,
	});
	const document = session.term.document as any;
	const press = (keys: string) => type(terminal, session.term, keys);
	const until = async (check: () => unknown) => {
		for (let i = 0; i < 300 && !check(); i++) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}

		expect(!!check()).toBe(true);
	};
	const titles = () => [...document.querySelectorAll(".agenda .item .title")]
		.map((el: any) => el.textContent);
	await until(() => document.querySelectorAll(".row").length === 4);
	await until(
		() => document.querySelectorAll(".row .date.upcoming").length === 3,
	);
	const rowSubjects = () => [...document.querySelectorAll(".row .subject")]
		.map((el: any) => el.textContent);
	const labels = [...document.querySelectorAll(".row")].map((row: any) => [
		row.querySelector(".subject").textContent,
		row.querySelector(".date").className,
	]);
	expect(
		labels.filter(([, name]) => name.includes("canceled"))
			.map(([subject]) => subject),
	).toEqual(["Invitation: The lecture", "Invitation: The lecture"]);
	const soiree = rowSubjects().indexOf("Invitation: The soirée");
	await press("\x1b[H");
	for (let i = 0; i < soiree; i++) {
		await press("j");
	}

	expect(document.querySelector(".row.selected .subject").textContent)
		.toBe("Invitation: The soirée");
	await press("l");
	await until(() => document.querySelector(".invite"));
	expect(document.querySelector(".agenda")).toBe(null);
	await press("l");
	await until(() => titles().length === 2);
	expect(titles()).toEqual(["The lecture", "The soirée"]);
	expect(document.querySelector(".agenda .day").textContent).toBe("Tomorrow");
	expect(document.querySelector(".agenda .item.canceled .title").textContent)
		.toBe("The lecture");
	const cursor = () =>
		document.querySelector(".agenda .item.cursor .title").textContent;
	expect(cursor()).toBe("The soirée");
	expect(document.querySelector(".agenda .item.cursor .mark").textContent)
		.toBe("●");
	const card = () => document.querySelector(".invite .title").textContent;
	await press("k");
	expect(cursor()).toBe("The lecture");
	await until(() => card() === "The lecture");
	expect(document.querySelector(".invite .label").textContent).toBe("Canceled");
	await press("j");
	await until(() => card() === "The soirée");
	await press("iy");
	await until(
		() => document.querySelector(".prompt.notice")?.textContent ===
		"Not sent: No SMTP server set up.",
	);
	await press("h");
	expect(document.querySelector(".agenda .item.cursor")).toBe(null);
	expect(document.querySelector(".agenda .item.linked .title").textContent)
		.toBe("The soirée");
	await press("l");
	await press("\x1b");
	expect(document.querySelector(".agenda")).toBe(null);
	expect(document.querySelector(".invite")).not.toBe(null);
	await press("h");
	await until(() => document.querySelector(".list"));
	expect(document.querySelector(".row.selected .subject").textContent)
		.toBe("Invitation: The soirée");
	terminal.send("q");
	await session.closed;
});
