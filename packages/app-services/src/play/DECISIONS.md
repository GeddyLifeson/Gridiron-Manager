# play/ decisions

CY-01 to CY-05 are in the header of `career-year.ts`. The desks add these. Every one is an ASSUMPTION
(status words of the fact register): none restates a real-world number, and each holds until the system named
takes it over.

| Id | Decision | Holds until |
|----|----------|-------------|
| CY-06 | Practice depth order is the world roster order inside each practice slot. World position codes fold into slots: ILB, MLB, OLB to LB; FS, SS to S; NT to DT; FB to RB; T and G stay. | The depth chart screen writes a team depth chart into the world (M2). |
| CY-07 | AI period leaders teach at the middle of the H3.5.1 range (`teachingTermOf(1)`) and write reports at evaluation skill 0.5. A period the user leads uses `userTeachingTerm(null)`. | K6 staff hidden values are bound to world staff. |
| CY-08 | A week the user leaves alone runs the staff standard week (`STAFF_WEEK`, 75 planned minutes in a 120-minute block, shells, no full-pads period). One practice per week. | The staff AI drafts the week (G-75, H1 weekly schedule). |
| CY-09 | The pro CBA work-rule checker is not run on a plan (it needs the week's held activities, which the save does not keep). Countable hours and coaching findings run. | The week schedule is kept in the career save. |
| CY-10 | The staff's eye is one evaluator (contributor id 0, line `own_staff`) at the median skill `skill.userTerm`, no lean. | AI staff evaluation skill and biases are bound (D6.4.3, K2). |
| CY-11 | Practice evidence: one item per player and attribute per practice; live and thud reps are `practice_full`, jog and walk reps `practice_walk`; units are reps taken. | D6 owner sets per-attribute visibility by period type. |
| CY-12 | Game evidence: the top of each practice slot's depth (22 starters plus K, P, LS) gets one `game_film` item of `GAME_SNAPS` = 60 units per game. | The season session records snaps per player. |
| CY-13 | Priors centre on the position mean of the team's own roster with the no-information sd (D6.4.1). | A position-and-level census (D13.2.2) is exported. |
| CY-14 | Recruiting acts with no staff id are taken by the program's head coach. | The recruiting board names a staff member per act (PR 257 commands). |
| CY-15 | The user's commitments to non-committable offers are answered as an AI program would (`aiAcceptsCommitment`). | The inbox carries the question (O1.2). |
| CY-16 | A queued act whose prospect's class is not being run that day waits for its class's next recruiting day; an act on an unknown prospect is logged and dropped. A rule-breaking act is refused unless `goAhead`. | - |
| CY-17 | Every season step runs the world's week through `SeasonPlay.onStep`, whoever drives the step (console, staff, bye, the app's worker pool). `onPrepare` plays the coming world week's games in the same pool first; a game not played ahead is played in place, so results never depend on the pool. | The world moves to its own worker (P2.1.2 phase 2). |
| CY-18 | The app saves the whole career year after each step; a write already queued takes the newest state, so a run of quick steps makes one write. | Saves are measured too slow for every step. |
| LR-01 | The world keeps one roster list per team; every roster engine list of a club writes back into it. | The world tells active, reserve and practice squad apart. |
| LR-02 | Pension credited seasons read the world's credited seasons; active games in the last accrued season read 0 (ASSUMPTION, A5.2.1). | The world counts game-day actives. |
| LR-03 | Injured = an open case in the world's health state; cleared = no known case "not cleared". Non-football injuries read false. | The health step marks non-football cases. |
| LR-04 | A world roster over the season limit after the deadline keeps the league in the offseason phase and lists the clubs over. | The AI front office makes the cutdown in the world. |
| LR-05 | A rule group missing any key in the league rules file is left out whole and named in `unsourced`, never filled with a guess (Q6). Pro 2026-11-29: practice squad (poach pay weeks), reserve (cutdown return designations, PUP/NFI windows), waivers (offseason claim period, standings switch week). | The keys are sourced and added to proleague_2026. |
| RM-01 | A club's L5.2.1 power arrangement is drawn once from the world seed and the club (stream `career.power`, career `bosses.generatePower`: club odds F-bosses-0001 1 of 3, T9.1.1 program default), as world money draws an owner's profile. Not stored: the same world gives the same arrangement. | The world keeps a `power` record per club (L5.2.1 outputs) and contract clauses (E3.8) change it. |
| RM-02 | L5.2.1 to roster engine arrangement: head coach holds the roster = coach final say; general manager (or split kept by him) = gm final say; split kept by the owner = split to owner; owner or executive = owner final say. A contracts field held by someone else becomes a clause on the signing, claim and trade moves. | - |
| RM-03 | A user who is not the club's head coach decides no roster move: every move is a request (S3; the head coach's own fields are the list, the chart and elevations). | S3 seat rights reach the roster screens. |
| RM-04 | A seat fixture with no day (an unscheduled postseason pairing) gives no roster week: no deadline markers and no list lock until it has one. | - |
| RB-01 | The recruiting board reads the context of the world's last recruiting day for the user's program, kept on the desk and not saved; after a start or load the board waits for the next recruiting day. | The world exposes its recruiting context outside the pass. |
| RB-02 | Board rights from T4.4.1: the head coach holds every verb; from rung 4 the user's own are evaluate, contact and visit, offers and plans are suggestions; below rung 4 all are suggestions. | - |
| RB-03 | Withdraw, committable changes and the queue tab are not taken by the desk yet; the host ignores them. | The desk takes T4.4.4 acts. |
| OD-01 | The user's lists are queued during the offseason window (world week 0, before the first step) and the world's moves step takes them all at once: the draft board stands in for picking on the clock, and the signing list for the market's rounds. No live pick clock or in-draft trades yet. | The draft runs live through the league draft event (G-34, PR 268's commands) in the window. |
| OD-02 | A user below head coach gives his lists as a voice (advise), the same blend as a head coach without final say; the extra step through his head coach (M3.6.2 rule 4, S3) does not lower the weight yet, and his list is not limited to his own side of the ball. | S3 seat area filter and a head-coach relay weight, sourced. |
| OD-03 | Power holders map from the career arrangement to the front office's: athletic_director reads as executive and an unused field as the general manager (a pro club has neither). Signings follow `final_say_roster` (M3 "signings"), the draft `final_say_draft`. Contract terms (`final_say_contracts`), re-signing and tags are not on the desk yet. | E3 contract terms on the free agency screen. |
| OD-04 | Entry prospects carry no staff grade cell yet, so the board shows "not watched" (MA-48); the consensus order is the public look (media boards) and the staff order is the club's observed grade, shown as order only. Needs, offers and the pick value chart are empty. | Scouting reports on entry prospects (M4) build grade cells. |
| OD-05 | The free agency screen shows the signing list (public facts: name, position, age, place on the list) while the offseason window is open, not the full market view: the world keeps no agent asks, rights classes, tenders or offers for its free agents, so those cells would be invented. The draft room's pre-draft board takes list moves (add, up, top, off) in place of picks and stances. | The world carries C8.3.1 expected contracts, rights and tenders for its free agents and a `FreeAgencyInput` adapter feeds the full market view. |

