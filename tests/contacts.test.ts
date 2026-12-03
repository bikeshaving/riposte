import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";

import {expect, test} from "@b9g/libuild/test";
import MailComposer from "nodemailer/lib/mail-composer";

import type {Config} from "../src/config.ts";
import {
	formatContact,
	isAutomated,
	matchContacts,
	rankContacts,
} from "../src/contacts.ts";
import {FakeIMAPStore} from "../src/fakeimap.ts";
import {openApp} from "../src/start.tsx";
import type {Sighting} from "../src/store.ts";
import {CELL, click, FakeTerminal, type} from "./terminal.ts";

const now = new Date("2026-10-08T12:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86400_000);
const seen = (
	name: string,
	address: string,
	days: number,
	sent = false,
): Sighting => ({name, address, date: daysAgo(days), sent});

test("people you write to rank above people who only write to you", () => {
	const contacts = rankContacts(
		[
			seen("Charles Babbage", "babbage@example.com", 3),
			seen("Charles Babbage", "babbage@example.com", 5),
			seen("Charles Dickens", "dickens@example.com", 10, true),
			seen("", "ada@example.com", 1, true),
		],
		["ada@example.com"],
		now,
	);
	expect(contacts.map((contact) => contact.address))
		.toEqual(["dickens@example.com", "babbage@example.com"]);
});

test("recent mail counts for more than old mail", () => {
	const contacts = rankContacts(
		[
			seen("Old Friend", "old@example.com", 700, true),
			seen("Old Friend", "old@example.com", 710, true),
			seen("New Friend", "new@example.com", 2, true),
		],
		[],
		now,
	);
	expect(contacts[0].address).toBe("new@example.com");
});

test("automated senders are left out unless you wrote to them", () => {
	expect(isAutomated("noreply@example.com")).toBe(true);
	expect(isAutomated("no-reply@toast.example")).toBe(true);
	expect(isAutomated("receipts@shop.example")).toBe(true);
	expect(isAutomated("bounce-1234@mail.example")).toBe(true);
	expect(isAutomated("no.reply.alerts@bank.example")).toBe(true);
	expect(isAutomated("delivery@email.post.example")).toBe(true);
	expect(isAutomated("mary@example.com")).toBe(false);
	expect(isAutomated("mary@emailclub.example")).toBe(false);
	const contacts = rankContacts(
		[
			seen("Shop", "receipts@shop.example", 1),
			seen("Help", "support@shop.example", 1, true),
		],
		[],
		now,
	);
	expect(contacts.map((contact) => contact.address))
		.toEqual(["support@shop.example"]);
});

test("the newest name wins, and addresses never stand in for names", () => {
	const [contact] = rankContacts(
		[
			seen("Lovelace, Ada", "ada@example.com", 10),
			seen("Ada Lovelace", "ada@example.com", 2),
			seen("ada@example.com", "ada@example.com", 1),
		],
		[],
		now,
	);
	expect(contact.name).toBe("Ada Lovelace");
	expect(formatContact(contact)).toBe("Ada Lovelace <ada@example.com>");
	expect(formatContact({...contact, name: "Lovelace, Ada"}))
		.toBe('"Lovelace, Ada" <ada@example.com>');
});

test("matching looks at the start of each word of the name and address", () => {
	const contacts = rankContacts(
		[
			seen("Charles Babbage", "babbage@example.com", 1, true),
			seen("Mary Somerville", "mary.somerville@example.com", 2, true),
			seen("Augustus De Morgan", "demorgan@example.com", 3, true),
		],
		[],
		now,
	);
	const names = (query: string, skip: string[] = []) =>
		matchContacts(contacts, query, {skip}).map((contact) => contact.name);
	expect(names("bab")).toEqual(["Charles Babbage"]);
	expect(names("som")).toEqual(["Mary Somerville"]);
	expect(names("de mo")).toEqual(["Augustus De Morgan"]);
	expect(names("mor")).toEqual(["Augustus De Morgan"]);
	expect(names("arles")).toEqual([]);
	expect(names("c", ["babbage@example.com"])).toEqual([]);
});

test("typing in To suggests people from the mail, and Tab picks one", async () => {
	const root = await mkdtemp(join(tmpdir(), "riposte-contacts-"));
	const store = await FakeIMAPStore.start();
	const mail = async (fields: Record<string, string>) =>
		new MailComposer({text: "Hello.", ...fields}).compile().build();
	await store.saveTo(
		".",
		await mail({
			from: "Charles Babbage <babbage@example.com>",
			to: "Ada Lovelace <ada@example.com>",
			subject: "Cards",
			date: daysAgo(1).toUTCString(),
		}),
	);
	await store.saveTo(
		"Sent",
		await mail({
			from: "Ada Lovelace <ada@example.com>",
			to: "Charles Wheatstone <wheatstone@example.com>",
			cc: "Mary Somerville <mary@example.com>",
			subject: "Concertina",
			date: daysAgo(2).toUTCString(),
		}),
	);
	const config: Config = {
		from: "Ada Lovelace <ada@example.com>",
		smtp: null,
		imap: null,
		statePath: join(root, "riposte.db"),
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
	const picks = () => [...document.querySelectorAll(".suggest .pick .name")]
		.map((el: any) => el.textContent);
	const to = () => document.querySelector('.recipients[data-name="to"]');
	const chips = () => [...to().querySelectorAll(".chip")]
		.map((el: any) => el.textContent.trim());
	await until(() => document.querySelector(".row"));
	await press("c");
	await until(() => document.querySelector(".compose"));
	await press("ch");
	await until(() => picks().length === 2);
	expect(picks()).toEqual(["Charles Wheatstone", "Charles Babbage"]);
	await press("\x0e");
	expect(document.querySelector(".suggest .pick.selected .name").textContent)
		.toBe("Charles Babbage");
	await press("\t");
	expect(to().parentElement.value).toBe(
		"Charles Babbage <babbage@example.com>, \n",
	);
	expect(chips()).toEqual(["Charles Babbage babbage@example.com"]);
	expect(picks()).toEqual([]);
	await press("ma");
	await until(() => picks().length === 1);
	await press("\x1b");
	expect(picks()).toEqual([]);
	expect(document.querySelector(".compose")).not.toBe(null);
	await press("\t");
	expect(to().parentElement.value).toBe(
		"Charles Babbage <babbage@example.com>, ma, \n",
	);
	expect(chips()).toEqual(["Charles Babbage babbage@example.com", "ma"]);
	expect(to().querySelector(".chip.bad").textContent).toBe(" ma ");
	expect(document.activeElement.dataset.name).toBe("cc");
	await press("Ada <ada@example.com>");
	await press("\r");
	const cc = () => document.querySelector('.recipients[data-name="cc"]');
	expect(cc().parentElement.value).toBe("Ada <ada@example.com>, \n");
	expect(cc().querySelector(".chip").textContent).toBe(" Ada ada@example.com ");
	await press("\x7f");
	expect(cc().querySelector(".chip.picked")).not.toBe(null);
	expect(cc().parentElement.value).toBe("Ada <ada@example.com>, \n");
	await press("\r");
	expect(cc().parentElement.value).toBe("Ada <ada@example.com>\n");
	expect(cc().querySelector(".chip")).toBe(null);
	await press("\x7f".repeat(12) + "lovelace.org>,");
	expect(cc().parentElement.value).toBe("Ada <ada@lovelace.org>, \n");
	await press("\x7f\x7f");
	expect(cc().parentElement.value).toBe("\n");
	await press("\x1b[Z");
	await press("\x7f\x7f");
	expect(chips()).toEqual(["Charles Babbage babbage@example.com"]);
	await press("ada@example.com,");
	await press("mary@example.com");
	expect(chips()).toEqual([
		"Charles Babbage babbage@example.com",
		"ada@example.com",
	]);
	await click(terminal, session.term, to().querySelector(".chip"));
	expect(to().parentElement.value).toBe(
		"ada@example.com, mary@example.com, Charles Babbage <babbage@example.com>\n",
	);
	await press("\t");
	expect(chips()).toEqual([
		"ada@example.com",
		"mary@example.com",
		"Charles Babbage babbage@example.com",
	]);
	await press("\x1b[Z");
	terminal.send("\x1b[200~\nwheatstone@example.com\n\x1b[201~");
	await until(() => chips().length === 4);
	expect(chips()).toEqual([
		"ada@example.com",
		"mary@example.com",
		"Charles Babbage babbage@example.com",
		"wheatstone@example.com",
	]);
	const bcc = () => document.querySelector('.recipients[data-name="bcc"]');
	expect(bcc()).toBe(null);
	await press("\x02");
	await until(() => document.activeElement === bcc());
	await press("mary@example.com,");
	expect(bcc().parentElement.value).toBe("mary@example.com, \n");
	expect(bcc().closest(".field").querySelector("label").textContent).toBe(
		"Bcc:",
	);
	terminal.send("\x1b");
	await until(() => !document.querySelector(".compose"));
	terminal.send("\x11");
	await session.closed;
});
