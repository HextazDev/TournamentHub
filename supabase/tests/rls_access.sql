-- Vérifie les invariants SEC-07 / SEC-10 / SEC-12 / SEC-20 / SEC-24 / SEC-27 / SEC-28 / SEC-29
-- sur une base où toutes les migrations sont appliquées.
-- Usage : make db-test-rls (base jetable, ON_ERROR_STOP) ; toute violation lève une exception.
-- Les assertions ne portent que sur les fixtures et tout est annulé (ROLLBACK) : le script peut viser une base existante.
BEGIN;

INSERT INTO organizations (id, slug, name, language) VALUES
  ('00000000-0000-0000-0000-000000000011', 'org-public', 'Public Org', 'fr'),
  ('00000000-0000-0000-0000-000000000022', 'org-private', 'Private Org', 'en');

INSERT INTO organization_members (organization_id, user_id, role) VALUES
  ('00000000-0000-0000-0000-000000000011', 'owner-1', 'ORG_OWNER'),
  ('00000000-0000-0000-0000-000000000022', 'owner-2', 'ORG_OWNER');

INSERT INTO organization_integrations (id, organization_id, provider, external_id, enabled, status) VALUES
  ('00000000-0000-0000-0000-000000000311', '00000000-0000-0000-0000-000000000011', 'DISCORD', 'g-public', TRUE, 'CONNECTED'),
  ('00000000-0000-0000-0000-000000000322', '00000000-0000-0000-0000-000000000022', 'DISCORD', 'g-private', TRUE, 'CONNECTED');

INSERT INTO organization_integration_secrets (integration_id, encrypted_payload) VALUES
  ('00000000-0000-0000-0000-000000000311', 'v1:iv:tag:ciphertext');

INSERT INTO tournaments (id, organization_id, name, is_public) VALUES
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-000000000011', 'Public', TRUE),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-000000000022', 'Private', FALSE);

INSERT INTO phases (id, tournament_id, name, phase_order, format) VALUES
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000000a1', 'P', 1, 'SINGLE_ELIM'),
  ('00000000-0000-0000-0000-0000000001b2', '00000000-0000-0000-0000-0000000000b2', 'P', 1, 'SINGLE_ELIM');

INSERT INTO teams (id, tournament_id, name, captain_discord_id) VALUES
  ('00000000-0000-0000-0000-0000000002a1', '00000000-0000-0000-0000-0000000000a1', 'A', '1'),
  ('00000000-0000-0000-0000-0000000002b2', '00000000-0000-0000-0000-0000000000b2', 'B', '2');

INSERT INTO team_members (team_id, ingame_name, friend_code) VALUES
  ('00000000-0000-0000-0000-0000000002a1', 'a', 'SW-0000-0000-0001');

INSERT INTO matches (phase_id, team1_id) VALUES
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000002a1'),
  ('00000000-0000-0000-0000-0000000001b2', '00000000-0000-0000-0000-0000000002b2');

INSERT INTO integration_access_grants (organization_id, provider, user_id, scope_type, granted_role, reason) VALUES
  ('00000000-0000-0000-0000-000000000011', 'DISCORD', '1', 'ORGANIZATION', 'ORG_TO', 'TO_ROLE');

-- SEC-24 : le motif TOURNAMENT_TO_ROLE est accepté pour service_role sur un grant de portée TOURNAMENT.
INSERT INTO integration_access_grants (organization_id, provider, user_id, scope_type, tournament_id, granted_role, reason) VALUES
  ('00000000-0000-0000-0000-000000000011', 'DISCORD', '2', 'TOURNAMENT', '00000000-0000-0000-0000-0000000000a1', 'TOURNAMENT_TO', 'TOURNAMENT_TO_ROLE');

DO $$
BEGIN
  INSERT INTO integration_access_grants (organization_id, provider, user_id, scope_type, granted_role, reason) VALUES
    ('00000000-0000-0000-0000-000000000011', 'DISCORD', '3', 'ORGANIZATION', 'ORG_TO', 'UNKNOWN_REASON');
  RAISE EXCEPTION 'SEC-24: motif integration_access_grants inconnu accepté';
EXCEPTION WHEN check_violation THEN NULL;
END $$;

-- SEC-29 : un même guild_id Discord ne peut pas être rattaché à deux organisations.
DO $$
BEGIN
  INSERT INTO organization_integrations (organization_id, provider, external_id, enabled) VALUES
    ('00000000-0000-0000-0000-000000000022', 'DISCORD', 'g-public', TRUE);
  RAISE EXCEPTION 'SEC-29: même external_id Discord accepté sur deux organisations';
EXCEPTION WHEN unique_violation THEN NULL;
END $$;

-- SEC-27 : impossible de supprimer ou rétrograder le dernier ORG_OWNER d'une organisation active.
DO $$
DECLARE
  v_caught boolean := false;
BEGIN
  BEGIN
    DELETE FROM organization_members
    WHERE organization_id = '00000000-0000-0000-0000-000000000011' AND user_id = 'owner-1';
  EXCEPTION WHEN SQLSTATE 'HT002' THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'SEC-27: suppression du dernier ORG_OWNER acceptée';
  END IF;
END $$;

DO $$
DECLARE
  v_caught boolean := false;
BEGIN
  BEGIN
    UPDATE organization_members
    SET role = 'ORG_ADMIN'
    WHERE organization_id = '00000000-0000-0000-0000-000000000011' AND user_id = 'owner-1';
  EXCEPTION WHEN SQLSTATE 'HT002' THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'SEC-27: rétrogradation du dernier ORG_OWNER acceptée';
  END IF;
END $$;

SET LOCAL ROLE anon;

