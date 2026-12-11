# 🐞 Problèmes Connus — TournamentHub

Bugs **constatés et non encore corrigés**, avec leur impact visible, un contournement éventuel et l'issue GitHub de suivi.

- **Ce document ≠ `docs/EDGE_CASES.md`** : le registre des cas limites décrit les invariants et leur couverture de tests (IDs `SWS-05`, `SCR-05`…). Ici, on consigne l'**impact pour l'organisateur / le joueur** et la marche à suivre en attendant le correctif.
- **Entrée** : tout bug découvert hors périmètre d'un ticket ➜ issue GitHub (`/create-issue`) + une ligne ici, dans le même diff.
- **Sortie** : quand l'issue est corrigée et mergée, retirer la ligne (l'historique Git fait foi) et promouvoir l'ID correspondant dans `docs/EDGE_CASES.md`.

---

## 📋 Registre

| ID | Domaine | Symptôme visible | Contournement | Edge cases | Suivi |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `SCR-07` | Scores / Brackets | Si le placement au match suivant échoue après un score validé : erreur 500 côté back-office (`force-score`) et Web (`report-score`) alors que le score est enregistré ; sur Discord, succès affiché et match suivant bloqué en TBD sans alerte. | Re-forcer le score du match depuis le back-office : la progression est rejouée sans doublon. | `SCR-07` | [#179](https://github.com/HextazDev/TournamentHub/issues/179) |
