import type {ImapFlow} from "imapflow";

export const STALLED = "The server stopped answering. Reconnecting; try again.";

type Lock = Awaited<ReturnType<ImapFlow["getMailboxLock"]>>;

interface Slot {
	client: ImapFlow;
	busy: boolean;
	used: number;
}

export interface PoolOptions {
	open(): Promise<ImapFlow>;
	size?: number;
	timeout?: number;
	check?: number;
	linger?: number;
}

export interface UseOptions {
	write?: boolean;
	select?: boolean;
	timeout?: number;
}

export class Pool {
	open: () => Promise<ImapFlow>;
	size: number;
	timeout: number;
	check: number;
	linger: number;
	slots: Slot[];
	opening: number;
	waiting: Array<() => void>;
	writes: Map<string, Promise<unknown>>;
	closed: boolean;
	sweeper: ReturnType<typeof setInterval>;

	constructor({
		open,
		size = 3,
		timeout = 15_000,
		check = 240_000,
		linger = 300_000,
	}: PoolOptions) {
		this.open = open;
		this.size = size;
		this.timeout = timeout;
		this.check = check;
		this.linger = linger;
		this.slots = [];
		this.opening = 0;
		this.waiting = [];
		this.writes = new Map();
		this.closed = false;
		this.sweeper = setInterval(() => this.sweep(), 60_000);
		this.sweeper.unref?.();
	}

	get count(): number {
		return this.slots.length;
	}

	use<T>(
		path: string | null,
		work: (client: ImapFlow) => Promise<T>,
		options: UseOptions = {},
	): Promise<T> {
		if (!options.write || !path) {
			return this.run(path, work, options);
		}

		const before = this.writes.get(path) ?? Promise.resolve();
		const run = before.then(() => this.run(path, work, options));
		const settled = run.then(() => undefined, () => undefined);
		this.writes.set(path, settled);
		void settled.then(() => {
			if (this.writes.get(path) === settled) {
				this.writes.delete(path);
			}
		});
		return run;
	}

	async run<T>(path: string | null, work: (client: ImapFlow) => Promise<T>, {
		select = true,
		timeout,
	}: UseOptions): Promise<T> {
		const slot = await this.borrow(select ? path : null);
		try {
			const lock = path && select
				? await this.within(
					slot,
					slot.client.getMailboxLock(path),
					this.timeout,
					(late: Lock) => late.release(),
				)
				: null;
			try {
				return await this.within(
					slot,
					work(slot.client),
					timeout ?? this.timeout * 4,
				);
			} finally {
				lock?.release();
			}
		} finally {
			this.giveBack(slot);
		}
	}

	async borrow(path: string | null): Promise<Slot> {
		for (;;) {
			if (this.closed) {
				throw new Error("The mail connection is closed.");
			}

			const free = this.slots.filter(
				(each) => !each.busy && each.client.usable,
			);
			const slot =
				free.find(
					(each) => each.client.mailbox && each.client.mailbox.path === path,
				) ?? free[0];
			if (slot) {
				slot.busy = true;
				if (Date.now() - slot.used < this.check) {
					return slot;
				}

				const healthy = await this.within(
					slot,
					slot.client.noop(),
					this.timeout,
				).then(() => true, () => false);
				if (healthy) {
					return slot;
				}

				this.discard(slot);
				continue;
			}

			if (this.slots.length + this.opening < this.size) {
				this.opening++;
				let client: ImapFlow;
				try {
					client = await this.opened();
				} finally {
					this.opening--;
				}

				const fresh = {client, busy: true, used: Date.now()};
				this.slots.push(fresh);
				client.on("close", () => this.remove(fresh));
				return fresh;
			}

			await new Promise<void>((resolve) => this.waiting.push(resolve));
		}
	}

	async opened(): Promise<ImapFlow> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const opening = this.open();
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				void opening.then((late) => late.close(), () => undefined);
				reject(new Error(STALLED));
			}, this.timeout * 2);
		});
		try {
			const client = await Promise.race([opening, timeout]);
			if (this.closed) {
				await client.logout().catch(() => client.close());
				throw new Error("The mail connection is closed.");
			}

			return client;
		} finally {
			clearTimeout(timer);
		}
	}

	async within<T>(
		slot: Slot,
		work: Promise<T>,
		ms: number,
		late?: (value: T) => unknown,
	): Promise<T> {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let stalled = false;
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => {
				stalled = true;
				this.discard(slot);
				reject(new Error(STALLED));
			}, ms);
		});
		work.then((value) => stalled && late?.(value), () => undefined);
		try {
			return await Promise.race([work, timeout]);
		} finally {
			clearTimeout(timer);
		}
	}

	giveBack(slot: Slot): void {
		slot.busy = false;
		slot.used = Date.now();
		this.waiting.shift()?.();
	}

	remove(slot: Slot): void {
		const index = this.slots.indexOf(slot);
		if (index >= 0) {
			this.slots.splice(index, 1);
			this.waiting.shift()?.();
		}
	}

	discard(slot: Slot): void {
		this.remove(slot);
		slot.client.close();
	}

	sweep(): void {
		const now = Date.now();
		for (const slot of [...this.slots]) {
			if (!slot.busy && now - slot.used > this.linger) {
				this.remove(slot);
				void slot.client.logout().catch(() => slot.client.close());
			}
		}
	}

	drain(): void {
		for (const slot of [...this.slots]) {
			this.discard(slot);
		}
	}

	async close(): Promise<void> {
		this.closed = true;
		clearInterval(this.sweeper);
		const slots = [...this.slots];
		this.slots = [];
		for (const resolve of this.waiting.splice(0)) {
			resolve();
		}

		await Promise.all(
			slots.map((slot) =>
				slot.client.logout().catch(() => slot.client.close())),
		);
	}
}
