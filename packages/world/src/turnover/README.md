# turnover: player aging and roster turnover in the off-screen world

Binds the G-81 loop's `development` (season point) and `moves` (weekly, acts on the first pass of a season) steps.
Fixes the PR 168 drift failure: before this, ages rose exactly one year per season because nobody joined or left a roster.

## What runs

- `developmentStep(binding)`: every active player in the world, rostered or in a pool, takes one `league.development.developYear`
  at his age for the season being entered (D1.1.1). Variation is uncapped (D7.4.2 ruling). Rostered players' D1.1.2 counters advance.
  The top half of each position's mix count on a roster gets starter reps (D7.7.1 role).
- `rosterMovesStep(binding)`, in C4 order: college eligibility ends (rule keys `eligibility.seasons_of_competition`,
  `eligibility.seasons_clock_years`) and the player joins the pro entry pool (X11.1.1); pro players and free agents may choose to
  retire (`development.retirementChance`, D8.4.1 path 2); free agency fills to the offseason limit minus the draft rounds (C8); the
  draft runs over the pro entry pool in the `league.draft.selectionOrder` order (C7.2.1) from last season's records; the rest form the
  undrafted pool (`cohorts.formUndraftedPool`) and are signed to `roster.offseason_limit`; the M6 cutdown keeps each position's mix count
  by grade, then the best of the rest; free agents unsigned for `career.jobCyclesBeforeLeaving` cycles leave football (X12.1.2, D8.4.1
  path 1). College programs then sign recruits at enrolment age, then walk-ons, to the limit (T4). Unsigned recruits leave the world's football.
- Every choice reads an observed grade (`people.scouting.observe`, D6.4.2), never the truth (K9).
- `SeasonSummary.records` (loop) holds each team's regular-season line for the draft order.

## Decisions

- TO-01. Policy is a port (`RosterPolicy`: `boardScore`, `pick`, `cutdown`, `recruitOffers`). The default is grade plus a need bonus.
  `gmPolicy()` (front-office.ts) binds the front office AI; a hook that returns null leaves that choice to the default, 'pass' signs nobody.
- TO-02. Redshirt: a first-season college player who is not a starter keeps the season once. Game counts need the statistics step
  (X3.4.1, unbound), so "not a starter" stands in for "played at most `eligibility.redshirt_max_games`". Without it the founding class
  spread echoed every four seasons in roster turnover.
- TO-03. A founding college player has no clock on record: his clock started at `age.collegeFirstYear` and every season since counted.
- TO-04. No early declarations (underclassmen, `draft.min_years_from_high_school`), transfers, trades, waivers claims, practice squads or
  contracts and the cap yet. Each is owed to its owner's binding (G-76 front office, C6 cap).
- TO-05. Retirement multipliers for major injury, lost starting job and contender interest stay at 1: the health (D11) and depth chart
  (M2) steps are unbound off-screen.

- TO-06. `gmPolicy()`: one general manager per pro club, generated once from the world seed and club id (`generateGm`, arrangement
  `split`), never turned over off-screen. Draft picks use `buildBoard` over the rookie contract length (rule keys `rookie.length_*`,
  else the gm horizon), undrafted signings `undraftedBoard`, free agency `targets` (he passes when no free agent beats replacement),
  the cutdown `cutdown` with the position mix as minimums and this year's draft rounds. Views carry the observed grade and its evidence
  variance (`GradeContext.belief`), never the truth. The contribution table is a stand-in until the J14.6.1 batch runs: 
  `gm.winsPerIss` weighted by position from the pay scale (TO-18), replacement level at the `gm.replacementQuantile` of the club's own roster (before the draft:
  his grade of the entry-pool prospect just past the expected picks at the position, the player he can have for nothing), slot weights
  from the mix (starters 1, depth `gm.depthSlotWeight`). The age curve is D8.2.1 read linearly (`ageCurve()`). The K7.2.1 baseline is
  the mean public grade of each club's starters (`GradeContext.publicGrade`, no evaluator lean).
- TO-07. With the contracts module in the world and `gmPolicy({ contracts })` bound: a player's cost to his own club is his contract's salary by league year, cutting him keeps his guaranteed salary as dead money, a free agent carries his C8.3.1 market years, guarantee share and minimum, and `centsPerWin` is `gm.goingRateCentsPerWin` over last market's free agent signings (average per year over the wins the signing club's general manager now expects of him this season; before any market, every active veteran contract read the same way). Without contracts every cost is empty, so value equals surplus and `centsPerWin` (1) never enters. Pressure is 0
  (K8.3.1 unbound). Projections are null (no D6.5.1 ceiling looks off-screen).
