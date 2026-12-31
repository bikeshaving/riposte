/**
 * The settings page: keys first, set the way a game's controls screen sets
 * them, then reading preferences. The app feeds it keys and draws view().
 */

import type {Children} from "@b9g/crank";

import {styleFromColumn} from "./column.ts";
import {
	actionLabel,
	ACTIONS,
	type Clash,
	clashes,
	KEY_CONTEXTS,
	type KeyContext,
	type KeyOverrides,
	keysFor,
	markKeys,
	REQUIRED,
	RESERVED,
	setKeys,
	showKey,
	showKeys,
} from "./keys.tsx";

export const SETTINGS_STYLE = `
	.settings { display: flex; flex: 1; min-height: 0; }
	.settings-nav { flex: none; width: 22ch; border-right: 1px solid #444444; }
	.settings-nav .section { padding: 0 1ch; color: #bcbcbc; }
	.settings-nav .section.current { background-color: #303030; color: #ffffff; font-weight: bold; }
	.settings-nav.focused .section.current { background-color: #6dc5d5; color: #000000; }
	.settings-pane { flex: 1; min-width: 0; overflow: auto; }
	.setting { display: flex; padding: 0 1ch; white-space: nowrap; }
	.setting.cursor { background-color: #303030; }
	.setting .label { width: 40ch; flex: none; overflow: hidden; text-overflow: ellipsis; color: #d0d0d0; }
	.setting .slot { width: 12ch; flex: none; margin-right: 2ch; color: #6dc5d5; }
	.setting .slot.unset { color: #4e4e4e; }
	.setting.cursor .slot.chosen { background-color: #6dc5d5; color: #000000; }
	.setting.cursor .slot.capturing { background-color: #ffd75f; color: #000000; }
	.setting .changed { color: #ffaf00; }
	.setting .value { color: #6dc5d5; }
	.setting-heading { padding: 0 1ch; color: #ffaf00; font-weight: bold; }
	.setting-group { padding: 0 1ch; color: #6c6c6c; }
	.setting-note { padding: 0 1ch; color: #6c6c6c; }
	.settings-status { flex: none; padding: 0 1ch; background-color: #262626; color: #9e9e9e; white-space: pre; overflow: hidden; }
	.settings-status.asking { background-color: #318798; color: #ffffff; }
	${styleFromColumn(".settings-status", ".settings")}
`;

export interface SettingsHost {
	overrides(): KeyOverrides;
	setOverrides(overrides: KeyOverrides): void;
	plain(): boolean;
	togglePlain(): void;
	allowed(): string[];
	disallow(address: string): void;

	/** The accounts, or null where there's only the one riposte was given. */
	accounts(): Array<{id: string; label: string; current: boolean}> | null;
	switchAccount(id: string): void;

	/** Missing where no account can be added, as in the demo. */
	addAccount?(): void;
	removeAccount(id: string): void;

	/** Draws the page again, after a capture finishes on its own. */
	update(): void;
	close(): void;
}

type Row =
	{kind: "heading"; text: string} |
	{kind: "group"; text: string} |
	{kind: "note"; text: string} |
	{kind: "key"; context: KeyContext; action: string; label: string} |
	{kind: "plain"} |
	{kind: "allowed"; address: string} |
	{kind: "account"; id: string; label: string; current: boolean; n: number} |
	{kind: "add-account"};

const SECTIONS = ["Keys", "Reading", "Accounts"] as const;

/** How long a capture waits for the next key of a sequence such as `gh`. */
export const CAPTURE_WAIT = 700;

const SELECTABLE = new Set([
	"key",
	"plain",
	"allowed",
	"account",
	"add-account",
]);

interface Capture {
	keys: string[];
	timer: ReturnType<typeof setTimeout> | null;
}

interface Choice {
	context: KeyContext;
	action: string;
	keys: string[];
	key: string;
	found: Clash[];
}

export class Settings {
	host: SettingsHost;
	section: number;
	cursor: number;
	slot: number;
	capture: Capture | null;
	choice: Choice | null;
	message: string;
	resetting: boolean;
	removing: string | null;

	/** Whether the section list on the left has the keys, after Ctrl+W. */
	onNav: boolean;

	constructor(host: SettingsHost, section = 0) {
		this.host = host;
		this.section = 0;
		this.cursor = 0;
		this.slot = 0;
		this.capture = null;
		this.choice = null;
		this.message = "";
		this.resetting = false;
		this.removing = null;
		this.onNav = false;
		this.goTo(section);
	}

