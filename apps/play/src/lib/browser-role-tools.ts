import { snapshotDb } from "@spellkave/world-client";
import type { LiveSession } from "@spellkave/host";
import {
	type AuthorToolContext,
	type AuthorWorkspace,
	createBrowserAuthorFacingBoundTools,
	initializeBrowserAuthorTools,
} from "@spellkave/author-tools/browser";
import { type ToolRole, toolContractsForRole } from "@spellkave/tool-contracts";
import {
	createDmExtensionTools,
	createPlayerFacingTools,
	createPlayerToolState,
	type SpellkaveToolContext,
} from "@spellkave/play-tools";
import type { OperationConnection } from "@spellkave/tool-contracts/operation";
import type { BoundTool } from "@spellkave/tool-contracts/runtime";
import type { TSchema } from "typebox";
import { createBrowserOperationHost } from "./browser-operation-host";

export type BrowserRoleTool = BoundTool<TSchema, unknown>;

/** Authorization is supplied by the product host; this composition never infers it. */
export interface BrowserRoleToolContexts {
	readonly authorizedRoles: readonly ToolRole[];
	readonly player: SpellkaveToolContext;
	readonly author?: AuthorToolContext;
	/** The world the player context is connected to. */
	readonly connection: OperationConnection;
	/** Aborts running tools when the owner closes the world. */
	readonly signal: AbortSignal;
}

export interface BrowserRoleToolSet {
	readonly authorizedRoles: readonly ToolRole[];
	readonly tools: readonly BrowserRoleTool[];
	readonly byName: ReadonlyMap<string, BrowserRoleTool>;
}

export interface LiveBrowserRoleToolArgs {
	/** The one open session (`@spellkave/host`'s `openSession`), actor client included. */
	readonly live: LiveSession;
	readonly authorizedRoles: readonly ToolRole[];
	readonly authorWorkspace?: AuthorWorkspace;
}

/** Bind each authorized role in its canonical contract order, without a browser roster copy. */
export function createBrowserRoleTools(contexts: BrowserRoleToolContexts): BrowserRoleToolSet {
	const implementations = new Map<string, BrowserRoleTool>();
	const add = (tools: readonly BrowserRoleTool[]): void => {
		for (const tool of tools) implementations.set(tool.name, tool);
	};

	const base = { host: createBrowserOperationHost(), config: {}, signal: contexts.signal };
	const session = {
		...base,
		world: { kind: "session" as const, connection: contexts.connection, client: contexts.player },
	};
	// PLAYER and DM tools observe one seat, so they share one set of cursors.
	const state = createPlayerToolState(contexts.player);
	if (contexts.authorizedRoles.includes("PLAYER"))
		add(createPlayerFacingTools(session, {}, state));
	if (contexts.authorizedRoles.includes("DM")) add(createDmExtensionTools(session, {}, state));
	if (contexts.authorizedRoles.includes("AUTHOR")) {
		if (contexts.author === undefined) {
			throw new Error("AUTHOR tools require an explicit browser author context.");
		}
		add(createBrowserAuthorFacingBoundTools(contexts.author, base));
	}

	const tools = contexts.authorizedRoles.flatMap((role) =>
		toolContractsForRole(role).flatMap((contract) => {
			const tool = implementations.get(contract.name);
			if (tool === undefined) {
				if (role === "AUTHOR") return [];
				throw new Error(`${role} contract '${contract.name}' has no browser execution body.`);
			}
			return [tool];
		}),
	);
	return {
		authorizedRoles: [...contexts.authorizedRoles],
		tools,
		byName: new Map(tools.map((tool) => [tool.name, tool])),
	};
}

/** Own the browser scratch bundle in memory; persistence remains a host policy. */
export function createMemoryAuthorWorkspace(initialToml: string | null = null): AuthorWorkspace {
	let toml = initialToml;
	return {
		readToml: () => toml,
		writeToml(nextToml) {
			toml = nextToml;
			return "browser-memory";
		},
	};
}

/** Compose every authorized role over the page's one open session — the same
 * `ActorClient` `openSession` built (with `successOnProvenance`), never a second one. */
export async function createLiveBrowserRoleTools(
	args: LiveBrowserRoleToolArgs,
): Promise<BrowserRoleToolSet> {
	const session = args.live.session;
	const player: SpellkaveToolContext = {
		db: () => snapshotDb(session),
		act: { actorId: args.live.actorId, actorClient: args.live.actorClient },
		worldEvents: {
			builder: session.worldEvents,
			replyDelivery: "events",
			estimator: session.estimator,
		},
	};

	let author: AuthorToolContext | undefined;
	if (args.authorizedRoles.includes("AUTHOR")) {
		await initializeBrowserAuthorTools();
		const applyDelta = async (toml: string): Promise<{ ok: boolean; detail?: string }> => {
			try {
				await session.conn.reducers.rApplyManifestDelta({ toml });
				return { ok: true };
			} catch (cause) {
				return { ok: false, detail: cause instanceof Error ? cause.message : String(cause) };
			}
		};
		author = {
			workspace: args.authorWorkspace ?? createMemoryAuthorWorkspace(),
			applyDelta,
		};
	}

	return createBrowserRoleTools({
		authorizedRoles: args.authorizedRoles,
		player,
		author,
		connection: { url: args.live.binding.url, db: args.live.binding.db, profile: undefined },
		signal: args.live.world.signal,
	});
}