- TO-08. College signings: each program's K7.1.2 builder (from the seed, the club and its head coach) offers down its `recruitBoard`
  (value and `placeNeeds`; replacement at the low end of the class as it grades it) for `offersWanted(open, college.offersPerSignee)`
  offers. Recruits, best public grade first, take the offer from the program with the highest prestige plus their own noise
  (`recruit.prestigeNoiseSd`) that still has a place. This stands in for the full T4 week (`league.recruiting.aiProgramWeek`), which
  needs a RecruitingState, prospects with circles and preferences, and a calendar held in the world (owed, see the handoff).
- TO-09. Recruits carry no home region or sign chance off-screen yet, so `regionalFocus` and `hoursSplit` do not act.
- TO-10. `gm.raise` (K7.7.1) runs for `early_contact_player` before free agency (`RosterPolicy.earlyContact`, see
  `src/compliance/README.md`). The world now holds general managers (off-ladder seats), compliance state and a weekly compliance step.
  Other opportunities wait on their owning procedures off-screen: contracts and the cap (pay above cap, undisclosed terms, camp
  fines), medical reports (hidden injury), recruiting contacts and transfers (college). K7.6.1 staff searches
  (`career.staff.runSearch`) wait on coach turnover off-screen.

## Coach turnover (coaches.ts)

`coachMovesStep(b)` is the coach half of the K7 `moves` step; `movesStep(b, rosterMovesStep(b))` runs it first, then the roster
cycle (C4: coaching changes come before free agency and the draft).

- Every pass: each AI head coach's decider (`stakeholders.generateDecisionMaker`, from the seed, the team and its owner, or its
  athletic director at a college) updates confidence from the week's games (`stakeholders.updateConfidence`, K8.3.1), with the
  public pregame chance from the N2.6.1 strength fit (`models.strength`). A game that leaves confidence below 30 brings an
  emergency review (`stakeholders.review`, E4.3.1, E4.3.3). A firing names the senior assistant interim (`interim_named`).