	rows(): Row[] {
		if (SECTIONS[this.section] === "Accounts") {
			const accounts = this.host.accounts();
			if (!accounts) {
				return [
					{kind: "heading", text: "Accounts"},
					{kind: "note", text: "None here"},
				];
			}

			return [
				{kind: "heading", text: "Accounts"},
				...accounts.map((account, i): Row => ({
					kind: "account",
					...account,
					n: i + 1,
				})),
				...this.host.addAccount ? [{kind: "add-account"} as Row] : [],
			];
		}

		if (SECTIONS[this.section] === "Reading") {
			const allowed = this.host.allowed();
			return [
				{kind: "heading", text: "Reading"},
				{kind: "plain"},
				{kind: "heading", text: "Always show images from"},
				...allowed.length
					? allowed.map((address): Row => ({kind: "allowed", address}))
					: [{kind: "note", text: "None"} as Row],
			];
		}

		const rows: Row[] = [];
		for (const {context, title} of KEY_CONTEXTS) {
			rows.push({kind: "heading", text: title});
			for (const group of ACTIONS[context]) {
				rows.push({kind: "group", text: group.title});
				for (const action of group.actions) {
					rows.push({
						kind: "key",
						context,
						action: action.name,
						label: action.label,
					});
				}
			}
		}

		return rows;
	}

	selectable(): number[] {
		return this.rows().flatMap((row, i) => SELECTABLE.has(row.kind) ? [i] : []);
	}

	current(): Row | undefined {
		return this.rows()[this.cursor];
	}

	stop(): void {
		if (this.capture?.timer) {
			clearTimeout(this.capture.timer);
		}

		this.capture = null;
	}

	feed(key: string): void {
		if (this.capture) {
			this.feedCapture(key);
			return;
		}

		if (this.choice) {
			this.feedChoice(key);
			return;
		}

		if (key === "<C-w>") {
			this.onNav = !this.onNav;
			this.message = "";
			return;
		}

		if (this.onNav) {
			this.feedNav(key);
			return;
		}

		const resetting = this.resetting;
		const removing = this.removing;
		this.resetting = false;
		this.removing = null;
		this.message = "";
		const rows = this.selectable();
		const at = Math.max(0, rows.indexOf(this.cursor));
		const row = this.current();
		switch (key) {
			case "j":
			case "<Down>":
				this.cursor = rows[Math.min(rows.length - 1, at + 1)] ?? this.cursor;
				break;
			case "k":
			case "<Up>":
				this.cursor = rows[Math.max(0, at - 1)] ?? this.cursor;
				break;
			case "<C-d>":
			case "<PageDown>":
				this.cursor = rows[Math.min(rows.length - 1, at + 10)] ?? this.cursor;
				break;
			case "<C-u>":
			case "<PageUp>":
				this.cursor = rows[Math.max(0, at - 10)] ?? this.cursor;
				break;
			case "<Home>":
				this.cursor = rows[0] ?? this.cursor;
				break;
			case "G":
			case "<End>":
				this.cursor = rows[rows.length - 1] ?? this.cursor;
				break;
			case "h":
			case "<Left>":
				this.slot = 0;
				break;
			case "l":
			case "<Right>":
				this.slot = 1;
				break;
			case "<Tab>":
				this.goTo((this.section + 1) % SECTIONS.length);
				break;
			case "1":
			case "2":
			case "3":
				this.goTo(Number(key) - 1);
				break;
			case "<CR>":
			case "<Space>":
				if (row?.kind === "key") {
					this.capture = {keys: [], timer: null};
				} else if (row?.kind === "plain") {
					this.host.togglePlain();
				} else if (row?.kind === "account") {
					this.host.switchAccount(row.id);
				} else if (row?.kind === "add-account") {
					this.host.addAccount?.();
				}

				break;
			case "x":
			case "<BS>":
			case "d":
				if (row?.kind === "key") {
					this.clear(row.context, row.action);
				} else if (row?.kind === "allowed") {
					this.host.disallow(row.address);
					const left = this.selectable();
					if (!left.includes(this.cursor)) {
						this.cursor = left[left.length - 1] ?? 0;
					}
				} else if (row?.kind === "account") {
					this.forget(row, removing === row.id);
				}

				break;
			case "r":
				if (row?.kind === "key") {
					this.host.setOverrides(
						setKeys(
							this.host.overrides(),
							row.context,
							row.action,
							keysFor(row.context, row.action),
						),
					);
				}

				break;
			case "R":
				if (resetting) {
					this.host.setOverrides({});
					this.message = "All keys reset.";
				} else {
					this.resetting = true;
					this.message = "`R` again resets all keys";
				}

				break;
			case "<Esc>":
			case "q":
				this.host.close();
				break;
		}
	}

