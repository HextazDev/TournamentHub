# 🐞 Problèmes Connus — TournamentHub

Bugs **constatés et non encore corrigés**, avec leur impact visible, un contournement éventuel et l'issue GitHub de suivi.

- **Ce document ≠ `docs/EDGE_CASES.md`** : le registre des cas limites décrit les invariants et leur couverture de tests (IDs `SWS-05`, `SCR-05`…). Ici, on consigne l'**impact pour l'organisateur / le joueur** et la marche à suivre en attendant le correctif.
- **Entrée** : tout bug découvert hors périmètre d'un ticket ➜ issue GitHub (`/create-issue`) + une ligne ici, dans le même diff.
- **Sortie** : quand l'issue est corrigée et mergée, retirer la ligne (l'historique Git fait foi) et promouvoir l'ID correspondant dans `docs/EDGE_CASES.md`.

---

## 📋 Registre

| ID | Domaine | Symptôme visible | Contournement | Edge cases | Suivi |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `LB-10` | Classements | Si le recalcul du classement (poule ou Suisse) échoue après un score, l'erreur est seulement journalisée : classement périmé, voire remis à zéro si la lecture des matchs échoue, sans aucun avertissement au TO ni aux joueurs. | Re-forcer le score d'un match de la poule ou de la phase depuis le back-office relance le calcul. | `LB-01`, `LB-06`, `SWS-06` | [#191](https://github.com/HextazDev/TournamentHub/issues/191) |
