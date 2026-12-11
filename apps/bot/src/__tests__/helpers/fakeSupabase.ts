type Row = Record<string, unknown>;

/**
 * TST-01 (#104) : colonnes réelles du schéma SQL validées à l'écriture pour reproduire
 * le rejet PostgREST (`PGRST204`) en cas de colonne inexistante (ex: `winner_id` / `loser_id` sur `matches`).
 */
const TABLE_COLUMNS: Record<string, ReadonlySet<string>> = {
  matches: new Set([
    "id",
    "phase_id",
    "team1_id",
    "team2_id",
    "team1_score",
    "team2_score",
    "status",
    "discord_channel_id",
    "group_id",
    "next_match_winner_id",
    "next_match_loser_id",
    "reported_by_team_id",
    "round_number",
    "match_number",
    "version",
    "created_at",
    "updated_at",
  ]),
};

export type Filter =
  | { column: string; value: unknown }
  | { column: string; values: readonly unknown[] }
  | { column: string; not: unknown }
  | { column: string; ilike: string }
  | { column: string; lt: string | number };

export interface ReadLog {
  table: string;
  counting: boolean;
  filters: Filter[];
}

export interface WriteLog {
  table: string;
  op: "update" | "insert" | "upsert" | "delete";
  payload: Row | Row[];
  filters: Filter[];
  affected: number;
}

export interface QueryResult {
  data: unknown;
  error: { code: string; message: string } | null;
  count?: number;
}

/**
 * Base Supabase en mémoire : `select / eq / in / limit / single / maybeSingle / update / insert`.
 * L'update applique réellement ses filtres `eq` (comme PostgREST) : un `update().eq("status", X)` sur une ligne
 * dont le statut a changé ne modifie rien et renvoie 0 ligne. On teste ainsi l'atomicité observable.
 *
 * `staleReads` : instantané servi aux SELECT d'une table, pour simuler un clic concurrent ayant lu l'état
 * avant qu'un autre clic n'écrive (fenêtre de course entre lecture et écriture).
 */
export class FakeSupabase {
  public readonly writes: WriteLog[] = [];
  public readonly reads: ReadLog[] = [];
  public readonly rpcCalls: Array<{ fnName: string; args: Record<string, unknown> }> = [];
  public readonly staleReads: Record<string, Row[]> = {};
  public readonly tableErrors: Record<string, { code: string; message: string }> = {};
  public rpcHandler?: (fnName: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }> | { data: unknown; error: unknown };

  constructor(public readonly tables: Record<string, Row[]>) {}

  public from(table: string) {
    return new FakeQuery(this, table);
  }

