import { HostClientError } from "../client/types.js";

function prefixAgent(prefix, agent) {
    if (!prefix)
        return agent;
    return {
        ...agent,
        id: prefix + agent.id,
        ...(agent.memberIds ? { memberIds: agent.memberIds.map((id) => prefix + id) } : {}),
        ...(agent.members ? { members: agent.members.map((member) => ({ ...member, id: prefix + member.id })) } : {}),
    };
}

function prefixTurns(prefix, turns) {
    if (!prefix)
        return turns;
    return turns.map((turn) => (turn.speakerId ? { ...turn, speakerId: prefix + turn.speakerId } : turn));
}

function stripTurns(prefix, turns) {
    if (!prefix)
        return turns;
    return turns.map((turn) => (turn.speakerId?.startsWith(prefix)
        ? { ...turn, speakerId: turn.speakerId.slice(prefix.length) }
        : turn));
}

/**
 * One roster over several providers. Default-provider agent ids pass through
 * unchanged; other providers' ids become `<providerId>:<id>`, routed via the last roster.
 */
export class CompositeHostClient {
    source = "composite";
    rosterCacheKey;
    #members;
    #defaultId;
    /** Composite id -> { member, localId } from listAgents; kept across lists so a briefly failing provider still routes. */
    #routes = new Map();
    /** @param {{ id: string, client: import("./index.js").HostClient }[]} members */
    constructor(members, defaultId) {
        // Default first so listAgents keeps its rows and skips colliding secondary rows.
        this.#members = members
            .map((member) => ({ ...member, prefix: member.id === defaultId ? "" : `${member.id}:` }))
            .sort((a, b) => Number(Boolean(a.prefix)) - Number(Boolean(b.prefix)));
        this.#defaultId = defaultId;
        const base = members.find((member) => member.id === defaultId)?.client.rosterCacheKey;
        // Own cache file per provider set so the default-only cache is never mixed.
        if (base)
            this.rosterCacheKey = [base, ...this.#members.filter((member) => member.prefix).map((member) => member.id)].join("-");
    }
    #route(agentId) {
        const known = this.#routes.get(agentId);
        if (known)
            return known;
        // Not listed yet (e.g. opened from the roster cache): route by a secondary prefix, else default.
        const member = this.#members.find((row) => row.prefix && agentId.startsWith(row.prefix))
            ?? this.#members.find((row) => !row.prefix);
        if (!member)
            throw new HostClientError("unknown", `No provider for agent "${agentId}".`);
        return { member, localId: agentId.slice(member.prefix.length) };
    }
    async listAgents() {
        const lists = await Promise.all(this.#members.map(async (member) => {
            try {
                return { member, agents: await member.client.listAgents() };
            }
            catch (err) {
                if (member.id === this.#defaultId)
                    throw err;
                return { member, agents: [] }; // A failing secondary provider only hides its own bots.
            }
        }));
        const routes = new Map();
        const rows = [];
        for (const { member, agents } of lists) {
            for (const agent of agents) {
                const row = prefixAgent(member.prefix, agent);
                if (routes.has(row.id))
                    continue;
                routes.set(row.id, { member, localId: agent.id });
                rows.push(row);
            }
        }
        for (const [id, route] of routes)
            this.#routes.set(id, route);
        return rows;
    }
    async getTranscript(agentId, limit, options) {
        const { member, localId } = this.#route(agentId);
        return prefixTurns(member.prefix, await member.client.getTranscript(localId, limit, options));
    }
    async hydrateTranscript(agentId, turns) {
        const { member, localId } = this.#route(agentId);
        return prefixTurns(member.prefix, await member.client.hydrateTranscript(localId, stripTurns(member.prefix, turns)));
    }
    async sendPrompt(input) {
        const { member, localId } = this.#route(input.agentId);
        return member.client.sendPrompt({ ...input, agentId: localId });
    }
    async interrupt(agentId) {
        const { member, localId } = this.#route(agentId);
        return member.client.interrupt(localId);
    }
}

/**
 * Open the default provider first (its failure is thrown as before), then the
 * others with `options.defaultClient`; a failing other is dropped.
 */
export async function openComposite(providers, defaultId, options) {
    const main = providers.find((provider) => provider.id === defaultId);
    const defaultClient = main ? await main.open(options) : undefined;
    const others = providers.filter((provider) => provider !== main);
    const results = await Promise.allSettled(others.map((provider) => provider.open({ ...options, defaultClient })));
    const opened = defaultClient ? [{ id: defaultId, client: defaultClient }] : [];
    for (const [index, result] of results.entries()) {
        if (result.status === "fulfilled")
            opened.push({ id: others[index].id, client: result.value });
    }
    if (opened.length === 0)
        throw results[0].reason;
    // Default alone is returned unwrapped so ids and behavior match a single-provider build.
    if (opened.length === 1 && defaultClient)
        return defaultClient;
    return new CompositeHostClient(opened, defaultId);
}
