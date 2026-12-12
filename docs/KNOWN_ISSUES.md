# 🐞 Problèmes Connus — TournamentHub

Bugs **constatés et non encore corrigés**, avec leur impact visible, un contournement éventuel et l'issue GitHub de suivi.

- **Ce document ≠ `docs/EDGE_CASES.md`** : le registre des cas limites décrit les invariants et leur couverture de tests (IDs `SWS-05`, `SCR-05`…). Ici, on consigne l'**impact pour l'organisateur / le joueur** et la marche à suivre en attendant le correctif.
- **Entrée** : tout bug découvert hors périmètre d'un ticket ➜ issue GitHub (`/create-issue`) + une ligne ici, dans le même diff.
- **Sortie** : quand l'issue est corrigée et mergée, retirer la ligne (l'historique Git fait foi) et promouvoir l'ID correspondant dans `docs/EDGE_CASES.md`.

---

## 📋 Registre

| ID | Domaine | Symptôme visible | Contournement | Edge cases | Suivi |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `KI-01` | Web public (Realtime) | Sur la page publique Matches d'un tournoi, des matchs d'autres tournois publics apparaissent en direct dès qu'ils changent ; sur Stages, chaque recalcul de classement d'un autre tournoi recharge la page. | Recharger la page (F5) : la liste revient à ce seul tournoi. | — | [#195](https://github.com/HextazDev/TournamentHub/issues/195) |
| `KI-02` | Web (authentification) | Le jeton OAuth Discord de l'utilisateur connecté est lisible par le navigateur (`/api/auth/session`). Pas de symptôme visible, mais un XSS pourrait le récupérer. | Aucun côté utilisateur. | `SEC` | [#196](https://github.com/HextazDev/TournamentHub/issues/196) |