- First pass of a season (the loop's results array has turned over): the season-end reading and the main review (E4.3.1);
  an offensive or defensive coordinator whose unit finished below the competition's mean and worse than the season before
  is let go with chance `coach.unitLetGoChance` (TO-32, K7.6.1 rule 5; F-assistant-review-0016); chair holders and pool coaches retire by `market.retireHazard` (E2.3.4 rule 4), pool coaches unsigned for
  `career.jobCyclesBeforeLeaving` cycles leave; deals that ran out renew. Head chairs are searched worst record first by the
  owner (`stakeholders.rankCandidates`/`runSearch`, K8.4.2); a hire who held a head chair elsewhere opens that one in turn. The
  new head coach offers chairs to former colleagues (`positions.decideFollow`, E2.3.4 rule 2) and reviews the staff he inherits
  (`positions.firingCascade`, X8.4.1). Every open chair is filled inside first or from the pool by his own ranking
  (`staff.rankCandidates`/`runSearch`, then `positions.fillVacancy`, K7.6.1, X8.4.2).
- Openings are counted by season, level, rung and reason (`coachOpenings`, E2.3.4 acceptance 1, 2 and 4). `coachEntrants(world)`
  sizes the `coach_staff_entry` cohort (E2.3.4 rule 5).
- State lives in `LiveWorld.systemState` under `world.turnover.coaches`; the step digest carries the head count and the sum of
  confidence so the pass hash covers it.

Decisions:

- TO-11. Candidates are seen through the public record only: the win share of the teams they served over `coach.recordSeasons`
  seasons, their rung and side, and seasons on the same staff (`coach.tieSeasons`, `coach.tiePerSeason`) standing in for X7 edges.
  No labels, references, interviews or scheme families yet (X2.2, X7, E2.4.3 and K2.5.2 are unbound off-screen).
- TO-12. No contracts or cap (TO-04): firing costs nothing (money factor 1), offers carry no pay, deals are lengths only
  (`contract.staffMaxYears`). Every head coach counts as hired by his general manager (GMs are never turned over, TO-06).
- TO-13. No health (E8) or wealth (E6.9.2) state off-screen: those retirement terms are 0. Imported people use age and years out only.
- TO-14. Not yet: lateral moves (E2.3.4 rule 1, needs the E2.5.2 situation judgment and pay), permission windows and tampering
  (C11, `early_contact_coach`), position coach grading below coordinators, the president forcing a college firing (K8.5.1).
- TO-15. The cohort runs at the season point, before the offseason's exits are known, so `coachEntrants` reads the larger of last
  offseason's exits, its bottom-rung demand, and the retirements the coming offseason expects. Players who left football in the
  last two seasons (up to `coach.formerPlayerMaxAge`) can start at rungs 0 to 2 (catalogue `job:outside.former_player`).
- TO-16. The user's own team and seat are left to the career module: the step never reviews, retires or fills for the user.
- TO-17. The career event types (market `coach_fired`, `coach_retired`; staff `staff_hired`, `staff_fired`; positions
  `interim_named`, `staff_released`, `staff_followed`, `job_opened`, `promoted_within`) are marked compactable, which the world
  registry refuses (X2.4.1 rule 4: career is never compacted). `COACH_EVENT_TYPES` registers them with `compactable: false`;
  the fix belongs in the career modules. They have min tier 1, so tier 2 and 3 teams record nothing (X13.1.1).

## Permission to interview and the head interview staff plan (permission.ts, coaches.ts)

- The user's applications ask his club first (C11.6.1, L4.2.1). Pro: permission is needed while he is under contract; a club may not block a head coach or bona fide promotion interview, and may refuse a lateral one (F-coach-exit-0001 to 0004, Verified). College has no permission system; buyouts do that work (F-coach-exit-0007, 2 of 3). A refusal ends the application as `denied`; the chair goes back to the AI search.
- `user.lateralRefuseShare` is 1: no count or share of refused lateral requests exists; sources say clubs use the right "almost every offseason" (F-coach-exit-0006). **Flagged: Assumption for the number.**
- AI moves need no refusable permission: staff searches promote from the own staff or hire from the unemployed pool, and head searches cannot be blocked. The candidate window (E2.3.1) is not applied to the user: his chairs are held and applied for in the offseason, when it is open.
- E2.4.3 staff segment: in head searches every candidate (the user by `nameStaffPlan`, AI candidates by the colleagues `newStaff` would bring) is scored on the share of named coaches who would truly come (tie with him, active, not a head coach elsewhere, the X8.4.1 follow draw on the key `newStaff` uses for that chair), with the bluff penalty. It is one of the six equal segments (`coach.headSegments`); the work and fit blend stands for the other five. This changes AI head hires, so world hashes move.

## Keeping, cutting and re-signing veterans (2026-11-26)

Longer sourced contracts (PC-14) showed clubs cutting most veterans one season into multi-year deals, with one club's
cash at $375.8M against the $301.2M cap once the accelerated guarantees landed. Causes found and fixed:

- TO-18 (Assumption: the reading). The contribution table's wins per ISS point is `gm.winsPerIss` times a position weight
  from the sourced pay scale (`contracts.positionValueWeights`): the mean cap share the above-median players at a position are
  paid over the median player, over its roster-mix mean. QB about 3.2, LS about 0.04. Before this, a better quarterback was worth
  no more per grade point than a better guard, so every highly paid quarterback, receiver and edge looked overpaid. This stands in
  for the J14.6.1 table until the engine batch runs exist; the general managers' own `positionValues` still spread it.
- TO-19. At the cutdown (with contracts bound): this season's pay is spent either way, since the market has closed and PC-13
  spends the owner's budget on whoever is kept, so the cutdown weighs only later years' pay and guarantees. A player signed this
  cycle has no contract until the contract year opens after the cutdown, so he carries the deal he is about to sign (a pick or
  undrafted rookie: the rookie length at the minimum; anyone else: his C8.3.1 market line). Before this he looked free.
  The cap binds: `capState` gives this year's team salary if everyone is kept and what each cut changes it by (salary saved
  less every guaranteed salary still owed, which a release brings into this year, CBA Art. 13 s.6(d)(iv), read in the primary
  text, Rulebook only), and `gm.cutdown`'s repair pass (K7.4.1 rule 2) keeps a cut whose guarantees would break the cap.
- TO-20. After the cutdown the players just cut are free at once (C8.3.2; vested veterans in the real league, waiver claims for
  the rest, not split here). Clubs in the waiver order (worst record first, C5.5.1) sign one who beats the lowest-scored player
  they kept at his position by `roster.claimMargin` (K7.3.1 rule 3), priced at his market line, with cap room after the swap,
  and release that player. One signing per club per pass; a club that passes is done. He signs as a `free_agent`, so the
  contracts step counts his suitors and prices him by PC-12. The kept players and the new man are scored as at the cutdown
  (TO-19). Before this, every player cut waited a full year for the next market. The first version needed a limit of 2 a club
  (`street.signingsPerClub`); TO-31 removed it.
- TO-21 (Assumption: the cap of 4). A look at a rostered player, or at a veteran out of work, pools his seasons of film
  (one season's look for each of his credited seasons plus one, up to `grade.pooledSeasonsMax`), by the D6.1.1 precision-weighted
  update. At 4 the look's sd is half a one-season look's, about D6.4.1's prior sd of 6 for an established starter. Before this,
  each season was one fresh look with sd about 11, so a veteran rated a star one year looked ordinary the next.
- TO-22. A club's look updates the D6.4.1 prior instead of replacing it: prior mean the census mean at the position among the
  players rostered at the club's level (D6.4.1 `positionLevelMean`, a population average, never one player's value; split by
  TO-24), prior sd
  12, 8 or 6 by film (none, some, established). Lucky looks at undrafted players no longer beat known veterans by chance. The
  public look keeps no prior (it sets pay rank within a position, where a common prior would not reorder anyone of the same
  information).