	forget(row: {id: string; label: string}, confirmed: boolean): void {
		if ((this.host.accounts() ?? []).length < 2) {
			this.message = "The last account stays.";
		} else if (confirmed) {
			this.host.removeAccount(row.id);
			this.message = `Removed ${row.label}.`;
			const left = this.selectable();
			if (!left.includes(this.cursor)) {
				this.cursor = left[0] ?? 0;
			}
		} else {
			this.removing = row.id;
			this.message = `\`x\` again removes ${row.label}`;
		}
	}

	feedNav(key: string): void {
		switch (key) {
			case "j":
			case "<Down>":
				this.goTo(Math.min(SECTIONS.length - 1, this.section + 1));
				break;
			case "k":
			case "<Up>":
				this.goTo(Math.max(0, this.section - 1));
				break;
			case "1":
			case "2":
			case "3":
				this.goTo(Number(key) - 1);
				break;
			case "<CR>":
			case "l":
			case "<Right>":
			case "<Tab>":
				this.onNav = false;
				break;
			case "<Esc>":
			case "q":
				this.host.close();
				break;
		}
	}

	goTo(section: number): void {
		this.section = section;
		this.slot = 0;
		this.cursor = this.selectable()[0] ?? 0;
	}

	feedCapture(key: string): void {
		const capture = this.capture!;
		if (capture.timer) {
			clearTimeout(capture.timer);
		}

		if (key === "<Esc>") {
			this.stop();
			this.message = "";
			return;
		}

		if (RESERVED.has(key)) {
			this.stop();
			this.message = `${showKey(key)} can't be bound.`;
			return;
		}

		if (!capture.keys.length && /^[1-9]$/.test(key)) {
			this.stop();
			this.message = "Numbers are counts, not keys.";
			return;
		}

		capture.keys.push(key);
		capture.timer = setTimeout(() => {
			this.finishCapture();
			this.host.update();
		}, CAPTURE_WAIT);
	}

	finishCapture(): void {
		const capture = this.capture;
		const row = this.current();
		this.stop();
		if (!capture?.keys.length || row?.kind !== "key") {
			return;
		}

		const key = capture.keys.join("");
		const {context, action} = row;
		const current = keysFor(context, action, this.host.overrides());
		const keys = [...current];
		keys[Math.min(this.slot, keys.length)] = key;
		const unique = keys.filter((k, i) => keys.indexOf(k) === i);
		const found = clashes(context, this.host.overrides(), key, action);
		if (found.length) {
			this.choice = {context, action, keys: unique, key, found};
			return;
		}

		this.host.setOverrides(
			setKeys(this.host.overrides(), context, action, unique),
		);
	}

	feedChoice(key: string): void {
		const choice = this.choice!;
		const swappable = choice.found.length === 1 && choice.found[0].same;
		if (key === "<Esc>" || key === "n") {
			this.choice = null;
			return;
		}

		if (key !== "r" && !(key === "s" && swappable)) {
			return;
		}

		const {context, action} = choice;
		let overrides = setKeys(
			this.host.overrides(),
			context,
			action,
			choice.keys,
		);
		const old = keysFor(context, action, this.host.overrides())[this.slot];
		for (const clash of choice.found) {
			const theirs = keysFor(context, clash.action, overrides);
			const next = key === "s" && old !== undefined
				? theirs.map((k) => k === clash.key ? old : k)
				: theirs.filter((k) => k !== clash.key);
			if (!next.length && REQUIRED[context].includes(clash.action)) {
				this.choice = null;
				this.message = `${capitalize(actionLabel(context, clash.action))} needs a key.`;
				return;
			}

			overrides = setKeys(overrides, context, clash.action, next);
		}

		this.choice = null;
		this.host.setOverrides(overrides);
	}

	clear(context: KeyContext, action: string): void {
		const keys = keysFor(context, action, this.host.overrides());
		if (this.slot >= keys.length) {
			return;
		}

		const next = keys.filter((_, i) => i !== this.slot);
		if (!next.length && REQUIRED[context].includes(action)) {
			this.message = `${capitalize(actionLabel(context, action))} needs a key.`;
			return;
		}

		this.host.setOverrides(
			setKeys(this.host.overrides(), context, action, next),
		);
	}

