/** Équipe proposée au placement (ligne `teams`). */
export interface PlacementTeam {
  id: string;
  name: string;
  created_at: string | null;
}

/** Affectation existante (`phase_teams` jointe à son équipe) ; seed négatif = départ en loser bracket. */
export interface PlacementPhaseTeam {
  team_id: string;
  seed: number;
  teams: PlacementTeam | null;
}

/** Emplacements de la phase : index + 1 = numéro de seed. */
export type PlacementSeeds = ReadonlyArray<PlacementTeam | null>;

export interface SlotActions {
  onAdd: (seed: number) => void;
  onRemove: (seed: number) => void;
}