  public rpc(fnName: string, args: Record<string, unknown> = {}) {
    this.rpcCalls.push({ fnName, args });
    if (this.rpcHandler) {
      return Promise.resolve(this.rpcHandler(fnName, args));
    }
    if (fnName === "assign_team_to_match") {
      const match = (this.tables.matches ?? []).find(m => m.id === args.p_target_match_id);
      if (match) {
        if (!match.team1_id) {
          match.team1_id = args.p_team_id;
          return Promise.resolve({ data: [match], error: null });
        } else if (!match.team2_id && match.team1_id !== args.p_team_id) {
          match.team2_id = args.p_team_id;
          return Promise.resolve({ data: [match], error: null });
        }
        return Promise.resolve({ data: [], error: null });
      }
      return Promise.resolve({ data: null, error: { message: "match not found", code: "404" } });
    }
    if (fnName === "replace_team_members") {
      if (this.tableErrors.team_members) {
        return Promise.resolve({ data: null, error: this.tableErrors.team_members });
      }
      const teamId = args.p_team_id;
      const team = (this.tables.teams ?? []).find((t) => t.id === teamId);
      if (!team) {
        return Promise.resolve({ data: null, error: { message: "team not found", code: "P0002" } });
      }
      const tournament = (this.tables.tournaments ?? []).find((t) => t.id === team.tournament_id);
      if (tournament && tournament.status !== "DRAFT" && tournament.status !== "REGISTRATION") {
        return Promise.resolve({ data: null, error: { message: "Tournament roster is locked", code: "P0001" } });
      }
      const members = args.p_members;
      if (!Array.isArray(members) || members.length === 0) {
        return Promise.resolve({ data: null, error: { message: "Members array must be non-empty", code: "22023" } });
      }
      const nextTeamName =
        typeof args.p_team_name === "string" && args.p_team_name.trim().length > 0 ? args.p_team_name.trim() : null;
      if (nextTeamName) {
        const collision = (this.tables.teams ?? []).some(
          (other) =>
            other.id !== teamId &&
            other.tournament_id === team.tournament_id &&
            typeof other.name === "string" &&
            other.name.toLowerCase() === nextTeamName.toLowerCase(),
        );
        if (collision) {
          return Promise.resolve({ data: null, error: { message: "duplicate key value violates unique constraint", code: "23505" } });
        }
      }
      const invalidateCheckin = args.p_invalidate_checkin === true;
      const now = new Date().toISOString();
      if (invalidateCheckin) {
        team.is_checked_in = false;
      }
      if (nextTeamName) {
        team.name = nextTeamName;
      }
      team.updated_at = now;
      this.writes.push({
        table: "teams",
        op: "update",
        payload: {
          ...(invalidateCheckin ? { is_checked_in: false } : {}),
          ...(nextTeamName ? { name: nextTeamName } : {}),
          updated_at: now,
        },
        filters: [{ column: "id", value: teamId }],
        affected: 1,
      });

      const current = this.tables.team_members ?? [];
      const kept = current.filter((m) => m.team_id !== teamId);
      const inserted: Row[] = members.map((elem) => {
        const record = elem as Record<string, unknown>;
        return {
          id: record.id ?? `m-${Math.random().toString(36).slice(2, 10)}`,
          team_id: teamId,
          user_id: typeof record.user_id === "string" && record.user_id.length > 0 ? record.user_id : null,
          ingame_name: record.ingame_name,
          friend_code: typeof record.friend_code === "string" ? record.friend_code : "",
          is_captain: Boolean(record.is_captain),
          created_at: record.created_at ?? now,
        };
      });
      this.tables.team_members = [...kept, ...inserted];
      this.writes.push({
        table: "team_members",
        op: "delete",
        payload: {},
        filters: [{ column: "team_id", value: teamId }],
        affected: current.length - kept.length,
      });
      this.writes.push({
        table: "team_members",
        op: "insert",
        payload: inserted,
        filters: [],
        affected: inserted.length,
      });
      return Promise.resolve({ data: inserted, error: null });
    }
    if (fnName === "create_team_with_members") {
      if (this.tableErrors.teams) {
        return Promise.resolve({ data: null, error: this.tableErrors.teams });
      }
      if (this.tableErrors.team_members) {
        return Promise.resolve({ data: null, error: this.tableErrors.team_members });
      }
      const tournamentId = args.p_tournament_id;
      const name = typeof args.p_name === "string" ? args.p_name.trim() : "";
      const captainDiscordId = typeof args.p_captain_discord_id === "string" ? args.p_captain_discord_id.trim() : "";
      const isCheckedIn = Boolean(args.p_is_checked_in);
      const members = args.p_members;

      if (this.tables.tournaments && !this.tables.tournaments.some((t) => t.id === tournamentId)) {
        return Promise.resolve({ data: null, error: { message: `Tournament ${String(tournamentId)} not found`, code: "P0002" } });
      }
      if (!name || !captainDiscordId || !Array.isArray(members) || members.length === 0) {
        return Promise.resolve({ data: null, error: { message: "Invalid team or members payload", code: "22023" } });
      }
      const teams = this.tables.teams ?? (this.tables.teams = []);
      if (teams.some((t) => t.tournament_id === tournamentId && t.captain_discord_id === captainDiscordId)) {
        return Promise.resolve({
          data: null,
          error: { message: 'duplicate key value violates unique constraint "unique_captain_per_tournament"', code: "23505" },
        });
      }
      if (teams.some((t) => t.tournament_id === tournamentId && t.name === name)) {
        return Promise.resolve({
          data: null,
          error: { message: 'duplicate key value violates unique constraint "unique_team_name_per_tournament"', code: "23505" },
        });
      }
      for (const elem of members) {
        const record = elem as Record<string, unknown>;
        if (typeof record.ingame_name !== "string" || record.ingame_name.length === 0) {
          return Promise.resolve({ data: null, error: { message: "null value in column ingame_name", code: "23502" } });
        }
      }
      const now = new Date().toISOString();
      const teamRow: Row = {
        id: `fake-teams-${teams.length + 1}`,
        tournament_id: tournamentId,
        name,
        captain_discord_id: captainDiscordId,
        is_checked_in: isCheckedIn,
        created_at: now,
        updated_at: now,
      };
      teams.push(teamRow);
      const teamMembers = this.tables.team_members ?? (this.tables.team_members = []);
      const insertedMembers: Row[] = members.map((elem, idx) => {
        const record = elem as Record<string, unknown>;
        return {
          id: `fake-team_members-${teamMembers.length + idx + 1}`,
          team_id: teamRow.id,
          user_id: typeof record.user_id === "string" && record.user_id.length > 0 ? record.user_id : null,
          ingame_name: record.ingame_name,
          friend_code: typeof record.friend_code === "string" ? record.friend_code : "",
          is_captain: Boolean(record.is_captain),
          created_at: now,
        };
      });
      teamMembers.push(...insertedMembers);
      return Promise.resolve({ data: [teamRow], error: null });
    }
    if (fnName === "purge_absent_teams") {
      if (this.tableErrors.teams) {
        return Promise.resolve({ data: null, error: this.tableErrors.teams });
      }
      const tournamentId = args.p_tournament_id;
      const tournament = (this.tables.tournaments ?? []).find((t) => t.id === tournamentId);
      if (this.tables.tournaments && !tournament) {
        return Promise.resolve({ data: null, error: { message: `Tournament ${String(tournamentId)} not found`, code: "P0002" } });
      }
      if (tournament && tournament.status !== "REGISTRATION") {
        return Promise.resolve({ data: [{ purged_count: 0, skipped_placed_count: 0 }], error: null });
      }
      const placedIds = new Set((this.tables.phase_teams ?? []).map((pt) => pt.team_id));
      const teams = this.tables.teams ?? (this.tables.teams = []);
      let skippedPlaced = 0;
      let purged = 0;
      const kept: Row[] = [];
      for (const team of teams) {
        if (team.tournament_id === tournamentId && team.is_checked_in !== true) {
          if (placedIds.has(team.id)) {
            skippedPlaced += 1;
            kept.push(team);
          } else {
            purged += 1;
          }
        } else {
          kept.push(team);
        }
      }
      teams.splice(0, teams.length, ...kept);
      return Promise.resolve({ data: [{ purged_count: purged, skipped_placed_count: skippedPlaced }], error: null });
    }
    if (fnName === "regenerate_round_robin_groups") {
      if (this.tableErrors.groups) {
        return Promise.resolve({ data: null, error: this.tableErrors.groups });
      }
      if (this.tableErrors.matches) {
        return Promise.resolve({ data: null, error: this.tableErrors.matches });
      }
      const phaseId = args.p_phase_id;
      const groupSpecs = args.p_groups;
      const matchSpecs = args.p_matches;
      if (!Array.isArray(groupSpecs) || groupSpecs.length === 0) {
        return Promise.resolve({ data: null, error: { message: "Groups array must be non-empty", code: "22023" } });
      }
      if (!Array.isArray(matchSpecs)) {
        return Promise.resolve({ data: null, error: { message: "Matches payload must be a JSON array", code: "22023" } });
      }
      const phaseTeams = (this.tables.phase_teams ?? []).filter((pt) => pt.phase_id === phaseId);
      const phaseTeamIds = new Set(phaseTeams.map((pt) => pt.team_id));
      if (phaseTeams.length < groupSpecs.length) {
        return Promise.resolve({
          data: null,
          error: {
            message: `Cannot create ${groupSpecs.length} groups with only ${phaseTeams.length} teams. Reduce the number of groups or add more teams.`,
            code: "P0001",
          },
        });
      }
      const seenIndexes = new Set<number>();
      for (const rawGroup of groupSpecs) {
        const g = rawGroup as Record<string, unknown>;
        const idx = Number(g.index);
        const name = typeof g.name === "string" ? g.name.trim() : "";
        const teamIds = Array.isArray(g.team_ids) ? g.team_ids : null;
        if (!Number.isInteger(idx) || idx < 1 || seenIndexes.has(idx) || !name || !teamIds) {
          return Promise.resolve({ data: null, error: { message: "Invalid group specification", code: "22023" } });
        }
        seenIndexes.add(idx);
        for (const tid of teamIds) {
          if (!phaseTeamIds.has(tid)) {
            return Promise.resolve({ data: null, error: { message: `One or more teams do not belong to phase ${String(phaseId)}`, code: "P0001" } });
          }
        }
      }
      for (const rawMatch of matchSpecs) {
        const m = rawMatch as Record<string, unknown>;
        if (!seenIndexes.has(Number(m.group_index))) {
          return Promise.resolve({ data: null, error: { message: "Match references unknown group index", code: "22023" } });
        }
        if (!phaseTeamIds.has(m.team1_id) || (m.team2_id != null && !phaseTeamIds.has(m.team2_id))) {
          return Promise.resolve({ data: null, error: { message: `Match team does not belong to phase ${String(phaseId)}`, code: "P0001" } });
        }
      }

      // All validations passed — replace atomically
      const matches = this.tables.matches ?? (this.tables.matches = []);
      matches.splice(0, matches.length, ...matches.filter((m) => m.phase_id !== phaseId));
      for (const pt of phaseTeams) {
        pt.group_id = null;
        pt.group_name = null;
      }
      const groups = this.tables.groups ?? (this.tables.groups = []);
      groups.splice(0, groups.length, ...groups.filter((g) => g.phase_id !== phaseId));

      const idByIndex = new Map<number, string>();
      const returnedGroups: Row[] = [];
      for (const rawGroup of groupSpecs) {
        const g = rawGroup as { index: number; name: string; team_ids: string[] };
        const newId = `fake-groups-${groups.length + 1}`;
        const row: Row = { id: newId, phase_id: phaseId, name: g.name.trim() };
        groups.push(row);
        idByIndex.set(g.index, newId);
        for (const tid of g.team_ids) {
          const pt = phaseTeams.find((p) => p.team_id === tid);
          if (pt) {
            pt.group_id = newId;
            pt.group_name = g.name.trim();
          }
        }
        returnedGroups.push({ group_id: newId, group_name: g.name.trim(), group_index: g.index });
      }
      for (const rawMatch of matchSpecs) {
        const m = rawMatch as Record<string, unknown>;
        matches.push({
          id: `fake-matches-${matches.length + 1}`,
          phase_id: phaseId,
          group_id: idByIndex.get(Number(m.group_index)) ?? null,
          team1_id: m.team1_id,
          team2_id: m.team2_id ?? null,
          round_number: m.round_number,
          match_number: m.match_number,
          status: m.status ?? "PENDING",
          team1_score: m.team1_score ?? 0,
          team2_score: m.team2_score ?? 0,
        });
      }
      return Promise.resolve({ data: returnedGroups, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  }

  public writesTo(table: string, op?: WriteLog["op"]): WriteLog[] {
    return this.writes.filter(w => w.table === table && (op === undefined || w.op === op));
  }
}

class FakeQuery implements PromiseLike<QueryResult> {
  private readonly filters: Filter[] = [];
  private readonly orders: Array<{ column: string; ascending: boolean }> = [];
  private selectSpec = "";
  private op: "select" | "update" | "insert" | "upsert" | "delete" = "select";
  private counting = false;
  private payload: Row | Row[] = {};
  private conflictColumns: string[] = [];
  private returning = false;
  private max: number | null = null;

  constructor(private readonly db: FakeSupabase, private readonly table: string) {}

  /** `{ count: "exact", head: true }` : renvoie `count` sans lignes. */
  public select(columns?: string, options?: { count?: "exact"; head?: boolean }) {
    if (columns) this.selectSpec = columns;
    if (this.op !== "select") this.returning = true;
    if (options?.count === "exact") this.counting = true;
    return this;
  }

  public delete() {
    this.op = "delete";
    return this;
  }

  public eq(column: string, value: unknown) {
    this.filters.push({ column, value });
    return this;
  }

  public match(record: Record<string, unknown>) {
    for (const [column, value] of Object.entries(record)) {
      this.filters.push({ column, value });
    }
    return this;
  }

  public neq(column: string, value: unknown) {
    this.filters.push({ column, not: value });
    return this;
  }

  public lt(column: string, value: string | number) {
    this.filters.push({ column, lt: value });
    return this;
  }

  /** Simule `not(column, "is", null | boolean)` (ex. `IS NOT NULL` ou `IS NOT TRUE`). */
  public not(column: string, operator: "is", value: null | boolean) {
    if (operator !== "is" || (value !== null && typeof value !== "boolean")) {
      throw new Error(`FakeSupabase: not(${operator}) non simulé`);
    }
    this.filters.push({ column, not: value });
    return this;
  }

  public in(column: string, values: readonly unknown[]) {
    this.filters.push({ column, values });
    return this;
  }

  /** Égalité insensible à la casse ; les jokers `%`/`_` sont neutralisés par l'appelant. */
  public ilike(column: string, pattern: string) {
    this.filters.push({ column, ilike: pattern });
    return this;
  }

  public order(column?: string, options?: { ascending?: boolean }) {
    if (column) {
      this.orders.push({ column, ascending: options?.ascending ?? true });
    }
    return this;
  }

  public limit(n: number) {
    this.max = n;
    return this;
  }

  public update(payload: Row) {
    this.op = "update";
    this.payload = payload;
    return this;
  }

  public insert(payload: Row | Row[]) {
    this.op = "insert";
    this.payload = payload;
    return this;
  }

  public upsert(payload: Row | Row[], options?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = payload;
    this.conflictColumns = options?.onConflict
      ? options.onConflict.split(",").map(col => col.trim()).filter(Boolean)
      : [];
    return this;
  }

  public single(): Promise<QueryResult> {
    return Promise.resolve(this.toSingle(this.execute()));
  }

  public maybeSingle(): Promise<QueryResult> {
    const res = this.execute();
    const rows = Array.isArray(res.data) ? res.data : [];
    return Promise.resolve({ data: rows[0] ?? null, error: res.error });
  }

  public then<T1 = QueryResult, T2 = never>(
    onfulfilled?: ((value: QueryResult) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }

  private findById(table: string, id: unknown): Row | null {
    if (typeof id !== "string" || !id) return null;
    const rows = this.db.tables[table];
    if (!rows) return null;
    const found = rows.find(r => r.id === id);
    return found ? { ...found } : null;
  }

  private resolveRelation(currentTable: string, currentRow: Row, segment: string): { table: string; row: Row } | null {
    const existing = currentRow[segment];
    if (existing && typeof existing === "object") {
      const candidate = Array.isArray(existing) ? existing[0] : existing;
      if (candidate && typeof candidate === "object") {
        const nextTable = segment === "team1" || segment === "team2" || segment === "teamA" || segment === "teamB" ? "teams" : segment;
        return { table: nextTable, row: candidate as Row };
      }
    }
    if ((currentTable === "teams" || currentTable === "phases") && segment === "tournaments") {
      const target = this.findById("tournaments", currentRow.tournament_id);
      return target ? { table: "tournaments", row: target } : null;
    }
    if (currentTable === "matches" && segment === "phases") {
      const target = this.findById("phases", currentRow.phase_id);
      return target ? { table: "phases", row: target } : null;
    }
    if (currentTable === "matches" && (segment === "team1" || segment === "teamA")) {
      const target = this.findById("teams", currentRow.team1_id);
      return target ? { table: "teams", row: target } : null;
    }
    if (currentTable === "matches" && (segment === "team2" || segment === "teamB")) {
      const target = this.findById("teams", currentRow.team2_id);
      return target ? { table: "teams", row: target } : null;
    }
    return null;
  }

  private resolveColumnValue(row: Row, column: string): unknown {
    if (!column.includes(".")) return row[column];
    const parts = column.split(".");
    let currentTable = this.table;
    let currentRow: Row = row;
    for (let i = 0; i < parts.length - 1; i++) {
      const segment = parts[i];
      if (!segment) return undefined;
      const next = this.resolveRelation(currentTable, currentRow, segment);
      if (!next) return undefined;
      currentTable = next.table;
      currentRow = next.row;
    }
    const leaf = parts[parts.length - 1];
    return leaf ? currentRow[leaf] : undefined;
  }

  private hydrateRow(row: Row): Row | null {
    const out: Row = { ...row };
    const spec = this.selectSpec;
    if (!spec) return out;

    if (this.table === "organization_integrations" && /\borganizations(?:!inner)?\s*\(/.test(spec)) {
      const org = out.organizations ?? this.findById("organizations", out.organization_id);
      if (spec.includes("organizations!inner") && this.db.tables.organizations !== undefined && !org) {
        return null;
      }
      if (org !== null && out.organizations === undefined) {
        out.organizations = org;
      }
    }

    if (this.table === "teams" && /\btournaments(?:!inner)?\s*\(/.test(spec)) {
      const tourney = out.tournaments ?? this.findById("tournaments", out.tournament_id);
      if (spec.includes("tournaments!inner") && this.db.tables.tournaments !== undefined && !tourney) {
        return null;
      }
      if (tourney !== null && out.tournaments === undefined) {
        out.tournaments = tourney;
      }
    }

    if (this.table === "phases" && /\btournaments(?:!inner)?\s*\(/.test(spec)) {
      const tourney = out.tournaments ?? this.findById("tournaments", out.tournament_id);
      if (spec.includes("tournaments!inner") && this.db.tables.tournaments !== undefined && !tourney) {
        return null;
      }
      if (tourney !== null && out.tournaments === undefined) {
        out.tournaments = tourney;
      }
    }

    if (this.table === "matches") {
      if (/\bteam1\s*:/.test(spec) && out.team1 === undefined) {
        out.team1 = this.findById("teams", out.team1_id);
      }
      if (/\bteam2\s*:/.test(spec) && out.team2 === undefined) {
        out.team2 = this.findById("teams", out.team2_id);
      }
      if (/\bteamA\s*:/.test(spec) && out.teamA === undefined) {
        out.teamA = this.findById("teams", out.team1_id);
      }
      if (/\bteamB\s*:/.test(spec) && out.teamB === undefined) {
        out.teamB = this.findById("teams", out.team2_id);
      }
      if (/\bphases(?:!inner)?\s*\(/.test(spec)) {
        const phase =
          typeof out.phases === "object" && out.phases !== null
            ? { ...(out.phases as Row) }
            : this.findById("phases", out.phase_id);
        if (spec.includes("phases!inner") && this.db.tables.phases !== undefined && !phase) {
          return null;
        }
        if (phase && /\btournaments(?:!inner)?\s*\(/.test(spec)) {
          const tourney = phase.tournaments ?? this.findById("tournaments", phase.tournament_id);
          if (spec.includes("tournaments!inner") && this.db.tables.tournaments !== undefined && !tourney) {
            return null;
          }
          if (tourney !== null && phase.tournaments === undefined) {
            phase.tournaments = tourney;
          }
        }
        if (phase !== null) {
          out.phases = phase;
        }
      }
    }

    return out;
  }

  private sortRows(rows: Row[]): Row[] {
    if (this.orders.length === 0) return rows;
    return [...rows].sort((a, b) => {
      for (const { column, ascending } of this.orders) {
        const av = this.resolveColumnValue(a, column);
        const bv = this.resolveColumnValue(b, column);
        if (av === bv) continue;
        if (av == null && bv == null) continue;
        if (av == null) return ascending ? 1 : -1;
        if (bv == null) return ascending ? -1 : 1;
        let cmp = 0;
        if (typeof av === "number" && typeof bv === "number") {
          cmp = av - bv;
        } else {
          cmp = String(av).localeCompare(String(bv));
        }
        if (cmp !== 0) return ascending ? cmp : -cmp;
      }
      return 0;
    });
  }

  private matches(row: Row): boolean {
    return this.filters.every(f => {
      const value = this.resolveColumnValue(row, f.column);
      if ("values" in f) return f.values.includes(value);
      if ("ilike" in f) {
        if (typeof value !== "string") return false;
        // PostgREST convertit tout `*` en `%` dans `ilike` (REG-10).
        const regexPattern = f.ilike
          .replace(/\*/g, "%")
          .replace(/\\([%_\\])/g, (_, ch: string) => `\u0000${ch}`)
          .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
          .replace(/%/g, ".*")
          .replace(/_/g, ".")
          .replace(/\u0000(.)/g, (_, ch: string) => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
        return new RegExp(`^${regexPattern}$`, "i").test(value);
      }
      if ("lt" in f) {
        if (typeof value === "string" && typeof f.lt === "string") return value < f.lt;
        if (typeof value === "number" && typeof f.lt === "number") return value < f.lt;
        return false;
      }
      if ("not" in f) return f.not === null ? value != null : value !== f.not;
      return value === f.value;
    });
  }

  private toSingle(res: QueryResult): QueryResult {
    const rows = Array.isArray(res.data) ? res.data : [];
    if (res.error) return res;
    if (rows.length !== 1) return { data: null, error: { code: "PGRST116", message: "no rows" } };
    return { data: rows[0], error: null };
  }

  private findUnknownColumn(payload: Row | Row[]): string | null {
    const allowed = TABLE_COLUMNS[this.table];
    if (!allowed) return null;
    const rows = Array.isArray(payload) ? payload : [payload];
    for (const row of rows) {
      for (const col of Object.keys(row)) {
        if (!allowed.has(col)) return col;
      }
    }
    return null;
  }

  private execute(): QueryResult {
    if (this.db.tableErrors[this.table]) {
      return { data: null, error: this.db.tableErrors[this.table]! };
    }
    const rows = this.db.tables[this.table] ?? (this.db.tables[this.table] = []);

    if (this.op === "insert" || this.op === "upsert") {
      const unknownCol = this.findUnknownColumn(this.payload);
      if (unknownCol) {
        return {
          data: null,
          error: {
            code: "PGRST204",
            message: `Could not find the '${unknownCol}' column of '${this.table}' in the schema cache`,
          },
        };
      }
      const list = Array.isArray(this.payload) ? this.payload : [this.payload];
      const written: Row[] = [];
      for (const [idx, item] of list.entries()) {
        const existingIndex =
          this.op === "upsert" && this.conflictColumns.length > 0
            ? rows.findIndex(r => this.conflictColumns.every(col => (r[col] ?? null) === (item[col] ?? null)))
            : -1;
        if (existingIndex >= 0) {
          rows[existingIndex] = { ...rows[existingIndex], ...item };
          written.push({ ...rows[existingIndex] });
        } else {
          const inserted = { id: (item.id as string) || `fake-${this.table}-${rows.length + idx + 1}`, ...item };
          rows.push(inserted);
          written.push({ ...inserted });
        }
      }
      this.db.writes.push({ table: this.table, op: this.op, payload: this.payload, filters: [], affected: list.length });
      return { data: this.returning ? written : null, error: null };
    }

    if (this.op === "delete") {
      const removed = rows.filter(r => this.matches(r));
      const kept = rows.filter(r => !this.matches(r));
      const affected = removed.length;
      rows.splice(0, rows.length, ...kept);
      if (this.table === "organizations" && removed.length > 0) {
        const removedIds = new Set(removed.map(r => r.id));
        for (const childTable of [
          "organization_integrations",
          "organization_members",
          "integration_access_grants",
          "organization_invites",
          "tournaments",
        ]) {
          const childRows = this.db.tables[childTable];
          if (childRows) {
            const keptChildren = childRows.filter(c => !removedIds.has(c.organization_id));
            childRows.splice(0, childRows.length, ...keptChildren);
          }
        }
      }
      this.db.writes.push({ table: this.table, op: "delete", payload: {}, filters: [...this.filters], affected });
      return { data: null, error: null };
    }

    if (this.op === "update") {
      const unknownCol = this.findUnknownColumn(this.payload);
      if (unknownCol) {
        return {
          data: null,
          error: {
            code: "PGRST204",
            message: `Could not find the '${unknownCol}' column of '${this.table}' in the schema cache`,
          },
        };
      }
      const hit = rows.filter(r => this.matches(r));
      const update = Array.isArray(this.payload) ? {} : this.payload;
      hit.forEach(r => Object.assign(r, update));
      this.db.writes.push({ table: this.table, op: "update", payload: this.payload, filters: [...this.filters], affected: hit.length });
      return { data: this.returning ? hit.map(r => ({ ...r })) : null, error: null };
    }

    const source = this.db.staleReads[this.table] ?? rows;
    const matched = source.filter(r => this.matches(r));
    const hydrated: Row[] = [];
    for (const row of matched) {
      const next = this.hydrateRow(row);
      if (next !== null) hydrated.push(next);
    }
    const found = this.sortRows(hydrated);
    this.db.reads.push({ table: this.table, counting: this.counting, filters: [...this.filters] });
    if (this.counting) return { data: null, error: null, count: found.length };
    return { data: this.max === null ? found : found.slice(0, this.max), error: null };
  }
}