	status(): {text: string; asking: boolean} {
		if (this.capture) {
			const typed = this.capture.keys.length
				? `\`${showKey(this.capture.keys.join(""))}\``
				: "a key";
			return {text: `Press ${typed}…   \`Esc\`  cancel`, asking: true};
		}

		if (this.choice) {
			const {context, key, found} = this.choice;
			const names = found
				.map((clash) =>
					clash.same
						? `${actionLabel(context, clash.action)}`
						: `\`${showKey(clash.key)}\` ${actionLabel(context, clash.action)}`)
				.join(", ");
			const what = found.length === 1 && found[0].same
				? `\`${showKey(key)}\` is ${names}`
				: `\`${showKey(key)}\` clashes with ${names}`;
			const swap = found.length === 1 && found[0].same ? "   `s`  swap" : "";
			return {
				text: `${what}   \`r\`  take it${swap}   \`Esc\`  cancel`,
				asking: true,
			};
		}

		if (this.message) {
			return {text: this.message, asking: false};
		}

		if (this.onNav) {
			return {
				text: "`j` `k`  section   `Enter` `Ctrl+W`  to its settings   `Esc`  close",
				asking: false,
			};
		}

		const row = this.current();
		if (row?.kind === "key") {
			return {
				text:
					"`Enter`  change   `h` `l`  which key   `x`  clear   `r`  default   `R`  all defaults   `Ctrl+W`  sections   `Esc`  close",
				asking: false,
			};
		}

		if (row?.kind === "account") {
			return {
				text: "`Enter`  open   `x`  remove   `Ctrl+W`  sections   `Esc`  close",
				asking: false,
			};
		}

		if (row?.kind === "allowed") {
			return {text: "`x`  remove   `Esc`  close", asking: false};
		}

		return {
			text: "`Enter`  change   `Ctrl+W`  sections   `Esc`  close",
			asking: false,
		};
	}

	view(): Children {
		const rows = this.rows();
		const overrides = this.host.overrides();
		const {text, asking} = this.status();
		return (
			<>
				<div class="settings">
					<div class={this.onNav ? "settings-nav focused" : "settings-nav"}>
						{SECTIONS.map((name, i) => (
							<div
								class={i === this.section ? "section current" : "section"}
								data-section={i}
							>
								{`${i + 1} ${name}`}
							</div>
						))}
					</div>
					<div class="settings-pane">
						{rows.map((row, i) => {
							const cursor = i === this.cursor;
							switch (row.kind) {
								case "heading":
									return <div class="setting-heading">{row.text}</div>;
								case "group":
									return <div class="setting-group">{row.text}</div>;
								case "note":
									return (
										<div class="setting-note">
											{showKeys(markKeys(row.text))}
										</div>
									);
								case "plain":
									return (
										<div class={cursor ? "setting cursor" : "setting"}>
											<span class="label">Open emails as</span>
											<span class="value">
												{this.host.plain() ? "plain text" : "HTML"}
											</span>
										</div>
									);
								case "account":
									return (
										<div class={cursor ? "setting cursor" : "setting"}>
											<span class="label">{`${row.n}  ${row.label}`}</span>
											<span class="value">{row.current ? "open now" : ""}</span>
										</div>
									);
								case "add-account":
									return (
										<div class={cursor ? "setting cursor" : "setting"}>
											<span class="label">Add an account…</span>
										</div>
									);
								case "allowed":
									return (
										<div class={cursor ? "setting cursor" : "setting"}>
											<span class="label">{row.address}</span>
										</div>
									);
								case "key": {
									const keys = keysFor(row.context, row.action, overrides);
									const changed = !!overrides[row.context]?.[row.action];
									return (
										<div
											class={cursor ? "setting cursor" : "setting"}
											data-action={row.action}
										>
											<span class="label">{row.label}</span>
											{[0, 1].map((slot) => {
												const classes = ["slot"];
												if (cursor && slot === this.slot) {
													classes.push(this.capture ? "capturing" : "chosen");
												}

												if (keys[slot] === undefined) {
													classes.push("unset");
												}

												return (
													<span class={classes.join(" ")}>
														{keys[slot] === undefined
															? "·"
															: showKey(keys[slot])}
													</span>
												);
											})}
											{changed && <span class="changed">changed</span>}
										</div>
									);
								}
							}
						})}
					</div>
				</div>
				<div class={asking ? "settings-status asking" : "settings-status"}>
					{showKeys(markKeys(text))}
				</div>
			</>
		);
	}
}

function capitalize(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}