DO $$
BEGIN
  -- SEC-10 : seules les données des tournois publics et le profil public d'organisation sont lisibles.
  IF (SELECT count(*) FROM tournaments WHERE organization_id IN ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000022')) <> 1 THEN
    RAISE EXCEPTION 'SEC-10: tournoi privé lisible';
  END IF;
  IF (SELECT count(*) FROM phases WHERE id::text LIKE '00000000-0000-0000-0000-0000000001%') <> 1 THEN RAISE EXCEPTION 'SEC-10: phase privée lisible'; END IF;
  IF (SELECT count(*) FROM teams WHERE id::text LIKE '00000000-0000-0000-0000-0000000002%') <> 1 THEN RAISE EXCEPTION 'SEC-10: équipe privée lisible'; END IF;
  IF (SELECT count(*) FROM matches WHERE phase_id::text LIKE '00000000-0000-0000-0000-0000000001%') <> 1 THEN RAISE EXCEPTION 'SEC-10: match privé lisible'; END IF;
  IF (SELECT count(*) FROM organizations WHERE slug = 'org-public') <> 1 THEN RAISE EXCEPTION 'profil organisation illisible'; END IF;
END $$;

-- SEC-10 / SEC-28 : codes ami, membres d'organisation, grants et secrets d'intégration jamais lisibles via les clés publiques.
DO $$
BEGIN
  PERFORM 1 FROM team_members;
  RAISE EXCEPTION 'SEC-10: team_members lisible';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
BEGIN
  PERFORM 1 FROM organization_members;
  RAISE EXCEPTION 'SEC-10: organization_members lisible';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
BEGIN
  PERFORM 1 FROM integration_access_grants;
  RAISE EXCEPTION 'SEC-10: integration_access_grants lisible';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
BEGIN
  PERFORM 1 FROM organization_integration_secrets;
  RAISE EXCEPTION 'SEC-28: organization_integration_secrets lisible';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;

-- SEC-07 / SEC-12 : aucune écriture ni RPC via les clés publiques.
DO $$
BEGIN
  INSERT INTO tournaments (organization_id, name) VALUES ('00000000-0000-0000-0000-000000000011', 'x');
  RAISE EXCEPTION 'SEC-12: insertion de tournoi autorisée';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
BEGIN
  UPDATE organizations SET name = 'Hacked' WHERE slug = 'org-public';
  RAISE EXCEPTION 'SEC-12: modification de organizations autorisée';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
BEGIN
  INSERT INTO organizations (slug, name) VALUES ('org-new', 'New Org');
  RAISE EXCEPTION 'SEC-12: insertion de organizations autorisée';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
BEGIN
  INSERT INTO organization_members (organization_id, user_id, role) VALUES ('00000000-0000-0000-0000-000000000011', '9', 'ORG_OWNER');
  RAISE EXCEPTION 'SEC-12: insertion dans organization_members autorisée';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;
DO $$
BEGIN
  PERFORM regenerate_phase_seeding('00000000-0000-0000-0000-0000000001a1', '[]'::jsonb);
  RAISE EXCEPTION 'SEC-12: RPC regenerate_phase_seeding exécutable';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;

RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF (SELECT count(*) FROM tournaments WHERE organization_id IN ('00000000-0000-0000-0000-000000000011', '00000000-0000-0000-0000-000000000022')) <> 1 THEN
    RAISE EXCEPTION 'SEC-10: tournoi privé lisible (authenticated)';
  END IF;
  UPDATE matches SET team1_score = 5 WHERE phase_id = '00000000-0000-0000-0000-0000000001a1';
  RAISE EXCEPTION 'SEC-12: modification de match autorisée (authenticated)';
EXCEPTION WHEN insufficient_privilege THEN NULL;
END $$;

RESET ROLE;
-- I18N-05 / SEC-08 (#102) : lien de contact public https:// autorisé (Discord ou autre), schémas dangereux refusés.
DO $$
BEGIN
  UPDATE organizations SET invite_url = 'https://community.example.org/contact?ref=hub' WHERE slug = 'org-public';
  UPDATE organizations SET invite_url = 'https://discord.gg/valid-invite-123' WHERE slug = 'org-public';
  UPDATE organizations SET invite_url = NULL WHERE slug = 'org-public';
END $$;
DO $$
BEGIN
  UPDATE organizations SET invite_url = 'http://example.org/insecure' WHERE slug = 'org-public';
  RAISE EXCEPTION 'SEC-08: invite_url http:// acceptée';
EXCEPTION WHEN check_violation THEN NULL;
END $$;
DO $$
BEGIN
  UPDATE organizations SET invite_url = 'javascript:alert(1)' WHERE slug = 'org-public';
  RAISE EXCEPTION 'SEC-08: invite_url javascript: acceptée';
EXCEPTION WHEN check_violation THEN NULL;
END $$;
DO $$
BEGIN
  UPDATE organizations SET invite_url = 'https://user:pass@example.org/contact' WHERE slug = 'org-public';
  RAISE EXCEPTION 'SEC-08: invite_url avec credentials acceptée';
EXCEPTION WHEN check_violation THEN NULL;
END $$;
DO $$
BEGIN
  UPDATE tournaments SET language = 'de' WHERE id = '00000000-0000-0000-0000-0000000000a1';
  RAISE EXCEPTION 'I18N-05: langue invalide acceptée';
EXCEPTION WHEN check_violation THEN NULL;
END $$;

-- SEC-20 / #85 : intégrité des équipes par tournoi dans phase_teams et regenerate_phase_seeding
INSERT INTO phase_teams (phase_id, team_id, seed) VALUES
  ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000002a1', 1);

-- 1. Le trigger trg_phase_teams_tournament_integrity bloque l'insertion directe d'une équipe étrangère
DO $$
DECLARE
  v_caught boolean := false;
BEGIN
  BEGIN
    INSERT INTO phase_teams (phase_id, team_id, seed) VALUES
      ('00000000-0000-0000-0000-0000000001a1', '00000000-0000-0000-0000-0000000002b2', 2);
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'SEC-20: insertion directe phase_teams équipe étrangère acceptée';
  END IF;
END $$;

-- 2. regenerate_phase_seeding avec une équipe étrangère lève une exception et n'efface rien
DO $$
DECLARE
  v_caught boolean := false;
BEGIN
  BEGIN
    PERFORM regenerate_phase_seeding(
      '00000000-0000-0000-0000-0000000001a1',
      '[{"team_id":"00000000-0000-0000-0000-0000000002b2","seed":1}]'::jsonb
    );
  EXCEPTION WHEN raise_exception THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN
    RAISE EXCEPTION 'SEC-20: regenerate_phase_seeding avec équipe étrangère accepté';
  END IF;
END $$;

DO $$
BEGIN
  IF (SELECT count(*) FROM phase_teams WHERE phase_id = '00000000-0000-0000-0000-0000000001a1') <> 1 THEN
    RAISE EXCEPTION 'SEC-20: phase_teams a été altérée malgré l''exception';
  END IF;
  IF (SELECT count(*) FROM matches WHERE phase_id = '00000000-0000-0000-0000-0000000001a1') <> 1 THEN
    RAISE EXCEPTION 'SEC-20: matches a été altéré malgré l''exception';
  END IF;
END $$;

-- 3. regenerate_phase_seeding avec une équipe valide du tournoi réussit
DO $$
BEGIN
  PERFORM regenerate_phase_seeding(
    '00000000-0000-0000-0000-0000000001a1',
    '[{"team_id":"00000000-0000-0000-0000-0000000002a1","seed":2}]'::jsonb
  );
  IF (SELECT count(*) FROM phase_teams WHERE phase_id = '00000000-0000-0000-0000-0000000001a1' AND seed = 2) <> 1 THEN
    RAISE EXCEPTION 'SEC-20: regenerate_phase_seeding légitime échoué';
  END IF;
END $$;

-- ====================================================================
-- Audit PR #100 : invariants réels (quota, grants, invitations, tables fermées)
-- ====================================================================

-- SYNC-01 : l'upsert du registre Discord vise une contrainte réelle, y compris sans tournoi (NULL).
DO $$
DECLARE v_org UUID;
BEGIN
  INSERT INTO organizations (slug, name) VALUES ('rls-audit-sync', 'Sync') RETURNING id INTO v_org;
  FOR i IN 1..2 LOOP
    INSERT INTO integration_access_grants (organization_id, provider, user_id, scope_type, tournament_id, granted_role, reason)
    VALUES (v_org, 'DISCORD', 'u-sync', 'ORGANIZATION', NULL, 'ORG_ADMIN', 'ADMINISTRATOR')
    ON CONFLICT (organization_id, provider, user_id, scope_type, tournament_id) DO UPDATE SET synced_at = NOW();
  END LOOP;
  IF (SELECT count(*) FROM integration_access_grants WHERE organization_id = v_org) <> 1 THEN
    RAISE EXCEPTION 'SYNC-01: le grant d''organisation a été dupliqué';
  END IF;
END $$;

-- SEC-06 : création atomique et quota de 5 organisations (code HT001), sans organisation orpheline.
DO $$
DECLARE v_failed BOOLEAN := FALSE;
BEGIN
  FOR i IN 1..5 LOOP
    PERFORM create_organization_with_owner('rls-quota-' || i, 'Q', 'fr', NULL, NULL, 'u-quota');
  END LOOP;
  BEGIN
    PERFORM create_organization_with_owner('rls-quota-6', 'Q', 'fr', NULL, NULL, 'u-quota');
  EXCEPTION WHEN SQLSTATE 'HT001' THEN
    v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'SEC-06: 6e organisation acceptée'; END IF;
  IF EXISTS (SELECT 1 FROM organizations WHERE slug = 'rls-quota-6') THEN
    RAISE EXCEPTION 'SEC-06: organisation sans propriétaire persistée';
  END IF;
END $$;

-- CLN-01 : slug réservé refusé par la base.
DO $$
BEGIN
  INSERT INTO organizations (slug, name) VALUES ('admin', 'Réservé');
  RAISE EXCEPTION 'CLN-01: slug réservé accepté';
EXCEPTION WHEN check_violation THEN NULL;
END $$;

-- Transfert : refuse un non-admin (HT004) ; garde toujours un propriétaire.
DO $$
DECLARE v_org UUID; v_failed BOOLEAN := FALSE;
BEGIN
  v_org := (create_organization_with_owner('rls-transfer', 'T', 'fr', NULL, NULL, 'u-t-owner')).id;
  INSERT INTO organization_members (organization_id, user_id, role) VALUES (v_org, 'u-t-admin', 'ORG_ADMIN');
  BEGIN
    PERFORM transfer_organization_ownership(v_org, 'u-t-owner', 'u-absent', TRUE);
  EXCEPTION WHEN SQLSTATE 'HT004' THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'transfert accepté vers un non-admin'; END IF;
  PERFORM transfer_organization_ownership(v_org, 'u-t-owner', 'u-t-admin', TRUE);
  IF (SELECT role FROM organization_members WHERE organization_id = v_org AND user_id = 'u-t-admin') <> 'ORG_OWNER'
     OR (SELECT role FROM organization_members WHERE organization_id = v_org AND user_id = 'u-t-owner') <> 'ORG_ADMIN' THEN
    RAISE EXCEPTION 'transfert de propriété incorrect';
  END IF;
END $$;

-- Invitation : usage unique, jamais de rétrogradation d'un membre existant.
DO $$
DECLARE v_org UUID; v_failed BOOLEAN := FALSE;
BEGIN
  v_org := (create_organization_with_owner('rls-invite', 'I', 'fr', NULL, NULL, 'u-i-owner')).id;
  INSERT INTO organization_invites (organization_id, token_hash, role, created_by, expires_at)
  VALUES (v_org, 'hash-1', 'ORG_TO', 'u-i-owner', NOW() + INTERVAL '1 hour'),
         (v_org, 'hash-2', 'MEMBER', 'u-i-owner', NOW() + INTERVAL '1 hour'),
         (v_org, 'hash-expired', 'MEMBER', 'u-i-owner', NOW() - INTERVAL '1 hour');
  PERFORM accept_organization_invite('hash-1', 'u-guest');
  IF (SELECT role FROM organization_members WHERE organization_id = v_org AND user_id = 'u-guest') <> 'ORG_TO' THEN
    RAISE EXCEPTION 'invitation non appliquée';
  END IF;
  BEGIN
    PERFORM accept_organization_invite('hash-1', 'u-other');
  EXCEPTION WHEN SQLSTATE 'HT003' THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'invitation rejouée'; END IF;
  v_failed := FALSE;
  BEGIN
    PERFORM accept_organization_invite('hash-expired', 'u-other');
  EXCEPTION WHEN SQLSTATE 'HT003' THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'invitation expirée acceptée'; END IF;
  PERFORM accept_organization_invite('hash-2', 'u-i-owner');
  IF (SELECT role FROM organization_members WHERE organization_id = v_org AND user_id = 'u-i-owner') <> 'ORG_OWNER' THEN
    RAISE EXCEPTION 'une invitation a rétrogradé le propriétaire';
  END IF;
END $$;

-- Invitation au staff d'un tournoi : acceptée sur la base réelle, et rôle effectif renvoyé (revue PR #100).
DO $$
DECLARE
  v_org UUID;
  v_tournament UUID;
  v_role TEXT;
BEGIN
  v_org := (create_organization_with_owner('rls-staff-invite', 'S', 'fr', NULL, NULL, 'u-s-owner')).id;
  INSERT INTO tournaments (organization_id, name) VALUES (v_org, 'Staff Cup') RETURNING id INTO v_tournament;
  INSERT INTO organization_invites (organization_id, token_hash, role, created_by, expires_at, tournament_id)
  VALUES (v_org, 'hash-staff', 'TOURNAMENT_TO', 'u-s-owner', NOW() + INTERVAL '1 hour', v_tournament);
  SELECT i.role INTO v_role FROM accept_organization_invite('hash-staff', 'u-s-guest') AS i;
  IF v_role IS DISTINCT FROM 'TOURNAMENT_TO'
     OR NOT EXISTS (
       SELECT 1 FROM tournament_staff
       WHERE tournament_id = v_tournament AND user_id = 'u-s-guest' AND role = 'TOURNAMENT_TO'
     ) THEN
    RAISE EXCEPTION 'SEC-37: invitation au staff de tournoi non appliquée';
  END IF;

  -- Un membre existant garde son rôle : la réponse annonce le rôle réellement détenu, pas celui de l'invitation.
  INSERT INTO organization_members (organization_id, user_id, role) VALUES (v_org, 'u-s-member', 'MEMBER');
  INSERT INTO organization_invites (organization_id, token_hash, role, created_by, expires_at)
  VALUES (v_org, 'hash-admin', 'ORG_ADMIN', 'u-s-owner', NOW() + INTERVAL '1 hour');
  SELECT i.role INTO v_role FROM accept_organization_invite('hash-admin', 'u-s-member') AS i;
  IF v_role IS DISTINCT FROM 'MEMBER' THEN
    RAISE EXCEPTION 'SEC-37: rôle annoncé (%) différent du rôle détenu', v_role;
  END IF;
END $$;

-- SEC-36 : seul un ORG_OWNER effectif transfère la propriété, avec ou sans rétrogradation.
DO $$
DECLARE
  v_org UUID;
  v_failed BOOLEAN := FALSE;
BEGIN
  v_org := (create_organization_with_owner('rls-transfer-caller', 'T', 'fr', NULL, NULL, 'u-c-owner')).id;
  INSERT INTO organization_members (organization_id, user_id, role) VALUES (v_org, 'u-c-admin', 'ORG_ADMIN');
  BEGIN
    PERFORM transfer_organization_ownership(v_org, 'u-c-stranger', 'u-c-admin', FALSE);
  EXCEPTION WHEN SQLSTATE 'HT004' THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'SEC-36: transfert accepté pour un appelant non propriétaire'; END IF;
  IF (SELECT role FROM organization_members WHERE organization_id = v_org AND user_id = 'u-c-admin') <> 'ORG_ADMIN' THEN
    RAISE EXCEPTION 'SEC-36: promotion appliquée malgré le refus';
  END IF;
END $$;

-- SEC-38 : une intégration n'accorde jamais ORG_OWNER (rôle exclusivement natif, RFC Q2).
DO $$
BEGIN
  INSERT INTO integration_access_grants (organization_id, user_id, granted_role, reason)
  VALUES ('00000000-0000-0000-0000-000000000011', 'u-discord-owner', 'ORG_OWNER', 'SERVER_OWNER');
  RAISE EXCEPTION 'SEC-38: grant ORG_OWNER accepté pour une intégration';
EXCEPTION WHEN check_violation THEN NULL;
END $$;

-- Nouvelles tables et RPC fermées à anon / authenticated.
DO $$
BEGIN
  IF has_table_privilege('anon', 'tournament_invite_tokens', 'SELECT')
     OR has_table_privilege('authenticated', 'tournament_invite_tokens', 'SELECT') THEN
    RAISE EXCEPTION 'tournament_invite_tokens lisible publiquement';
  END IF;
  IF has_function_privilege('anon', 'create_organization_with_owner(text,text,text,text,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'accept_organization_invite(text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'transfer_organization_ownership(uuid,text,text,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'RPC d''organisation exécutable par anon';
  END IF;
END $$;

-- #101 : suppression de tournaments.guild_id, des colonnes discord_* et du trigger sync_tournament_organization.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'tournaments'
      AND column_name IN (
        'guild_id',
        'discord_category_id',
        'discord_announcement_channel_id',
        'discord_registration_channel_id',
        'discord_checkin_channel_id',
        'discord_captain_role_id',
        'discord_to_role_id'
      )
  ) THEN
    RAISE EXCEPTION '#101: colonne héritée encore présente sur tournaments';
  END IF;

  IF to_regprocedure('public.sync_tournament_organization()') IS NOT NULL THEN
    RAISE EXCEPTION '#101: fonction sync_tournament_organization encore présente';
  END IF;
END $$;

-- #101 : les rôles historiques OWNER / ADMIN / ORGANIZER sont refusés sur organization_members.
DO $$
DECLARE
  v_legacy TEXT;
BEGIN
  FOREACH v_legacy IN ARRAY ARRAY['OWNER', 'ADMIN', 'ORGANIZER'] LOOP
    BEGIN
      INSERT INTO organization_members (organization_id, user_id, role)
      VALUES ('00000000-0000-0000-0000-000000000011', 'legacy-' || v_legacy, v_legacy);
      RAISE EXCEPTION '#101: rôle historique % accepté sur organization_members', v_legacy;
    EXCEPTION WHEN check_violation THEN
      NULL;
    END;
  END LOOP;
END $$;

-- #153 : RPC replace_team_members fermée à anon / authenticated, contraintes player_id_* et élargissement friend_code.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.replace_team_members(uuid,jsonb,boolean,varchar)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.replace_team_members(uuid,jsonb,boolean,varchar)', 'EXECUTE') THEN
    RAISE EXCEPTION '#153: replace_team_members exécutable par anon ou authenticated';
  END IF;

  -- player_id_type = NONE interdit player_id_required = TRUE
  BEGIN
    INSERT INTO tournaments (organization_id, name, player_id_type, player_id_required)
    VALUES ('00000000-0000-0000-0000-000000000011', 'Bad Required', 'NONE', TRUE);
    RAISE EXCEPTION '#153: player_id_required=TRUE accepté avec player_id_type=NONE';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- player_id_type = CUSTOM exige un player_id_label non vide (NULL ou espaces seuls rejetés)
  BEGIN
    INSERT INTO tournaments (organization_id, name, player_id_type, player_id_label)
    VALUES ('00000000-0000-0000-0000-000000000011', 'Bad Custom', 'CUSTOM', NULL);
    RAISE EXCEPTION '#153: player_id_type=CUSTOM accepté sans player_id_label';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO tournaments (organization_id, name, player_id_type, player_id_label)
    VALUES ('00000000-0000-0000-0000-000000000011', 'Bad Custom Blank', 'CUSTOM', '   ');
    RAISE EXCEPTION '#153: player_id_type=CUSTOM accepté avec player_id_label vide/espaces';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- player_id_type != CUSTOM interdit un player_id_label non nul
  BEGIN
    INSERT INTO tournaments (organization_id, name, player_id_type, player_id_label)
    VALUES ('00000000-0000-0000-0000-000000000011', 'Bad Preset Label', 'RIOT_ID', 'Custom');
    RAISE EXCEPTION '#153: player_id_label non nul accepté hors CUSTOM';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  -- Remplacement atomique via replace_team_members : identifiant 50 car., invalidation check-in et renommage FFA
  UPDATE teams SET is_checked_in = TRUE WHERE id = '00000000-0000-0000-0000-0000000002a1';
  PERFORM * FROM public.replace_team_members(
    '00000000-0000-0000-0000-0000000002a1',
    jsonb_build_array(
      jsonb_build_object('ingame_name', 'Cap', 'friend_code', repeat('A', 50), 'is_captain', true),
      jsonb_build_object('ingame_name', 'Sub', 'friend_code', '', 'is_captain', false)
    ),
    TRUE,
    'RenamedA'
  );
  IF (SELECT count(*) FROM team_members WHERE team_id = '00000000-0000-0000-0000-0000000002a1') <> 2 THEN
    RAISE EXCEPTION '#153: replace_team_members n''a pas inséré les 2 membres attendus';
  END IF;
  IF (SELECT is_checked_in FROM teams WHERE id = '00000000-0000-0000-0000-0000000002a1') <> FALSE THEN
    RAISE EXCEPTION '#153: replace_team_members n''a pas invalidé is_checked_in atomiquement';
  END IF;
  IF (SELECT name FROM teams WHERE id = '00000000-0000-0000-0000-0000000002a1') <> 'RenamedA' THEN
    RAISE EXCEPTION '#153: replace_team_members n''a pas mis à jour teams.name atomiquement';
  END IF;

  -- Rollback garanti en cas d'erreur d'insertion (ingame_name NULL) : roster et nom précédents intacts
  BEGIN
    PERFORM * FROM public.replace_team_members(
      '00000000-0000-0000-0000-0000000002a1',
      jsonb_build_array(jsonb_build_object('ingame_name', NULL, 'friend_code', '', 'is_captain', true)),
      FALSE,
      'ShouldRollback'
    );
    RAISE EXCEPTION '#153: replace_team_members a accepté un ingame_name NULL';
  EXCEPTION WHEN not_null_violation THEN
    NULL;
  END;
  IF (SELECT count(*) FROM team_members WHERE team_id = '00000000-0000-0000-0000-0000000002a1') <> 2
     OR (SELECT name FROM teams WHERE id = '00000000-0000-0000-0000-0000000002a1') <> 'RenamedA' THEN
    RAISE EXCEPTION '#153: rollback replace_team_members incomplet après erreur';
  END IF;

  -- Tableau vide rejeté (22023)
  BEGIN
    PERFORM * FROM public.replace_team_members('00000000-0000-0000-0000-0000000002a1', '[]'::jsonb);
    RAISE EXCEPTION '#153: replace_team_members a accepté un tableau vide';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  -- Tournoi déjà lancé (ACTIVE) rejeté sous verrou (P0001)
  UPDATE tournaments SET status = 'ACTIVE' WHERE id = '00000000-0000-0000-0000-0000000000b2';
  BEGIN
    PERFORM * FROM public.replace_team_members(
      '00000000-0000-0000-0000-0000000002b2',
      jsonb_build_array(jsonb_build_object('ingame_name', 'Late', 'friend_code', '', 'is_captain', true))
    );
    RAISE EXCEPTION '#153: replace_team_members a accepté une édition sur tournoi ACTIVE';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    NULL;
  END;
END $$;

-- #21 : contrainte CHECK sur tournaments.automation_settings (défaut 100% AUTO et valeurs invalides rejetées).
DO $$
DECLARE
  v_auto JSONB;
BEGIN
  INSERT INTO tournaments (organization_id, name)
  VALUES ('00000000-0000-0000-0000-000000000011', 'Auto Default #21')
  RETURNING automation_settings INTO v_auto;

  IF v_auto->>'registration_mode' <> 'AUTO'
     OR v_auto->>'checkin_mode' <> 'REQUIRED_AUTO'
     OR v_auto->>'score_validation' <> 'CAPTAINS_REPORT'
     OR v_auto->>'bracket_progression' <> 'AUTO' THEN
    RAISE EXCEPTION '#21: défaut automation_settings inattendu: %', v_auto;
  END IF;

  BEGIN
    INSERT INTO tournaments (organization_id, name, automation_settings)
    VALUES (
      '00000000-0000-0000-0000-000000000011',
      'Bad Automation #21',
      '{"registration_mode":"INVALID","checkin_mode":"REQUIRED_AUTO","score_validation":"CAPTAINS_REPORT","bracket_progression":"AUTO"}'::jsonb
    );
    RAISE EXCEPTION '#21: automation_settings invalide accepté sur tournaments';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO tournaments (organization_id, name, automation_settings)
    VALUES ('00000000-0000-0000-0000-000000000011', 'Bad Automation Type #21', '[]'::jsonb);
    RAISE EXCEPTION '#21: automation_settings non-objet accepté sur tournaments';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

-- #157 : RPC atomiques create_team_with_members, purge_absent_teams, regenerate_round_robin_groups
DO $$
DECLARE
  v_tid UUID;
  v_other_tid UUID;
  v_pid UUID;
  v_team_1 UUID;
  v_team_2 UUID;
  v_team_checked UUID;
  v_team_absent_placed UUID;
  v_team_absent_unplaced UUID;
  v_team_absent_null UUID;
  v_other_team UUID;
  v_created_team public.teams;
  v_purged INT;
  v_skipped INT;
  v_old_group_id UUID;
  v_manual_team UUID;
BEGIN
  -- SEC-07 : aucune des 3 nouvelles RPC n'est exécutable par anon ou authenticated
  IF has_function_privilege('anon', 'public.create_team_with_members(uuid,varchar,varchar,boolean,jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.create_team_with_members(uuid,varchar,varchar,boolean,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '#157: create_team_with_members exécutable par anon ou authenticated' USING ERRCODE = 'assert_failure';
  END IF;

  IF has_function_privilege('anon', 'public.purge_absent_teams(uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.purge_absent_teams(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '#157: purge_absent_teams exécutable par anon ou authenticated' USING ERRCODE = 'assert_failure';
  END IF;

  IF has_function_privilege('anon', 'public.regenerate_round_robin_groups(uuid,jsonb,jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.regenerate_round_robin_groups(uuid,jsonb,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '#157: regenerate_round_robin_groups exécutable par anon ou authenticated' USING ERRCODE = 'assert_failure';
  END IF;

  -- Fixtures dédiées #157
  INSERT INTO tournaments (organization_id, name, status, is_registration_open)
  VALUES ('00000000-0000-0000-0000-000000000011', 'Atomic #157', 'REGISTRATION', TRUE)
  RETURNING id INTO v_tid;

  INSERT INTO tournaments (organization_id, name, status)
  VALUES ('00000000-0000-0000-0000-000000000011', 'Other #157', 'REGISTRATION')
  RETURNING id INTO v_other_tid;

  INSERT INTO phases (tournament_id, name, phase_order, format)
  VALUES (v_tid, 'Poules #157', 1, 'ROUND_ROBIN')
  RETURNING id INTO v_pid;

  -- REG-06 : création atomique équipe + membres (nominal)
  SELECT * INTO v_created_team
  FROM public.create_team_with_members(
    v_tid,
    'Squad Atomique',
    'cap-atomic-1',
    TRUE,
    jsonb_build_array(
      jsonb_build_object('user_id', 'cap-atomic-1', 'ingame_name', 'Cap1', 'friend_code', 'SW-1111-2222-3333', 'is_captain', true),
      jsonb_build_object('user_id', NULL, 'ingame_name', 'P2', 'friend_code', '', 'is_captain', false)
    )
  );
  v_team_1 := v_created_team.id;

  IF v_team_1 IS NULL OR v_created_team.is_checked_in <> TRUE THEN
    RAISE EXCEPTION '#157 (REG-06): create_team_with_members n''a pas retourné l''équipe attendue' USING ERRCODE = 'assert_failure';
  END IF;
  IF (SELECT count(*) FROM team_members WHERE team_id = v_team_1) <> 2 THEN
    RAISE EXCEPTION '#157 (REG-06): create_team_with_members n''a pas inséré les 2 membres' USING ERRCODE = 'assert_failure';
  END IF;

  -- REG-06 : membre invalide (ingame_name NULL) rejeté 22023 avant insertion ➜ zéro équipe orpheline
  BEGIN
    PERFORM * FROM public.create_team_with_members(
      v_tid,
      'Squad Orpheline',
      'cap-orphan-1',
      FALSE,
      jsonb_build_array(
        jsonb_build_object('user_id', 'cap-orphan-1', 'ingame_name', 'ValidCap', 'friend_code', '', 'is_captain', true),
        jsonb_build_object('user_id', NULL, 'ingame_name', NULL, 'friend_code', '', 'is_captain', false)
      )
    );
    RAISE EXCEPTION '#157 (REG-06): create_team_with_members a accepté un membre ingame_name NULL' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  IF EXISTS (SELECT 1 FROM teams WHERE tournament_id = v_tid AND captain_discord_id = 'cap-orphan-1') THEN
    RAISE EXCEPTION '#157 (REG-06): équipe orpheline laissée après échec d''insertion de membre' USING ERRCODE = 'assert_failure';
  END IF;

  -- REG-06 : la base rejette un membre APRÈS l'insertion de l'équipe (ingame_name > 50) ➜ rollback complet
  BEGIN
    PERFORM * FROM public.create_team_with_members(
      v_tid,
      'Squad Rollback',
      'cap-rollback-1',
      FALSE,
      jsonb_build_array(
        jsonb_build_object('ingame_name', 'Cap', 'friend_code', '', 'is_captain', true),
        jsonb_build_object('ingame_name', repeat('x', 51), 'friend_code', '', 'is_captain', false)
      )
    );
    RAISE EXCEPTION '#157 (REG-06): membre trop long accepté par create_team_with_members' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN string_data_right_truncation THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM teams WHERE tournament_id = v_tid AND captain_discord_id = 'cap-rollback-1') THEN
    RAISE EXCEPTION '#157 (REG-06): équipe orpheline laissée après rejet d''un membre par la base' USING ERRCODE = 'assert_failure';
  END IF;

  -- REG-06 : tableau membres vide rejeté (22023) sans création d'équipe
  BEGIN
    PERFORM * FROM public.create_team_with_members(v_tid, 'Squad Vide', 'cap-empty-1', FALSE, '[]'::jsonb);
    RAISE EXCEPTION '#157 (REG-06): create_team_with_members a accepté un tableau vide' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  -- REG-03 : doublon capitaine rejeté (23505)
  BEGIN
    PERFORM * FROM public.create_team_with_members(
      v_tid,
      'Squad Doublon',
      'cap-atomic-1',
      FALSE,
      jsonb_build_array(jsonb_build_object('ingame_name', 'Cap1', 'friend_code', '', 'is_captain', true))
    );
    RAISE EXCEPTION '#157 (REG-03): doublon capitaine accepté par create_team_with_members' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;

  -- REG-06 : membre mal typé (is_captain non booléen) rejeté 22023 avant tout cast, sans équipe orpheline
  BEGIN
    PERFORM * FROM public.create_team_with_members(
      v_tid, 'Squad Typée', 'cap-typed-1', FALSE,
      jsonb_build_array(jsonb_build_object('ingame_name', 'Cap', 'friend_code', '', 'is_captain', 'yes'))
    );
    RAISE EXCEPTION '#157 (REG-06): membre mal typé accepté par create_team_with_members' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  IF EXISTS (SELECT 1 FROM teams WHERE tournament_id = v_tid AND captain_discord_id = 'cap-typed-1') THEN
    RAISE EXCEPTION '#157 (REG-06): équipe orpheline après membre mal typé' USING ERRCODE = 'assert_failure';
  END IF;

  -- AUTO-02 : inscriptions fermées (flag) ➜ REGISTRATION_CLOSED (P0001), aucune équipe créée
  UPDATE tournaments SET is_registration_open = FALSE WHERE id = v_tid;
  BEGIN
    PERFORM * FROM public.create_team_with_members(
      v_tid, 'Squad Tardive', 'cap-late-1', FALSE,
      jsonb_build_array(jsonb_build_object('ingame_name', 'Cap', 'friend_code', '', 'is_captain', true))
    );
    RAISE EXCEPTION '#157 (AUTO-02): inscription acceptée alors que is_registration_open = FALSE' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'REGISTRATION_CLOSED' THEN RAISE; END IF;
  END;

  -- AUTO-02 : mode AUTO, check-in déjà commencé ➜ fermé même avec le flag ouvert
  UPDATE tournaments SET is_registration_open = TRUE, checkin_start_at = now() - interval '1 minute' WHERE id = v_tid;
  BEGIN
    PERFORM * FROM public.create_team_with_members(
      v_tid, 'Squad Tardive', 'cap-late-1', FALSE,
      jsonb_build_array(jsonb_build_object('ingame_name', 'Cap', 'friend_code', '', 'is_captain', true))
    );
    RAISE EXCEPTION '#157 (AUTO-02): inscription acceptée en mode AUTO après checkin_start_at' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'REGISTRATION_CLOSED' THEN RAISE; END IF;
  END;

  -- AUTO-02 : mode MANUAL, les dates ne ferment pas les inscriptions
  UPDATE tournaments
  SET automation_settings = jsonb_set(automation_settings, '{registration_mode}', '"MANUAL"')
  WHERE id = v_tid;
  SELECT id INTO v_manual_team FROM public.create_team_with_members(
    v_tid, 'Squad Manuelle', 'cap-manual-1', TRUE,
    jsonb_build_array(jsonb_build_object('ingame_name', 'Cap', 'friend_code', '', 'is_captain', true))
  );
  IF v_manual_team IS NULL THEN
    RAISE EXCEPTION '#157 (AUTO-02): inscription refusée en mode MANUAL malgré le flag ouvert' USING ERRCODE = 'assert_failure';
  END IF;
  IF EXISTS (SELECT 1 FROM teams WHERE tournament_id = v_tid AND captain_discord_id = 'cap-late-1') THEN
    RAISE EXCEPTION '#157 (AUTO-02): équipe créée malgré des inscriptions fermées' USING ERRCODE = 'assert_failure';
  END IF;

  -- AUTO-03 / LCH-04 : purge atomique des équipes absentes (épargne check-in, placées et autre tournoi)
  INSERT INTO teams (tournament_id, name, captain_discord_id, is_checked_in)
  VALUES (v_tid, 'CheckedIn', 'cap-chk-1', TRUE) RETURNING id INTO v_team_checked;
  INSERT INTO teams (tournament_id, name, captain_discord_id, is_checked_in)
  VALUES (v_tid, 'AbsentPlaced', 'cap-abs-placed', FALSE) RETURNING id INTO v_team_absent_placed;
  INSERT INTO teams (tournament_id, name, captain_discord_id, is_checked_in)
  VALUES (v_tid, 'AbsentUnplaced', 'cap-abs-unplaced', FALSE) RETURNING id INTO v_team_absent_unplaced;
  INSERT INTO teams (tournament_id, name, captain_discord_id, is_checked_in)
  VALUES (v_tid, 'AbsentNull', 'cap-abs-null', NULL) RETURNING id INTO v_team_absent_null;
  INSERT INTO teams (tournament_id, name, captain_discord_id, is_checked_in)
  VALUES (v_other_tid, 'OtherTourneyAbsent', 'cap-other-1', FALSE) RETURNING id INTO v_other_team;

  INSERT INTO phase_teams (phase_id, team_id, seed) VALUES
    (v_pid, v_team_1, 1),
    (v_pid, v_team_absent_placed, 2);

  SELECT p.purged_count, p.skipped_placed_count INTO v_purged, v_skipped
  FROM public.purge_absent_teams(v_tid) AS p;

  IF v_purged <> 2 OR v_skipped <> 1 THEN
    RAISE EXCEPTION '#157 (AUTO-03): compteurs purge inattendus (purged=%, skipped=%)', v_purged, v_skipped USING ERRCODE = 'assert_failure';
  END IF;
  IF EXISTS (SELECT 1 FROM teams WHERE id IN (v_team_absent_unplaced, v_team_absent_null)) THEN
    RAISE EXCEPTION '#157 (AUTO-03): équipes absentes non placées encore présentes' USING ERRCODE = 'assert_failure';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM teams WHERE id = v_team_checked)
     OR NOT EXISTS (SELECT 1 FROM teams WHERE id = v_team_absent_placed)
     OR NOT EXISTS (SELECT 1 FROM teams WHERE id = v_other_team) THEN
    RAISE EXCEPTION '#157 (AUTO-03/LCH-04): équipe check-in, placée ou d''un autre tournoi supprimée à tort' USING ERRCODE = 'assert_failure';
  END IF;

  -- AUTO-03 : tournoi déjà lancé (ACTIVE) ➜ aucune purge (protection course launchTournament)
  UPDATE tournaments SET status = 'ACTIVE' WHERE id = v_other_tid;
  SELECT p.purged_count, p.skipped_placed_count INTO v_purged, v_skipped
  FROM public.purge_absent_teams(v_other_tid) AS p;
  IF v_purged <> 0 OR v_skipped <> 0 OR NOT EXISTS (SELECT 1 FROM teams WHERE id = v_other_team) THEN
    RAISE EXCEPTION '#157 (AUTO-03): purge_absent_teams a purgé hors statut REGISTRATION' USING ERRCODE = 'assert_failure';
  END IF;

  -- RR-01 : groupes existants préservés si la régénération demande plus de groupes que d'équipes
  INSERT INTO groups (phase_id, name) VALUES (v_pid, 'Ancien Groupe') RETURNING id INTO v_old_group_id;

  BEGIN
    PERFORM * FROM public.regenerate_round_robin_groups(
      v_pid,
      jsonb_build_array(
        jsonb_build_object('index', 1, 'name', 'Groupe 1', 'team_ids', jsonb_build_array(v_team_1::TEXT)),
        jsonb_build_object('index', 2, 'name', 'Groupe 2', 'team_ids', jsonb_build_array(v_team_absent_placed::TEXT)),
        jsonb_build_object('index', 3, 'name', 'Groupe 3', 'team_ids', '[]'::jsonb)
      ),
      '[]'::jsonb
    );
    RAISE EXCEPTION '#157 (RR-01): regenerate_round_robin_groups a accepté 3 groupes pour 2 équipes' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    NULL;
  END;

  IF NOT EXISTS (SELECT 1 FROM groups WHERE id = v_old_group_id) THEN
    RAISE EXCEPTION '#157 (RR-01): ancien groupe supprimé malgré une validation échouée' USING ERRCODE = 'assert_failure';
  END IF;

  -- RR-01 (sécurité multi-phase/multi-tournoi) : équipe étrangère à la phase rejetée AVANT suppression
  BEGIN
    PERFORM * FROM public.regenerate_round_robin_groups(
      v_pid,
      jsonb_build_array(
        jsonb_build_object('index', 1, 'name', 'Groupe 1', 'team_ids', jsonb_build_array(v_team_1::TEXT, v_other_team::TEXT))
      ),
      '[]'::jsonb
    );
    RAISE EXCEPTION '#157 (RR-01): équipe étrangère à la phase acceptée' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    NULL;
  END;

  IF NOT EXISTS (SELECT 1 FROM groups WHERE id = v_old_group_id) THEN
    RAISE EXCEPTION '#157 (RR-01): ancien groupe supprimé malgré une équipe étrangère' USING ERRCODE = 'assert_failure';
  END IF;

  -- RR-01 : payload mal formé (UUID invalide) rejeté 22023 avant tout cast ni suppression
  BEGIN
    PERFORM * FROM public.regenerate_round_robin_groups(
      v_pid,
      jsonb_build_array(jsonb_build_object('index', 1, 'name', 'Groupe 1', 'team_ids', jsonb_build_array('not-a-uuid'))),
      '[]'::jsonb
    );
    RAISE EXCEPTION '#157 (RR-01): team_id non UUID accepté' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  -- RR-01 : une même équipe dans deux groupes rejetée 22023
  BEGIN
    PERFORM * FROM public.regenerate_round_robin_groups(
      v_pid,
      jsonb_build_array(
        jsonb_build_object('index', 1, 'name', 'Groupe 1', 'team_ids', jsonb_build_array(v_team_1::TEXT)),
        jsonb_build_object('index', 2, 'name', 'Groupe 2', 'team_ids', jsonb_build_array(v_team_1::TEXT))
      ),
      '[]'::jsonb
    );
    RAISE EXCEPTION '#157 (RR-01): équipe placée dans deux groupes acceptée' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  -- RR-01 : match au score non entier rejeté 22023
  BEGIN
    PERFORM * FROM public.regenerate_round_robin_groups(
      v_pid,
      jsonb_build_array(jsonb_build_object('index', 1, 'name', 'Groupe 1', 'team_ids', jsonb_build_array(v_team_1::TEXT, v_team_absent_placed::TEXT))),
      jsonb_build_array(jsonb_build_object(
        'group_index', 1, 'team1_id', v_team_1::TEXT, 'team2_id', v_team_absent_placed::TEXT,
        'round_number', 1, 'match_number', 1, 'team1_score', 'abc'
      ))
    );
    RAISE EXCEPTION '#157 (RR-01): score non entier accepté' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;

  IF NOT EXISTS (SELECT 1 FROM groups WHERE id = v_old_group_id) THEN
    RAISE EXCEPTION '#157 (RR-01): ancien groupe supprimé malgré un payload invalide' USING ERRCODE = 'assert_failure';
  END IF;

  -- RR-01 (nominal) : remplacement atomique des groupes, affectations phase_teams et matchs
  v_team_2 := v_team_absent_placed;
  PERFORM * FROM public.regenerate_round_robin_groups(
    v_pid,
    jsonb_build_array(
      jsonb_build_object('index', 1, 'name', 'Groupe 1', 'team_ids', jsonb_build_array(v_team_1::TEXT, v_team_2::TEXT))
    ),
    jsonb_build_array(
      jsonb_build_object(
        'group_index', 1,
        'team1_id', v_team_1::TEXT,
        'team2_id', v_team_2::TEXT,
        'round_number', 1,
        'match_number', 1,
        'status', 'PENDING',
        'team1_score', 0,
        'team2_score', 0
      )
    )
  );

  IF EXISTS (SELECT 1 FROM groups WHERE id = v_old_group_id) THEN
    RAISE EXCEPTION '#157 (RR-01): ancien groupe non remplacé lors d''une régénération valide' USING ERRCODE = 'assert_failure';
  END IF;
  IF (SELECT count(*) FROM groups WHERE phase_id = v_pid) <> 1
     OR (SELECT count(*) FROM phase_teams WHERE phase_id = v_pid AND group_name = 'Groupe 1' AND group_id IS NOT NULL) <> 2
     OR (SELECT count(*) FROM matches WHERE phase_id = v_pid AND group_id IS NOT NULL) <> 1 THEN
    RAISE EXCEPTION '#157 (RR-01): état post-régénération incohérent' USING ERRCODE = 'assert_failure';
  END IF;
END $$;

-- #191 : RPC update_phase_standings (LB-10) : écriture tout ou rien du classement, cloisonnée à la phase
DO $$
DECLARE
  v_tid UUID;
  v_pid UUID;
  v_other_pid UUID;
  v_team_a UUID;
  v_team_b UUID;
  v_team_other UUID;
  v_updated INT;
BEGIN
  IF has_function_privilege('anon', 'public.update_phase_standings(uuid,jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.update_phase_standings(uuid,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '#191: update_phase_standings exécutable par anon ou authenticated' USING ERRCODE = 'assert_failure';
  END IF;

  INSERT INTO tournaments (organization_id, name)
  VALUES ('00000000-0000-0000-0000-000000000011', 'Standings #191')
  RETURNING id INTO v_tid;
  INSERT INTO phases (tournament_id, name, phase_order, format) VALUES (v_tid, 'Suisse #191', 1, 'SWISS') RETURNING id INTO v_pid;
  INSERT INTO phases (tournament_id, name, phase_order, format) VALUES (v_tid, 'Autre #191', 2, 'SWISS') RETURNING id INTO v_other_pid;
  INSERT INTO teams (tournament_id, name, captain_discord_id) VALUES (v_tid, 'A191', 'cap-191-a') RETURNING id INTO v_team_a;
  INSERT INTO teams (tournament_id, name, captain_discord_id) VALUES (v_tid, 'B191', 'cap-191-b') RETURNING id INTO v_team_b;
  INSERT INTO teams (tournament_id, name, captain_discord_id) VALUES (v_tid, 'C191', 'cap-191-c') RETURNING id INTO v_team_other;
  INSERT INTO phase_teams (phase_id, team_id, seed) VALUES (v_pid, v_team_a, 1), (v_pid, v_team_b, 2), (v_other_pid, v_team_other, 1);

  -- Nominal : toutes les lignes écrites en un appel
  v_updated := public.update_phase_standings(v_pid, jsonb_build_array(
    jsonb_build_object('team_id', v_team_a::TEXT, 'played', 1, 'wins', 1, 'draws', 0, 'losses', 0, 'forfeits', 0,
                       'score_for', 2, 'score_against', 0, 'differential', 2, 'points', 3),
    jsonb_build_object('team_id', v_team_b::TEXT, 'played', 1, 'wins', 0, 'draws', 0, 'losses', 1, 'forfeits', 0,
                       'score_for', 0, 'score_against', 2, 'differential', -2, 'points', 0)
  ));
  IF v_updated <> 2
     OR (SELECT points FROM phase_teams WHERE phase_id = v_pid AND team_id = v_team_a) <> 3
     OR (SELECT differential FROM phase_teams WHERE phase_id = v_pid AND team_id = v_team_b) <> -2 THEN
    RAISE EXCEPTION '#191 (LB-10): classement nominal mal écrit' USING ERRCODE = 'assert_failure';
  END IF;

  -- Cloisonnement : une équipe hors de la phase annule tout l'appel (aucune ligne modifiée)
  BEGIN
    PERFORM public.update_phase_standings(v_pid, jsonb_build_array(
      jsonb_build_object('team_id', v_team_a::TEXT, 'played', 9, 'wins', 9, 'draws', 0, 'losses', 0, 'forfeits', 0,
                         'score_for', 9, 'score_against', 0, 'differential', 9, 'points', 99),
      jsonb_build_object('team_id', v_team_other::TEXT, 'played', 1, 'wins', 1, 'draws', 0, 'losses', 0, 'forfeits', 0,
                         'score_for', 1, 'score_against', 0, 'differential', 1, 'points', 3)
    ));
    RAISE EXCEPTION '#191 (LB-10): équipe hors phase acceptée' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN
    NULL;
  END;
  IF (SELECT points FROM phase_teams WHERE phase_id = v_pid AND team_id = v_team_a) <> 3
     OR (SELECT points FROM phase_teams WHERE phase_id = v_other_pid AND team_id = v_team_other) <> 0 THEN
    RAISE EXCEPTION '#191 (LB-10): écriture partielle après un payload rejeté' USING ERRCODE = 'assert_failure';
  END IF;

  -- Contrat du payload : doublon, valeur non entière, clé manquante, tableau vide ➜ 22023
  BEGIN
    PERFORM public.update_phase_standings(v_pid, jsonb_build_array(
      jsonb_build_object('team_id', v_team_a::TEXT, 'played', 1, 'wins', 1, 'draws', 0, 'losses', 0, 'forfeits', 0,
                         'score_for', 2, 'score_against', 0, 'differential', 2, 'points', 3),
      jsonb_build_object('team_id', v_team_a::TEXT, 'played', 1, 'wins', 1, 'draws', 0, 'losses', 0, 'forfeits', 0,
                         'score_for', 2, 'score_against', 0, 'differential', 2, 'points', 3)
    ));
    RAISE EXCEPTION '#191 (LB-10): équipe en double acceptée' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  BEGIN
    PERFORM public.update_phase_standings(v_pid, jsonb_build_array(
      jsonb_build_object('team_id', v_team_a::TEXT, 'played', 1.5, 'wins', 1, 'draws', 0, 'losses', 0, 'forfeits', 0,
                         'score_for', 2, 'score_against', 0, 'differential', 2, 'points', 3)
    ));
    RAISE EXCEPTION '#191 (LB-10): statistique non entière acceptée' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  BEGIN
    PERFORM public.update_phase_standings(v_pid, jsonb_build_array(jsonb_build_object('team_id', v_team_a::TEXT, 'played', 1)));
    RAISE EXCEPTION '#191 (LB-10): statistiques incomplètes acceptées' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
  BEGIN
    PERFORM public.update_phase_standings(v_pid, '[]'::jsonb);
    RAISE EXCEPTION '#191 (LB-10): classement vide accepté' USING ERRCODE = 'assert_failure';
  EXCEPTION WHEN SQLSTATE '22023' THEN
    NULL;
  END;
END $$;

SELECT 'RLS OK' AS result;
ROLLBACK;