### Second pass: clubs value, sign and re-sign on their own numbers (TO-23 to TO-31)

Tracing the veterans still cut showed that most were better than the players kept, both truly and by the club's own grade,
and lost on cost: the club had paid them far above its own value of them. Causes found and fixed, in the order found:

- TO-23 (D6.1.1). Pooled film is the same film: each season's look at a player is drawn once (its stream keyed by that season)
  and a pooled look is the mean of the seasons in the window, so next year's grade shares all but one season with this year's.
  TO-21 drew the whole pool afresh each year, which reshuffled near-equal players at every cutdown.
- TO-24 (D6.4.1, "unbiased across the population"). The prior mean is the position and level average of the population the
  public facts place a player in: a player with no credited pro season against the rostered players with none (the camp's
  rookies), anyone else against the rostered veterans. TO-22's single census graded every undrafted rookie near an average
  veteran.
- TO-25 (D6.4.2; Assumption: `grade.filmSnapsPerSeason` 300). A filmed player is graded snap by snap: his own club from its game
  film (`game_film`), another club from opponent film (`opponent_film`), the public from a charting service
  (`grading_service`), each over 300 snaps a season. It replaces the season-stats look (`grade.rosteredUnits`, removed), whose sd
  of 11 a season left a veteran's public percentile, and so his C8.3.1 price, mostly noise, and left clubs not knowing their own
  players.
- TO-26 (GM-18; Assumption: the reading). A player's wins above replacement follow the sourced pay scale's shape (PC-11): the cap
  share at his public percentile less the share at replacement, at the same average rate per ISS point between the 10th and 90th
  percentiles as the linear table (`ContributionTable.winsAbove`). One rate per point valued a star like two average players,
  so every contract on the real, steeper scale looked overpaid a year later.
- TO-27 (K7.2.2 rule 5). The going rate reads each signing with the league's estimate (the public grade), not the signing club's:
  the club that wins a player rates him highest, so its own estimate made every market contract look fair on the day it was
  signed. Cost and the rate are pay above the minimum for his credited seasons, the price of a player worth zero wins above
  replacement (TO-26 measures value from the same floor). The walk-away number is then pay above the minimum.
- TO-28 (Assumption: the reading). Replacement level is the `gm.replacementQuantile` of every rostered player at the position
  in the league, as the club grades them. Read from the club's own few players, the lowest-graded at each position was
  replacement by definition, worth nothing, and any pay made him a cut.
- TO-29 (K7.4.2 rule 1, bible). A club signs a free agent only if his market price (PC-11, before suitors) is within its
  walk-away number. Signing the most valuable player at any price paid stars whatever the market asked.
- TO-30 (K7.4.1 rule 3, bible). Before the market opens each club decides on its players whose contracts ran out: one whose
  re-signing price (the scale share, PC-13) is above its walk-away number goes to free agency (`released`, reason
  `contract_expired`). Before this every expiring player stayed at the price the contracts step set, whatever the club thought.
- TO-31. No count limits street signings: each must beat the kept player by `roster.claimMargin` after dead money, at the market
  price within the cap (TO-20). With TO-23 to TO-30 in place, lifting the limit moved the all-tier rate from 32.0 to 30.7 percent.
