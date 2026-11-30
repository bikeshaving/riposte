import type {Context, Element} from "@b9g/crank";

import {
	type Attachment,
	completePath,
	formatSize,
	type PathChoice,
	readAttachment,
	safeName,
	SEND_LIMIT,
} from "./attachments.ts";
import {keyName} from "./keys.ts";

export const ATTACH_STYLE = `
	.field.attach { flex-wrap: wrap; }
	.field.attach .chip { flex: none; margin-right: 1ch; white-space: nowrap; }
	.field.attach input { min-width: 20ch; }
	.attach-note { padding: 0 1ch 0 10ch; color: #ffd700; }
	.attach-note.bad { color: #ff5f5f; }
	.suggest .pick .folder { color: #6dc5d5; }
	.suggest .pick.selected .folder { color: #000000; }
`;

export interface AttachProps {
	files: Attachment[];
	home?: string;
	onchange(files: Attachment[]): unknown;
	ondone(): unknown;
}

/** The Attach row of the editor: the files so far, and a path to add one. */
export function *Attach(
	this: Context<AttachProps>,
	props: AttachProps,
): Generator<Element> {
	// The input is empty until it has focus; then it starts in the folder the
	// last file came from.
	let folder = "~/";
	let value = "";
	let choices = null as PathChoice[] | null;
	let index = 0;
	let picked = false;
	let error = "";
	let asked = 0;

	const suggest = async () => {
		const mine = ++asked;
		const found = await completePath(value, props.home);
		if (mine === asked) {
			this.refresh(() => {
				choices = found.length ? found : null;
				index = 0;
			});
		}
	};

	const add = async (path: string) => {
		asked++;
		try {
			const file = await readAttachment(path, props.home);
			props.onchange([...props.files, file]);
			this.refresh(() => {
				folder = path.slice(0, path.lastIndexOf("/") + 1) || folder;
				value = "";
				choices = null;
				error = "";
			});
		} catch (failure) {
			this.refresh(() => {
				choices = null;
				error = failure instanceof Error ? failure.message : String(failure);
			});
		}
	};

	const take = (choice: PathChoice) => {
		if (choice.folder) {
			this.refresh(() => {
				value = choice.path;
				error = "";
			});
			void suggest();
		} else {
			void add(choice.path);
		}
	};

	// Suggestions that no longer match what is typed go at once, so Enter
	// can't take one of them before the new ones arrive.
	const oninput = (ev: Event) => {
		value = (ev.target as HTMLInputElement).value;
		error = "";
		picked = false;
		const typed = value.toLowerCase();
		const left = (choices ?? []).filter((choice) =>
			choice.path.toLowerCase().startsWith(typed));
		choices = left.length ? left : null;
		index = 0;
		void suggest();
	};

	const start = () => {
		if (!value) {
			this.refresh(() => value = folder);
		}

		void suggest();
	};

	const onkeydown = (ev: Event) => {
		const key = keyName(ev as KeyboardEvent);
		const input = ev.target as HTMLInputElement;
		if (key === "<C-t>" && !value) {
			start();
			return;
		}

		if (choices) {
			const count = choices.length;
			switch (key) {
				case "<Down>":
				case "<C-n>":
					ev.preventDefault();
					this.refresh(() => index = (index + 1) % count);
					return;
				case "<Up>":
				case "<C-p>":
					ev.preventDefault();
					this.refresh(() => index = (index - 1 + count) % count);
					return;
				case "<Tab>":
				case "<CR>":
					ev.preventDefault();
					take(choices[index]);
					return;
				case "<Esc>":
					ev.preventDefault();
					asked++;
					this.refresh(() => choices = null);
					return;
			}
		}

		if (picked) {
			if (key === "<BS>" || key === "Delete") {
				ev.preventDefault();
				props.onchange(props.files.slice(0, -1));
				this.refresh(() => picked = false);
				return;
			}

			this.refresh(() => picked = false);
		}

		if (
			key === "<BS>" &&
			props.files.length &&
			input.selectionStart === 0 &&
			input.selectionEnd === 0
		) {
			ev.preventDefault();
			this.refresh(() => picked = true);
		} else if (key === "<CR>") {
			ev.preventDefault();
			if (value.trim() && !value.endsWith("/")) {
				void add(value);
			} else {
				props.ondone();
			}
		}
	};

	const onblur = () => {
		asked++;
		this.refresh(() => {
			if (value === folder) {
				value = "";
			}

			choices = null;
			picked = false;
		});
	};

	for (props of this) {
		const total = props.files.reduce((sum, file) => sum + file.size, 0);
		yield (
			<>
				<div class="field attach">
					<label>Attach:</label>
					{props.files.map((file, i) => (
						<span
							class={picked && i === props.files.length - 1
								? "chip picked"
								: "chip"}
						>
							{" "}
							{safeName(file)}{" "}
							<span class="address">{formatSize(file.size)}</span>{" "}
						</span>
					))}
					<input
						value={value}
						spellcheck="false"
						oninput={oninput}
						onkeydown={onkeydown}
						onfocus={start}
						onblur={onblur}
					/>
				</div>
				{error && <div class="attach-note bad">{error}</div>}
				{total > SEND_LIMIT && (
					<div class="attach-note">
						{`${formatSize(total)} in all. Most mail servers refuse an email over 25 MB.`}
					</div>
				)}
				{choices && (
					<div class="suggest">
						{choices.map((choice, i) => (
							<div class={i === index ? "pick selected" : "pick"}>
								<span class={choice.folder ? "name folder" : "name"}>
									{choice.name + (choice.folder ? "/" : "")}
								</span>
							</div>
						))}
					</div>
				)}
			</>
		);
	}
}
