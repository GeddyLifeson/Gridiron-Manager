# world.expansion: founding a club by expansion (MA-100)

Marlon (2026-11-29): the user may start his own team, but only if he convinces enough other founders to
start teams at the same time so the divisions stay even; and it must follow the NFL's real expansion process.

## The process (each step from the real NFL; facts in `facts/expansion.json`)

1. **Founding group** (`openGroup`). The user leads it, like Lamar Hunt recruiting the AFL's charter owners
   (F-expansion-0030) or Paul Brown as part owner, GM and head coach of the Bengals (F-expansion-0031).
2. **Ownership** (`setOwnership`). A controlling owner holds at least the league minimum equity
   (`expansion.controller_min_equity`). The user rarely affords it, so he usually brings in an investor and
   keeps a small stake.
3. **Market and stadium.** An open market (`openMarkets`: a place with no member club). A market inside a
   club's home territory (`expansion.home_territory_mi`) costs that club's vote (`territoryConflicts`).
4. **Partner groups** (`pitchPartner`). Marlon's even-divisions rule: the group enters only when the league
   lands on an equal shape (`shape.ts`: conferences x divisions x clubs, divisions within the league's size
   limits). A 32-club league with divisions of 4 to 6 needs four new clubs (36 = 2 x 3 x 6); a 31-club league
   needs one. Pitch chances rise with the user's reputation and the partner's market (Assumption weights).
5. **Application** (`apply`): the fee per club is fixed (fee.capMultiple x the per-club cap; 2002's $700M over
   a $71.101M cap = 9.85).
6. **Expansion committee review** (`committeeReview`) then **the vote** (`runVote`): three-fourths of member
   clubs (Constitution 3.1(B), F-expansion-0001). Each owner weighs the fee share he receives against his
   smaller slice of shared revenue, plus the committee and stadium; territory invaded means no.
7. **Award** (`recordVote`): first season `expansion.award_to_first_season` later (2 for the 1995 pair).
   The fee is shared equally by the existing clubs (`feeShareCents`).
8. **Expansion draft** (`exposedLists`, `runExpansionDraft`): 2002 rules, 5 exposed per club, 30 to 42 picks
   or 38 percent of the cap, at most `expansion.draft_max_lost_per_club` lost by one club (1999: 2).
9. **Realignment** (`realign`): existing clubs keep their conference; divisions stay when their count holds,
   otherwise regroup by geography as in 2002.

## Decisions

- **EX-01** Pro only. Real college conferences run odd sizes (the Big Ten has 18), so no even rule there; a
  college path (start a program, reclassify, conference invitation) is later work.
- **EX-02** No AI-started expansion. Only a user's group starts the process, so history runs and the bake
  never change.
- **EX-03** Fewest new clubs wins; ties keep the division count, then the nearest division size.
- **EX-04** Owners' money is measured in club-years of shared revenue, so the vote holds at any money scale.

## Gaps (see `/mnt/project-files/research/expansion/README.md`)

Committee membership and application fee, stadium and season-ticket requirements, fee installments, the
1995 cap rules for expansion clubs, division size limits 1970 to 2001 are being sourced. Wiring into the
world year, career and screens: `plans/handoffs/Let the user found an expansion team.md`.