| CY-19 | While the user holds no job on the seat team (fired by the E4 reviews, or hired away), its games are delegated and the console calls none; `finishGame` refuses. | - (the real rule: a fired coach coaches no more games for the club). |
| CY-20 | The seat follows his job only at a new season: the team of his highest chair (head coach first). With no job, or a team the season content has no league for, the seat stays and is delegated (a year out). The world's coach offseason runs on the first pass of a season (turnover timing), so a chair taken in that window is coached from the season after. | The calendar runs the coaching offseason before the season session's first week. |

## Staff work week (staff-work-desk.ts, gap audit 2026-11-29 item 1)
- SW-1 Only the seat's competition runs the week: its games are the ones with film. Other competitions' staffs wait for a film archive of their own.
- SW-2 A boss's S4.1.1 facets sit at the middle (50) and he holds no beliefs until people carry X1 facets (as coach-state CS-3); his K2 profile comes from the world seed and his person id.
- SW-3 The ladder's S3.1.1 events are not written to the world log (types not in the world registry); the desk keeps the record per person and duty family in `career.staffWork`. CR to the schema integrator to register LADDER_EVENT_TYPES.
- SW-4 An AI staff member's accuracy comes from his hidden K2 evaluation z (ladder `ai.*` params, Assumption).
- SW-5 Snap-by-snap assignment truth is not on film; snap counts come from film, marks from the seed.
- SW-6 Practice duties (charts, signals, video, scout period) have no practice record to grade against yet and use the ladder's seeded stand-in truth.
Real-world basis: facts/staff-week.json F-staff-week-0001 to 0006 (Verified; quotes read through the cloud web fetch summary).

## Draft circuit (draft-circuit.ts, gap audit 2026-11-29 item 4)
Real rules: facts/draft-circuit.json F-draft-circuit-0001 (30 facility visits), 0002 (locals uncapped), 0003 (visits end 8 days before the draft), 0004 (pro days 52 to 21 days before the draft), 0005 (assistants work pro days and private workouts; grades go to the head coach and GM). All Verified.
- DC-01 One place a day per coach: a pro day, a private workout or a facility visit takes the day (the circuit is laid out as days before the draft inside the offseason window).
- DC-02 AI assistants on the user's club fill their days with the pro days richest in their groups' prospects (head coach: all groups; coordinator: his side). Other clubs run no circuit and keep the world's own look (turnover gradeContext). The circuit opens once a league year, at the end of `runOffseason` or on first use.
- DC-03 Local prospects (uncapped visits, 0002) wait for club and school geography in the world; every visit counts against the 30.
- DC-04 Private workouts run after the last pro day up to the eve of the draft: the NFL "at any location" date was not readable (0003 notes).
- DC-05 A facility visit adds no grade evidence (no drills allowed at visits, 0001 notes); it is a record for interviews, which are owed (mental and character looks).
- DC-06 Every look is one workout-class item of `predraft.testingSessions` sessions at the median evaluation skill (`skill.userTerm`, as CY-10); the prior is the public look at no-film width. Pro days and workouts time the forty (`predraft.measureForty`).
- DC-07 The user's grade is his own hand-in on the decimal scale, only for prospects he watched; the staff's board orders graded prospects by the mean of their graders' grades. The front office reads it as `UserBoards.staffDraft`: `decide` when the head coach holds the draft (L5.2.1), blended at weight 1; `advise` otherwise, at the GM's coach voice weight; the user's own list applies after it.
