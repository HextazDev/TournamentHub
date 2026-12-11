export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      groups: {
        Row: {
          created_at: string | null;
          discord_channel_id: string | null;
          id: string;
          name: string;
          phase_id: string;
          updated_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          discord_channel_id?: string | null;
          id?: string;
          name: string;
          phase_id: string;
          updated_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          discord_channel_id?: string | null;
          id?: string;
          name?: string;
          phase_id?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "groups_phase_id_fkey";
            columns: ["phase_id"];
            isOneToOne: false;
            referencedRelation: "phases";
            referencedColumns: ["id"];
          },
        ];
      };
      integration_access_grants: {
        Row: {
          granted_role: string;
          organization_id: string;
          provider: string;
          reason: string;
          scope_type: string;
          synced_at: string;
          tournament_id: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          granted_role?: string;
          organization_id: string;
          provider?: string;
          reason: string;
          scope_type?: string;
          synced_at?: string;
          tournament_id?: string | null;
          user_id: string;
        };
        Update: {
          granted_role?: string;
          organization_id?: string;
          provider?: string;
          reason?: string;
          scope_type?: string;
          synced_at?: string;
          tournament_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "integration_access_grants_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "integration_access_grants_tournament_id_fkey";
            columns: ["tournament_id"];
            isOneToOne: false;
            referencedRelation: "tournaments";
            referencedColumns: ["id"];
          },
        ];
      };
      matches: {
        Row: {
          created_at: string | null;
          discord_channel_id: string | null;
          group_id: string | null;
          id: string;
          match_number: number | null;
          next_match_loser_id: string | null;
          next_match_winner_id: string | null;
          phase_id: string;
          reported_by_team_id: string | null;
          round_number: number | null;
          status: string | null;
          team1_id: string | null;
          team1_score: number | null;
          team2_id: string | null;
          team2_score: number | null;
          updated_at: string | null;
          version: number | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          discord_channel_id?: string | null;
          group_id?: string | null;
          id?: string;
          match_number?: number | null;
          next_match_loser_id?: string | null;
          next_match_winner_id?: string | null;
          phase_id: string;
          reported_by_team_id?: string | null;
          round_number?: number | null;
          status?: string | null;
          team1_id?: string | null;
          team1_score?: number | null;
          team2_id?: string | null;
          team2_score?: number | null;
          updated_at?: string | null;
          version?: number | null;
        };
        Update: {
          created_at?: string | null;
          discord_channel_id?: string | null;
          group_id?: string | null;
          id?: string;
          match_number?: number | null;
          next_match_loser_id?: string | null;
          next_match_winner_id?: string | null;
          phase_id?: string;
          reported_by_team_id?: string | null;
          round_number?: number | null;
          status?: string | null;
          team1_id?: string | null;
          team1_score?: number | null;
          team2_id?: string | null;
          team2_score?: number | null;
          updated_at?: string | null;
          version?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "matches_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_next_match_loser_id_fkey";
            columns: ["next_match_loser_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_next_match_winner_id_fkey";
            columns: ["next_match_winner_id"];
            isOneToOne: false;
            referencedRelation: "matches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_phase_id_fkey";
            columns: ["phase_id"];
            isOneToOne: false;
            referencedRelation: "phases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_reported_by_team_id_fkey";
            columns: ["reported_by_team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_team1_id_fkey";
            columns: ["team1_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "matches_team2_id_fkey";
            columns: ["team2_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      organization_integration_secrets: {
        Row: {
          encrypted_payload: string;
          integration_id: string;
          key_version: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          encrypted_payload: string;
          integration_id: string;
          key_version?: number;
          updated_at?: string;
        };
        Update: {
          encrypted_payload?: string;
          integration_id?: string;
          key_version?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "organization_integration_secrets_integration_id_fkey";
            columns: ["integration_id"];
            isOneToOne: true;
            referencedRelation: "organization_integrations";
            referencedColumns: ["id"];
          },
        ];
      };
      organization_integrations: {
        Row: {
          config: NonNullable<Json>;
          created_at: string;
          enabled: boolean;
          external_id: string | null;
          id: string;
          last_error: string | null;
          last_sync_at: string | null;
          organization_id: string;
          provider: string;
          status: string;
          type: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          config?: NonNullable<Json>;
          created_at?: string;
          enabled?: boolean;
          external_id?: string | null;
          id?: string;
          last_error?: string | null;
          last_sync_at?: string | null;
          organization_id: string;
          provider?: string;
          status?: string;
          type?: string;
          updated_at?: string;
        };
        Update: {
          config?: NonNullable<Json>;
          created_at?: string;
          enabled?: boolean;
          external_id?: string | null;
          id?: string;
          last_error?: string | null;
          last_sync_at?: string | null;
          organization_id?: string;
          provider?: string;
          status?: string;
          type?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "organization_integrations_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      organization_invites: {
        Row: {
          created_at: string;
          created_by: string;
          expires_at: string;
          id: string;
          organization_id: string;
          role: string;
          token_hash: string;
          tournament_id: string | null;
          used_at: string | null;
          used_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          expires_at: string;
          id?: string;
          organization_id: string;
          role: string;
          token_hash: string;
          tournament_id?: string | null;
          used_at?: string | null;
          used_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          expires_at?: string;
          id?: string;
          organization_id?: string;
          role?: string;
          token_hash?: string;
          tournament_id?: string | null;
          used_at?: string | null;
          used_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "organization_invites_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "organization_invites_tournament_id_fkey";
            columns: ["tournament_id"];
            isOneToOne: false;
            referencedRelation: "tournaments";
            referencedColumns: ["id"];
          },
        ];
      };
      organization_members: {
        Row: {
          created_at: string;
          organization_id: string;
          role: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          organization_id: string;
          role: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          organization_id?: string;
          role?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "organization_members_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      organizations: {
        Row: {
          created_at: string;
          icon_url: string | null;
          id: string;
          invite_url: string | null;
          language: string;
          logo_url: string | null;
          name: string;
          slug: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          icon_url?: string | null;
          id?: string;
          invite_url?: string | null;
          language?: string;
          logo_url?: string | null;
          name: string;
          slug: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          icon_url?: string | null;
          id?: string;
          invite_url?: string | null;
          language?: string;
          logo_url?: string | null;
          name?: string;
          slug?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      phase_teams: {
        Row: {
          differential: number | null;
          draws: number | null;
          forfeits: number | null;
          group_id: string | null;
          group_name: string | null;
          losses: number | null;
          phase_id: string;
          played: number | null;
          points: number | null;
          score_against: number | null;
          score_for: number | null;
          seed: number | null;
          team_id: string;
          wins: number | null;
        };
        ComputedFields: never;
        Insert: {
          differential?: number | null;
          draws?: number | null;
          forfeits?: number | null;
          group_id?: string | null;
          group_name?: string | null;
          losses?: number | null;
          phase_id: string;
          played?: number | null;
          points?: number | null;
          score_against?: number | null;
          score_for?: number | null;
          seed?: number | null;
          team_id: string;
          wins?: number | null;
        };
        Update: {
          differential?: number | null;
          draws?: number | null;
          forfeits?: number | null;
          group_id?: string | null;
          group_name?: string | null;
          losses?: number | null;
          phase_id?: string;
          played?: number | null;
          points?: number | null;
          score_against?: number | null;
          score_for?: number | null;
          seed?: number | null;
          team_id?: string;
          wins?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "phase_teams_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "groups";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "phase_teams_phase_id_fkey";
            columns: ["phase_id"];
            isOneToOne: false;
            referencedRelation: "phases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "phase_teams_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      phases: {
        Row: {
          allow_asymmetric_groups: boolean | null;
          bracket_size: number | null;
          created_at: string | null;
          discord_channel_id: string | null;
          format: Database["public"]["Enums"]["phase_type"];
          id: string;
          max_groups: number | null;
          name: string;
          phase_order: number;
          settings: Json | null;
          tournament_id: string;
          updated_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          allow_asymmetric_groups?: boolean | null;
          bracket_size?: number | null;
          created_at?: string | null;
          discord_channel_id?: string | null;
          format: Database["public"]["Enums"]["phase_type"];
          id?: string;
          max_groups?: number | null;
          name: string;
          phase_order: number;
          settings?: Json | null;
          tournament_id: string;
          updated_at?: string | null;
        };
        Update: {
          allow_asymmetric_groups?: boolean | null;
          bracket_size?: number | null;
          created_at?: string | null;
          discord_channel_id?: string | null;
          format?: Database["public"]["Enums"]["phase_type"];
          id?: string;
          max_groups?: number | null;
          name?: string;
          phase_order?: number;
          settings?: Json | null;
          tournament_id?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "phases_tournament_id_fkey";
            columns: ["tournament_id"];
            isOneToOne: false;
            referencedRelation: "tournaments";
            referencedColumns: ["id"];
          },
        ];
      };
      team_members: {
        Row: {
          created_at: string | null;
          friend_code: string;
          id: string;
          ingame_name: string;
          is_captain: boolean | null;
          team_id: string;
          user_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string | null;
          friend_code?: string;
          id?: string;
          ingame_name: string;
          is_captain?: boolean | null;
          team_id: string;
          user_id?: string | null;
        };
        Update: {
          created_at?: string | null;
          friend_code?: string;
          id?: string;
          ingame_name?: string;
          is_captain?: boolean | null;
          team_id?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "team_members_team_id_fkey";
            columns: ["team_id"];
            isOneToOne: false;
            referencedRelation: "teams";
            referencedColumns: ["id"];
          },
        ];
      };
      teams: {
        Row: {
          captain_discord_id: string;
          check_in_status: boolean | null;
          created_at: string | null;
          id: string;
          is_checked_in: boolean | null;
          name: string;
          tournament_id: string;
          updated_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          captain_discord_id: string;
          check_in_status?: boolean | null;
          created_at?: string | null;
          id?: string;
          is_checked_in?: boolean | null;
          name: string;
          tournament_id: string;
          updated_at?: string | null;
        };
        Update: {
          captain_discord_id?: string;
          check_in_status?: boolean | null;
          created_at?: string | null;
          id?: string;
          is_checked_in?: boolean | null;
          name?: string;
          tournament_id?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "teams_tournament_id_fkey";
            columns: ["tournament_id"];
            isOneToOne: false;
            referencedRelation: "tournaments";
            referencedColumns: ["id"];
          },
        ];
      };
      tournament_invite_tokens: {
        Row: {
          created_at: string;
          created_by: string;
          token_hash: string;
          tournament_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          token_hash: string;
          tournament_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          token_hash?: string;
          tournament_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tournament_invite_tokens_tournament_id_fkey";
            columns: ["tournament_id"];
            isOneToOne: true;
            referencedRelation: "tournaments";
            referencedColumns: ["id"];
          },
        ];
      };
      tournament_staff: {
        Row: {
          created_at: string;
          role: string;
          tournament_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          role: string;
          tournament_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          role?: string;
          tournament_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tournament_staff_tournament_id_fkey";
            columns: ["tournament_id"];
            isOneToOne: false;
            referencedRelation: "tournaments";
            referencedColumns: ["id"];
          },
        ];
      };
      tournaments: {
        Row: {
          automation_settings: NonNullable<Json>;
          checkin_end_at: string | null;
          checkin_message_id: string | null;
          checkin_mode: string;
          checkin_start_at: string | null;
          created_at: string | null;
          description: string | null;
          discord_config: NonNullable<Json>;
          game_type: string | null;
          id: string;
          is_public: boolean | null;
          is_registration_open: boolean | null;
          language: string;
          match_format_summary: string | null;
          name: string;
          organization_id: string;
          participation_mode: string;
          platform: string;
          player_id_label: string | null;
          player_id_required: boolean;
          player_id_type: string;
          start_at: string | null;
          start_date: string | null;
          status: Database["public"]["Enums"]["tournament_status"] | null;
          team_size: number | null;
          tie_breaker_method: string | null;
          updated_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          automation_settings?: NonNullable<Json>;
          checkin_end_at?: string | null;
          checkin_message_id?: string | null;
          checkin_mode?: string;
          checkin_start_at?: string | null;
          created_at?: string | null;
          description?: string | null;
          discord_config?: NonNullable<Json>;
          game_type?: string | null;
          id?: string;
          is_public?: boolean | null;
          is_registration_open?: boolean | null;
          language?: string;
          match_format_summary?: string | null;
          name: string;
          organization_id: string;
          participation_mode?: string;
          platform?: string;
          player_id_label?: string | null;
          player_id_required?: boolean;
          player_id_type?: string;
          start_at?: string | null;
          start_date?: string | null;
          status?: Database["public"]["Enums"]["tournament_status"] | null;
          team_size?: number | null;
          tie_breaker_method?: string | null;
          updated_at?: string | null;
        };
        Update: {
          automation_settings?: NonNullable<Json>;
          checkin_end_at?: string | null;
          checkin_message_id?: string | null;
          checkin_mode?: string;
          checkin_start_at?: string | null;
          created_at?: string | null;
          description?: string | null;
          discord_config?: NonNullable<Json>;
          game_type?: string | null;
          id?: string;
          is_public?: boolean | null;
          is_registration_open?: boolean | null;
          language?: string;
          match_format_summary?: string | null;
          name?: string;
          organization_id?: string;
          participation_mode?: string;
          platform?: string;
          player_id_label?: string | null;
          player_id_required?: boolean;
          player_id_type?: string;
          start_at?: string | null;
          start_date?: string | null;
          status?: Database["public"]["Enums"]["tournament_status"] | null;
          team_size?: number | null;
          tie_breaker_method?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "tournaments_organization_id_fkey";
            columns: ["organization_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      accept_organization_invite: {
        Args: { p_token_hash: string; p_user_id: string };
        Returns: {
          organization_id: string;
          role: string;
          slug: string;
          tournament_id: string;
        }[];
      };
      assign_team_to_match: {
        Args: { p_target_match_id: string; p_team_id: string };
        Returns: {
          assigned_slot: string;
          match_id: string;
        }[];
      };
      create_organization_with_owner: {
        Args: {
          p_invite_url: string;
          p_language: string;
          p_logo_url: string;
          p_name: string;
          p_owner_id: string;
          p_slug: string;
        };
        Returns: {
          created_at: string;
          icon_url: string | null;
          id: string;
          invite_url: string | null;
          language: string;
          logo_url: string | null;
          name: string;
          slug: string;
          updated_at: string;
        };
        SetofOptions: {
          from: "*";
          to: "organizations";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      create_team_with_members: {
        Args: {
          p_captain_discord_id: string;
          p_is_checked_in?: boolean;
          p_members?: Json;
          p_name: string;
          p_tournament_id: string;
        };
        Returns: {
          captain_discord_id: string;
          check_in_status: boolean | null;
          created_at: string | null;
          id: string;
          is_checked_in: boolean | null;
          name: string;
          tournament_id: string;
          updated_at: string | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "teams";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      is_public_tournament: { Args: { tid: string }; Returns: boolean };
      purge_absent_teams: {
        Args: { p_tournament_id: string };
        Returns: {
          purged_count: number;
          skipped_placed_count: number;
        }[];
      };
      regenerate_phase_seeding: {
        Args: { p_participants: Json; p_phase_id: string };
        Returns: undefined;
      };
      regenerate_round_robin_groups: {
        Args: { p_groups: Json; p_matches?: Json; p_phase_id: string };
        Returns: {
          group_id: string;
          group_index: number;
          group_name: string;
        }[];
      };
      replace_team_members: {
        Args: {
          p_invalidate_checkin?: boolean;
          p_members: Json;
          p_team_id: string;
          p_team_name?: string;
        };
        Returns: {
          created_at: string | null;
          friend_code: string;
          id: string;
          ingame_name: string;
          is_captain: boolean | null;
          team_id: string;
          user_id: string | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "team_members";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      slugify_identifier: { Args: { p_fallback: string; p_raw: string }; Returns: string };
      transfer_organization_ownership: {
        Args: {
          p_demote_self: boolean;
          p_from_user_id: string;
          p_organization_id: string;
          p_to_user_id: string;
        };
        Returns: undefined;
      };
    };
    Enums: {
      phase_type: "ROUND_ROBIN" | "SINGLE_ELIM" | "SWISS" | "DOUBLE_ELIM";
      tournament_status: "DRAFT" | "REGISTRATION" | "ACTIVE" | "COMPLETED" | "ARCHIVED";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      phase_type: ["ROUND_ROBIN", "SINGLE_ELIM", "SWISS", "DOUBLE_ELIM"],
      tournament_status: ["DRAFT", "REGISTRATION", "ACTIVE", "COMPLETED", "ARCHIVED"],
    },
  },
} as const;
