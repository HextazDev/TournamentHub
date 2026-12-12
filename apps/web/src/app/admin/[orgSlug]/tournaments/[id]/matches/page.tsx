import { notFound } from "next/navigation";
import { sortUpcomingMatches } from "@/lib/matchLists";
import type { MatchWithTeams } from "@/types/tournament";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { getManagedTournament } from "@/lib/viewer";
import { MatchesOverviewClient } from "./MatchesOverviewClient";

export default async function MatchesOverviewPage({
  params
}: {
  params: Promise<{ orgSlug: string; id: string }>;
}) {
  const { orgSlug: guildId, id: tournamentId } = await params;
  const tournament = await getManagedTournament(guildId, tournamentId);
  if (!tournament) notFound();

  // Fetch all matches for the tournament, joined with phase and teams
  const { data: matches, error } = await supabaseAdmin
    .from("matches")
    .select("*, phase:phases!inner(name, tournament_id, phase_order, format), team1:teams!team1_id(name), team2:teams!team2_id(name)")
    .eq("phase.tournament_id", tournamentId)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Error fetching all matches:", error);
  }

  // Ordre de jeu : phase, ronde, puis numéro de match.
  const sortedMatches = sortUpcomingMatches<MatchWithTeams>(matches ?? []);

  return <MatchesOverviewClient allMatches={sortedMatches} />;
}