- TO-40 (numbered high to stay clear of open branches; F-draft-circuit-0004/0005 Verified, the rule is the career's DC-02). Other clubs'
  staffs work the draft circuit (circuit.ts). The roster cycle's grade context gets the draft pool and the drafting clubs; every
  drafting club except the user's (which runs its own circuit in app-services) sends each coach, day by day, to the pro day richest
  in his groups' prospects, one place a day, on the one pro day calendar both sides draw. Each staff look is one workout
  (`grade.workoutUnits`), pooled with the club's film look by precision before the prior. Nothing is stored; a club's schedule is
  worked out once per grade context.
- TO-41 (F-draft-circuit-0001/0002 Verified, 0010 2 of 3, 0012 Verified, 0013 Verified, 0015 Verified; the career's DC-05, DC-08 to DC-10). AI
  clubs' facility visits (visits.ts). Every drafting club but the user's brings in its own habit of non-local prospects
  (`clubVisitCount`: one draw per club, kept every season, from 64 reported club counts, WalterFootball 2025 and PFN 2026, capped at 30), the top of its own board before the visits, and sees every local prospect (college or hometown in
  its metro, `isLocalTo`) at an uncapped local day, where locals also work out (one more workout pooled). Each seen prospect is
  interviewed on the DC-09 lines (board work, bad-play review, the incident), one D6.4.2 interview unit per key, at
  `grade.aiSkill`, no lean on attributes and the DC-10 lift on presented facets. A visit adds no whole-player look (no drills,
  DC-05): the mental attributes the position works are a part of the whole value (each 1/n of the worked mean), so the
  interview updates that part only. The prior splits the whole value into that part (prior mean the draft pool's mean of those
  attributes at the family, variance k/n of the prior, attributes taken as alike and independent) and the rest, and the film or
  workout look and the interview look are combined over both (`partUpdate`, exact for that model; with no interview it is the
  plain update). Character looks are kept (`GradeContext.interview`) but nothing in the world reads them yet: no sourced size
  for how character moves a board. Measured: not yet (the new test only checks counts, determinism and narrowing).
- PC-15 (contracts README). After founding, new money is not scaled up to the owner's budget; a club with room front-loads its new
  multi-year deals, so later years cost less to keep.

Measured on the trimmed test world (8 pro clubs, eight offseasons,
`RELEASE_RATES=1 RELEASE_SEASONS=8 npx vitest run packages/world/test/contracts/tools/release-rates.test.ts`), against
OverTheCap 2011-2021 veteran deals of two or more years (facts/release-rates.json, F-release-0001..0006, 1 of 3). The cohort
is now each offseason's new deals; founding contracts (invented terms part way through) are left out.

| | PR 291 | First pass (TO-18 to TO-22) | Second pass | Real |
|---|---|---|---|---|
| Club-years over the cap | 1 of 48 | 0 | 0 of 64 | 0 |
| Gone one season in, pay tier 0-0.5 | 50.3% | 37.1% | 32.4% of 105 | 28.2% |
| 0.5-0.8 | 55.6% | 55.6% | 29.1% of 86 | 15.2% |
| 0.8-0.9 | 75.0% | 45.5% | 71.4% of 7 | 8.2% |
| 0.9-1 | 60.7% | 61.4% | 20.3% of 69 | 5.7% |
| All tiers | 55.6% | 49.1% | 29.2% | 19.4% |
| Top tier gone, signed again within the run | 28 of 49 | 22 of 42 | 9 of 14 | 77.3% within a year |

The first two columns used six offseasons with founding contracts in the cohort. The 0.8-0.9 tier holds a handful of deals in an
8-club world. Spotrac's count (The Ringer, free-agent deals 2011-2015, F-release-0007..0010) is higher than OverTheCap's because it
counts full seasons served (a player cut during his second season served one); the world, with no in-season cuts of veterans,
matches OverTheCap's count.

Still above real, most in the middle tier. What is left: low-paid veterans near replacement lose to young players whose projected
growth (D7 expectations in the horizon) outweighs a small salary, and the 8-club world prices the best of a handful of players at a
position as the league's best. Nothing here is tuned to hit the targets.

## Boss reviews of assistants (staff-review.ts, 2026-11-29)

S4.3.2 and S4.5.1 (K6.5.2): at the coach offseason, after the main and unit reviews, every assistant whose staff work was graded this season (the career staff work week, read through the binding's optional `workRecord` port) is reviewed by the holder of the seat above him. One season below the boss's standards floor reduces his role; a second under the same boss and he is not renewed (his chairs open as `released`, an AI assistant goes to the coach pool, the user's exit goes on his job-security record with role `assistant`). The user's evaluations (areas, overall, decision) are kept in `userSecurityOf(world).reviews`. A user head coach decides his own staff, so his assistants are not reviewed here. Worlds without the port (history runs) review nobody and keep their hashes.

- SR-1 (Assumption) boss facets at the middle (50), no beliefs, profile drawn on the staff work week's stream.
- SR-2 (Assumption) trust reads the bible's stranger start (20): no boss-to-assistant trust is stored for world staffs yet.
- SR-3 (Assumption) duty families weigh equally.
- SR-4 no promotion, raise, breach or term limit is decided here.
- SR-5 an assistant with no held seat above him at the review is not reviewed; his work counts as seen.
- SR-6 (Assumption) the job's standard: each area is placed against that duty family's spread in the competition that season and the overall against the spread of the same job title (at least 5 holders on 3 staffs), back on the competition's pooled scale. Before it, boss-only families sat at the neutral 60 and truth-graded ones at 80-90, so one floor cut plan-slice-only seats (rung 6) every year and almost never coordinators or taggers.
- SR-7 (Assumption, fitted) the boss's read of the season: a normal error, coach-ai boss `season_read_sd` 20 points, on the overall he acts on. Fitted with `floor_base` 45.5 (floor 60.5 at standards 50) to 4.3% not renewed per review and to the tally's after-losing let-go rate being about twice the after-winning rate (10 of 34 firings after 6 of 36 losing team-years). Not modelled: 6 of 34 real firings came after one season on the staff, which the two-season rule cannot produce.
- SR-8 offensive and defensive coordinators answer to their unit (TO-32), not the staff-work floor: a low review reduces their role only. All 11 OC/DCs fired by head coaches who stayed after the 2024 and 2025 seasons had a unit that did worse than the year before (F-assistant-review-0016, `research/assistant-departures/coordinator-units.md`); the families a boss grades them on sit at his neutral mark (SR-1). Special teams coordinators stay under the floor.
- SR-9 (`coach.foundingSameBossShare` 0.75, from the tally's 197 of 790 slots emptied a year, 1 of 3, upper bound) founding history: at the world's first review an assistant has a last season under the same boss with that chance, read as a holder drawn from the job's spread plus the read error. Without it the first review let nobody go and the second met 93% same-boss pairs (about 65% later) and let go 8.2%.
- Measured bar (own tally, `research/assistant-departures/`): NFL head coaches who stayed let go about 4.3% of assistant slots per offseason (34 of 790, 12 teams, 2022-2025; upper bound 6.1%; F-assistant-review-0012, 1 of 3, 95 of 197 departure reasons unknown). Firings are 17.3% of departures (0013). No sample team had two losing seasons in a row, so the two-season rule is neither confirmed nor refuted. Calibration: `research/assistant-departures/calibration.md`. A second count from league-wide trackers (F-assistant-review-0014, 2.7-3.5%, a floor because trackers miss about half the firings) agrees but does not confirm. Coordinator slots: 9.9% a year (0015), the target for boss reviews and K7.6.1 unit reviews together.
- Real-world basis: `facts/assistant-review.json`. Release timing right after the season is Verified (F-assistant-review-0008). The boss module's `floor_base`, `floor_slope` and the "two low seasons" rule (S4.5.1) have NO source: no measured share of assistants let go by a retained head coach was found (rows 0001 to 0005 give coordinator and assistant turnover from all causes, 1 of 3 each). Flagged.

## AI draft trades and future picks (draft-trades.ts, thread "Add AI draft trades and FA moves", 2026-11-29)

- DT-01 (C7.2.3, K7.3). Before each AI pick, a club picking later may move up into the slot; the buyer with the largest grade gap wins, ties to the earlier slot. The world's moves step and the live draft room use the same rule. The user's club never trades here (only in the room, LD-06). Each trade emits `draft_pick_traded` (public).
- DT-02. The buyer moves up when his top player stands `draftTrade.moveUpGradeGap` above the player the public board expects at his own slot and the public board ranks that player inside `draftTrade.goneBeforeFactor` times the selections between the clock and his slot (he fears losing him). Assumptions.
- DT-03. The club on the clock moves down only when its top `draftTrade.moveDownAlikeCount` players sit within `draftTrade.moveDownAlikeBand` of each other (rule 2 "several players it grades alike"). Assumptions.
- DT-04. The price is the pool chart value of the slot times 1 + `draftTrade.premium`. The buyer pays with his own pick, then his next picks this year, then future years' (earliest year, earliest round first), at most `draftTrade.maxPicksInPackage` picks. F-dmkt-0013 (22.2 percent over published charts, 1 of 3) is not used: the world prices on its own pool chart.
- DT-05. The ledger now runs to the C7.2.1 horizon (3 drafts ahead) instead of this year only. Future picks whose owner changed are kept in `systemState` key `draft_picks` (pick id to owner) and applied to every later draft's ledger, with the room's `pickOwners` on top. The chart is `poolChart` (LD-02's, moved here so room and world price alike).
- Calibration (2026-11-29): `goneBeforeFactor` is the binding knob (at 1 almost every buyer failed it; the grade gap and band barely bind). At 3, a 32-club test world drafted 42, 23, 37 and 28 trades in four drafts, mean 32.5, against real 28 (2024, F-dmkt-0002 Verified), 43 (2023, 2 of 3) and 41 (2026, 1 of 3). Measure: `DRAFT_TRADES=1 DRAFT_TRADES_SEASONS=4 npx vitest run packages/world/test/turnover/draft-trades.test.ts`. Flagged: the knobs are assumptions fitted to one target; round-by-round shares (2024: 5 / 11 / 12 by day) not yet compared.

## AI tags and tenders, the user's early contacts (thread "Add AI draft trades and FA moves", 2026-11-29)

- AK-01 (C8.1.1, CBA Art. 8 to 10). After `letWalk`, `keepTerms` sets terms on the expiring players an AI club keeps; the moves step posts each as `player_terms_agreed` (public) and the contracts step opens a one-year contract at the tag or tender salary. Players kept with no terms re-sign at the market as before (TO-30). The user's club is skipped (his own window, FM-06).
- AK-02. An exclusive-rights player his club keeps gets the ERFA tender (one-year minimum) when its walk-away number covers it. A restricted player the highest RFA level (first round, second round, original round, right of first refusal) whose one-year salary his club's walk-away number pays for. The world keeps no draft round on a person, so the original-round level returns no pick (FM-03). Real tender counts read 2026-11-29 (1 of 3 each): 2015 34, 2019 34, 2020 33, 2021 26, 2023 13 (plans/research/ai-draft-trades-fa-sources-2026-11-29.md).
- AK-03 (C6.4.3). At most one franchise tag a club a year, on the unrestricted player whose market line stands highest against his tag, when the line is at least `aiKeep.tagMarketShare` of the tag (top-five salary average at his position, or 120 percent of his prior salary) and his walk-away number covers the tag. Target F-dmkt-0014 (15, 10, 8, 6, 9, 2, 4 in 2020-26, Verified). No transition or exclusive tags from AI clubs yet. First measure (full app world, 2027-29): 0 tags and 0 RFA tenders a year, explained by AK-04.
- AK-04 (X10.2, X8.4.3). Founding players start with 0 accrued pro seasons (founding people carry no past), and `advanceCounters` adds one a year, so nobody is restricted before year 4 or unrestricted before year 5 and every expiring player in the first years is exclusive-rights. That is why the first 3-season measure gave 0 tags, 0 RFA tenders and 400 to 575 ERFA tenders. Tag and tender counts are read only after the founding window (the first 5 seasons, X10 rule excluding them from calibration).
- OS-01 (C8.1.1 rule 4, CBA Art. 9 s.3). After the AI tenders post, each AI-tendered restricted player may draw one offer sheet: every other AI club (not the user's) offers his market line, above the tender, and signs when its walk-away number tops the offer by `aiKeep.offerSheetMargin` plus `aiKeep.offerSheetPickMargin` divided by the compensation round, and the offer fits under its cap. The best ratio wins (one sheet at a time, Art. 9 s.3(d)). A club that no longer holds its pick in that round of this year's draft cannot sign (s.3(c)).
- OS-02 (Art. 9 s.3). The prior club matches when the offer is within its own walk-away number: he stays at the offer's terms (`player_terms_agreed` kind `offer_sheet_matched`, replacing the tender). Otherwise he joins the new club (`player_signed` and `player_terms_agreed` kind `offer_sheet`) and the new club's pick in the compensation round of this year's draft goes to the prior club (systemState `draft_picks`). Real rate: offer sheets are rare (2006 two, 2010-13 one, Emmanuel Sanders, matched), research file plans/research/ai-keep-offer-sheets-2026-11-29.md; target 0 to 1 a league year (1 of 3).
- AK-05 (CBA Art. 9 s.2(b)(iv), read on overthecap.com 2026-11-29, primary text). From 2023 the qualifying-offer amounts rise each year by the cap's percentage increase, so a world year with no tender table takes the last sourced table (2026) times the world cap ratio (league `marketRules` `capRatio`). Before this, every year after 2026 had no table and no AI club could tender a restricted player. Measure 2027-31 (before the fix, tender table missing): tags 0, 0, 0, 12, 27, so `aiKeep.tagMarketShare` 0.9 tags too many once unrestricted players exist (real 2 to 15); recalibration open.
- OS-03 (Art. 9 s.3). AI clubs bid on the user's tendered restricted players too. When the user's market opens the
  league year, `offerSheetPreview` reads the sheet each other club would sign (the same `offerSheet` rule as on AI
  clubs' players; read only, nothing logged) and the free agency screen asks him to match (he stays at the sheet's
  terms, which must fit under the cap) or let him go (he joins the new club; the user's club takes the tender's pick).
  His answers ride in `UserBoards.offerSheets` and settle in the moves step after his kept players' terms post. A sheet
  left unanswered is not matched: the right of first refusal lapses (Art. 9 s.3).
- OS-04. A bidder offers at least one dollar above what it reads the prior club would pay the player (the prior club's
  general manager profile and team needs applied to the bidder's own grade), since a matched sheet only ties up its cap
  room for the five-day match window (Art. 9 s.3). The first measure without this read gave 27 sheets in one league year,
  every one matched, against 0 to 1 a year in the real league. `aiKeep.offerSheetMargin` is then the share by which the
  bidder's own walk-away number must top that offer.
- AK-07. The franchise tag reads the position's top salaries in the league year just played, scaled to this year's
  cap (C6.4.3 rule 3, a one-year cap-percentage average: the world keeps only the contracts still active). Reading
  this league year's salaries before the market opened priced every tag near the minimum (top five DE salaries all
  $1.2M in a 75-player pool), so 21-30 clubs tagged a year.
- AK-08. AI clubs tender a restricted player only where his walk-away number tops the tender by `aiKeep.rfaTenderMargin`.
  Exclusive-rights tenders keep no margin, but the world tenders 220-480 a year against a real floor of about 36
  (F-dmkt-0017): the pool itself is too big, since world veterans sign mostly one-year deals (world-market-pay
  finding), not a keep-terms threshold. Flagged, not tuned.
- AK-09. With the tag priced from last year's salaries (AK-07), the walk-away test is what binds: only 1 to 4 clubs a
  year keep an unrestricted player worth his tag, so `aiKeep.tagMarketShare` is 0 and the world tags 1 to 4 players a
  year (mean 1.8) against 7.7 (2020-26, F-dmkt-0014; 2025 2, 2026 4). The gap is a missing mechanism, not a threshold:
  real clubs tag when long-term talks fail, and world clubs re-sign every kept player at his market line. Flagged.
- AK-10 (F-dmkt-0018: CBA Art. 10 s.2 plus PFN, SI, Fox Business). Clubs tag when long-term talks fail. A player whose
  market line tops his club's walk-away number over the line's years has failed talks; `letWalk` keeps him back when
  the club will tag him instead, and `keepTerms` tags him. The tag is one year, so the club weighs it against its
  one-year walk-away number, at `aiKeep.tagOneYearShare` of the tag. Probe 2030-33 (seeds c0ffee02, c0ffee03): at
  share 1.0 2.9 tags a year (up from 1.8 before failed talks counted), 0.8 6.5, 0.77 7.6 (range 0 to 12) against 7.7
  (range 2 to 15). The share below 1 is a calibration value (no source for the premium a club pays over its own read
  rather than lose a player for nothing). letWalk and keepTerms read one plan per club and cycle (`keepPlan`).
  Fresh run at 0.77 (seed c0ffee02, 2030-34): tags 8, 10, 11, 1, 11 (mean 8.2); RFA tenders 13 to 26; offer sheets 1 to
  2 a year, all matched (real 1.6, F-dmkt-0016).
  Re-fit to 0.96 (2026-11-30) after PC-16 (first contracts are rookie deals) raised tags to 12.3 a year at 0.77:
  probe 2030-35, seeds c0ffee02 and c0ffee03, 0.95 gives 9.0 and 7.0, 1.0 gives 7.7 and 5.3 (run at 1.0 on c0ffee03:
  6, 6, 4, 8, 4, 4).
- AK-06. `gmPolicy({ probe })` reports each AI club's best tag ratio and each tendered player's best offer-sheet ratio,
  so one measure counts tags and sheets for any threshold. Calibration only; play never reads it.
- TM-01 (C11.6.2, L8.2.5, FM-05). Other clubs' players the user's club reached before the window ride in `UserBoards.earlyContacts`; when the market opens the moves step commits each as the user's own act (`early_contact_player`, source user) into the compliance pipeline, so detection, cases and penalties are the league ladder's, as for AI general managers. The act is committed, never decided, and its gain is 0 wins.

## Acceptance runs (K7, 10/30/50 seasons)

`test/turnover/acceptance.test.ts`, skipped unless `GM_WORLD_ACCEPTANCE=10,30,50`. Results on the trimmed test world are in the PR.
Cap legality is measured with contracts bound (TO-19, `release-rates.test.ts`). Not measurable yet: trade counts (TO-04). Violations detected are now counted in the compliance state (TO-10), with no researched target. The undrafted share of pro
rosters depends on the size of the college world: the trimmed world sends too few players to the entry pool, so the number must be
read from a full-world run.

## Flagged (not triple verified)

All tuning rows in `params.ts` except `college.offersPerSignee` (bible K7.5.1, 2 of 3) are Assumptions (no source read), `grade.pooledSeasonsMax` and `grade.filmSnapsPerSeason` included. TO-26 and TO-28 read the pay scale and the league's rostered players as value shape and replacement: Assumptions. TO-18 reads the market pay scale (1 of 3) as position value: an Assumption. The release targets (F-release-*) are 1 of 3 each: OverTheCap and Spotrac disagree by definition (see above), PFF agrees in shape. The pro mean roster age settles near 28 in the trimmed test world;
it needs checking against a sourced D8 age band before calibration.

## For the integrator

- Coach turnover: bind `moves: turnover.movesStep(b, turnover.rosterMovesStep(b))`, pass `turnover.COACH_EVENT_TYPES` to
  `createWorld` beside `TURNOVER_EVENT_TYPES`, and size the `coach_staff_entry` cohort with
  `openEntryChairs: turnover.coachEntrants(world)`. New stream names `world.turnover.coaches`, `world.turnover.coaches.decider`
  and `world.turnover.coaches.cascade` (J13.2.1). Saves must carry `LiveWorld.systemState` (G-83).

- World barrel: `export * as turnover from './turnover/index.ts';`, register `turnover.PARAMS`, pass `TURNOVER_EVENT_TYPES` to `createWorld`.
- Composition root: bind `development: turnover.developmentStep(b)` and `moves: turnover.rosterMovesStep(b)` with
  `b = { content, rule, policy: turnover.gmPolicy() }`, where `rule(level, key)` reads the league rules then the rule set (as the world
  fixtures' `lookup` does).
- J13.2.1 stream catalogue: `world.frontoffice.gm` (scope: club, or 'college', club, head coach) and `world.frontoffice.draw`
  (scope: kind, general manager, key) are new stream names (CR-G76-3).
