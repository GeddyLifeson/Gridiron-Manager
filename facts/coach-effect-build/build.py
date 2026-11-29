# Builds facts/coach-effect.json: how much a coach changes player development (D7.3.1 teaching multiplier).
# Status is computed here the same way packages/schema computeStatus does; the lint re-checks it.
import json, os
D = '2026-11-29'

def src(citation, locator, group, quote, how='primary text', primary=False, value=None):
    s = {'citation': citation, 'locator': locator, 'dateRead': D, 'howRead': how, 'independenceGroup': group, 'primary': primary, 'quote': quote}
    if value is not None: s['value'] = value
    return s

def status(r):
    read = [s for s in r['sources'] if s['howRead'] != 'model knowledge']
    if not read: return 'Unverified'
    vals = [s['value'] for s in read if 'value' in s]
    if 'value' in r and any(v != r['value'] for v in vals): return 'Conflict'
    g = {s['independenceGroup'] for s in read}
    prim = any(s['primary'] and s['howRead'] == 'primary text' for s in read)
    if len(g) >= 3: return 'Verified'
    if prim and len(g) >= 2: return 'Verified'
    if prim: return 'Rulebook only'
    return '2 of 3' if len(g) == 2 else '1 of 3'

CFR = 'Chetty, Friedman and Rockoff, "Measuring the Impacts of Teachers I: Evaluating Bias in Teacher Value-Added Estimates," NBER Working Paper 19423, 2013; published American Economic Review 104(9), 2014 (https://www.nber.org/system/files/working_papers/w19423/w19423.pdf)'
HR = 'Hanushek and Rivkin, "Generalizations about Using Value-Added Measures of Teacher Quality," American Economic Review 100(2), 2010, 267-271 (https://hanushek.stanford.edu/sites/default/files/publications/Hanushek%2BRivkin%202010%20AER%20100%282%29.pdf)'
HBBL = 'Bloom, Hill, Black and Lipsey, "Performance Trajectories and Performance Gaps as Achievement Effect-Size Benchmarks for Educational Interventions," MDRC Working Paper, 2008 (https://mdrc.org/sites/default/files/full_473.pdf)'
LIP = 'Lipsey et al., "Translating the Statistical Representation of the Effects of Education Interventions Into More Readily Interpretable Forms," IES NCSER 2013-3000, November 2012 (https://ies.ed.gov/ncser/pubs/20133000/pdf/20133000.pdf)'
BERRI = 'Berri, Leeds, Leeds and Mondello, "The Role of Managers in Team Performance," International Journal of Sport Finance 4(2), 2009, 75-93 (abstract: https://ideas.repec.org/a/jsf/intjsf/v4y2009i2p75-93.html)'
CROFT = 'Croft, Paulson, Stokowski, Berri and Mondello, "The player makes the coach: Exploring player development among Division I basketball coaches," International Journal of Sports Science and Coaching, 2023, doi 10.1177/17479541221146384 (abstract via Semantic Scholar API)'
CARL14 = 'Russell A. Carleton, "Baseball Therapy: Beware the Genius Tag for Coaches," Baseball Prospectus, 2014-05-20 (https://www.baseballprospectus.com/news/article/23626/baseball-therapy-beware-the-genius-tag-for-coaches)'
CARL13 = 'Russell A. Carleton, "Baseball Therapy: What is a Good Pitching Coach Worth?," Baseball Prospectus, 2013-04-22 (https://www.baseballprospectus.com/news/article/20317/baseball-therapy-what-is-a-good-pitching-coach-worth/)'
PITTS = 'Pitts and Evans, "Manager impacts on worker performance in American football: Do offensive coordinators impact quarterback performance in the National Football League?," Managerial and Decision Economics 40(1), 2019, 105-118, doi 10.1002/mde.2985 (abstract: https://ideas.repec.org/a/wly/mgtdec/v40y2019i1p105-118.html)'
BF = 'Berry and Fowler, "How Much Do Coaches Matter?," MIT Sloan Sports Analytics Conference 2019 research paper (https://cdn.prod.website-files.com/68d6be744d7efccc2207f571/68d6be744d7efccc2207faa9_Do-Coaches-Matter.pdf)'
MSSW = 'Muehlheusser, Schneemann, Sliwka and Wallmeier, "The Contribution of Managers to Organizational Success: Evidence from German Soccer," Journal of Sports Economics 19(6), 2018, 786-819 (working paper: https://www.wiso.uni-hamburg.de/fachbereich-vwl/professuren/muehlheusser/archiv/footballmanagersmuehlheusser2411.pdf)'
KOSCH = 'Koschmann, "How Coaching Ability Moderates Player Incentives to Perform: A Hierarchical Bayesian Approach of the NFL," Journal of Sport Management 33(4), 2019, 331-342, doi 10.1123/jsm.2018-0117 (abstract via OpenAlex API: https://api.openalex.org/works/doi:10.1123/jsm.2018-0117)'
BRAD = 'J.C. Bradbury, "The Mazzone Effect Revisited," The Baseball Analysts, 2005-03-17 (https://baseballanalysts.com/archives/2005/03/the_mazzone_eff_1.php)'
BUZZ = 'Buzzacchi, Caviggioli, Milone and Scotti, "Impact and Efficiency Ranking of Football Managers in the Italian Serie A: Sport and Financial Performance," Journal of Sports Economics 22(7), 2021, 744-776, doi 10.1177/15270025211012053 (accepted manuscript: https://iris.polito.it/bitstream/11583/2897632/1/ItalianFootballManagers_accepted_share.pdf)'
OWN = 'Gridiron Manager recomputation: Berry and Fowler RIFLE method (rifle.py) on nflverse games.csv (https://github.com/nflverse/nfldata), cfbfastR-data FBS schedules (https://github.com/sportsdataverse/cfbfastR-data) and Wikidata head coach (P286) of college team-season items (query.wikidata.org), facts/coach-effect-build/college-vs-pro/measure.py, run 2026-11-29'
BELL = 'Bell, Brooks and Markham, "The performance of football club managers: skill or luck?," Economics & Finance Research 1(1), 2013, 19-30, doi 10.1080/21649480.2013.768829 (open copy: https://centaur.reading.ac.uk/30997/1/21649480%252E2013%252E768829.pdf)'
MIT = 'MIT Sloan, "Coaching matters," Ideas Made to Matter (https://mitsloan.mit.edu/ideas-made-to-matter/coaching-matters)'

rows = [
 {'id': 'F-coach-effect-0001', 'level': 'both', 'domain': 'measured-rate',
  'statement': 'In school teaching, one standard deviation of teacher quality (value added) moves a student\'s yearly test score by about 0.11 to 0.16 student standard deviations: about 0.15 to 0.16 in math and 0.11 to 0.12 in reading.',
  'value': '0.11-0.16', 'unit': 'student SD per teacher SD per year', 'validFor': 'US grades 3-8, 1989-2009 data',
  'sources': [
   src(CFR, 'Section on the standard deviation of teacher effects, Table 2 Panel B final row (sigma 0.163 math, 0.124 English, elementary)', 'chetty-friedman-rockoff', 'This method yields estimates of', primary=True),
   src(HR, 'p. 267, Table 1 summary of existing estimates', 'hanushek-rivkin', 'the average standard deviation for reading is 0.11 and for math is 0.15'),
  ],
  'usedBy': [],
  'notes': 'Two independent primary papers. CFR text read from the NBER PDF (pdftotext turns the decimal point into a colon, so the quote stops before the figures). HR quote verbatim from the AER PDF.'},
 {'id': 'F-coach-effect-0002', 'level': 'both', 'domain': 'measured-rate',
  'statement': 'A typical school year of learning, in grades 3 to 6, is 0.32 to 0.56 student standard deviations on nationally normed tests (grade 4 to 5: 0.40 reading, 0.56 math), so one standard deviation of teacher quality is worth roughly 0.27 to 0.31 of a year\'s gain.',
  'value': 0.3, 'unit': 'share of a year\'s gain per teacher SD', 'validFor': 'US grades 3-6, seven normed tests',
  'sources': [
   src(HBBL, 'Table 3, Average Annual Gains in Effect Size for Four Subjects (grade 4-5: reading 0.40, math 0.56)', 'bloom-hill-black-lipsey', 'Average Annual Gains in Effect Size for Four Subjects from Nationally Normed Tests', primary=True),
   src(LIP, 'Table 5, p. 27 (same seven tests, grade 4-5: reading 0.40, math 0.56)', 'bloom-hill-black-lipsey', 'Annual achievement gain: Mean effect sizes across seven nationally-normed tests'),
   src(CFR, 'teacher SD 0.163 math / 0.124 English, divided by the HBBL grade 4-5 gains 0.56 / 0.40 gives 0.29 / 0.31', 'chetty-friedman-rockoff', 'This method yields estimates of', how='dataset computed'),
   src(HR, 'teacher SD 0.15 math / 0.11 reading, divided by 0.56 / 0.40 gives 0.27 / 0.275', 'hanushek-rivkin', 'the average standard deviation for reading is 0.11 and for math is 0.15', how='dataset computed'),
  ],
  'usedBy': [],
  'notes': 'Lipsey 2012 shares an author with the 2008 benchmark paper, so both sit in one independence group. The 0.3 ratio is computed here from two independent teacher papers over one benchmark source. Children learning school subjects gain far more per year than pro athletes near their peak, so 0.3 is an upper bound for the game, not a target.'},
 {'id': 'F-coach-effect-0003', 'level': 'both', 'domain': 'measured-rate',
  'statement': 'In professional and college sports, most coaches show no statistically reliable effect on the improvement or productivity of the players they coach; a few coaches at the tails do.',
  'validFor': 'NBA 1977-2008, NCAA D-I basketball 17 seasons, MLB 1993-2013',
  'sources': [
   src(BERRI, 'abstract', 'berri-nba-2009', 'Most coaches, however, do not have a statistically significant impact on their players or their teams', how='secondary summary'),
   src(CROFT, 'abstract (80+ coaches, 28,581 player observations, absorbed regression)', 'croft-ncaab-2023', 'Results indicated that there were no substantial effects that most coaches significantly alter the productivity of the players.', how='secondary summary'),
   src(CARL14, 'reliable change index section, hitting coaches then pitching coaches (reliability in the .20s at 50 player-seasons)', 'carleton-bp', 'There does not appear to be any reliably measurable talent that hitting coaches have for inducing big improvements in the hitters under their care.'),
  ],
  'usedBy': [],
  'notes': 'Berri 2009 and Croft 2023 share Berri and Mondello as authors but are separate data sets (NBA, NCAA). Carleton adds of pitching coaches: "found roughly the same thing". Carleton warns this does not mean coaches do not matter: big-league players have done most of their development already.'},
 {'id': 'F-coach-effect-0004', 'level': 'pro', 'domain': 'measured-rate',
  'statement': 'NFL coaches measurably change the performance of the individual players they coach: better coaching ability goes with higher player performance, and individual offensive coordinators change quarterback development (elite and poor coordinators differ significantly), though coordinator characteristics (experience, background) predict little.',
  'validFor': 'NFL',
  'sources': [
   src(PITTS, 'abstract', 'pitts-evans', 'individual offensive coordinators do seem to play a role in quarterback development', how='secondary summary'),
   src(KOSCH, 'abstract (hierarchical linear model, NFL player performance data)', 'koschmann', 'on average, an increase in coaching ability is associated with higher player performance', how='secondary summary'),
  ],
  'usedBy': [],
  'notes': 'Two independent groups agree that NFL coaching changes individual player performance. The quarterback and offensive coordinator part rests on Pitts and Evans alone; their 2020 defensive coordinator paper (Journal of Sports Economics 21(5), doi 10.1177/1527002520916220) agrees but is the same group, and Evans et al. 2024 (American Economist, doi 10.1177/05694345241292611) studies other QB development factors. Searched OpenAlex, Consensus and the web on 2026-11-29: no other NFL coordinator or position coach study found. Berry and Fowler 2019 name coordinator and quarterback effects as untested future work. Pitts and Evans full text is behind the Wiley bot wall; effect sizes not read.'},
 {'id': 'F-coach-effect-0005', 'level': 'both', 'domain': 'measured-rate',
  'statement': 'Head coaches explain a share of the season-to-season variation in team point margin, and the share is larger in college football than in the NFL: 0.292 vs 0.231 over 1900/1922-2016 (Berry and Fowler), 0.15 vs 0.09 over 2001-2017 by the same method on other data (computed here). In points, one coach SD is about 4.6 points a game in FBS and 1.9 in the NFL (2001-2017), partly because college margins vary twice as much.',
  'value': 1.12, 'unit': 'college/NFL ratio of coach effect SD (sqrt of 0.292/0.231)', 'validFor': 'NFL 1922-2016 and 2001-2017, college football 1900-2016 and FBS 2001-2017',
  'sources': [
   src(BF, 'Tables 2 and 3, point margin prop: NFL .231, college football .292', 'berry-fowler', 'the estimated effects are larger for college football than for professional football'),
   src(OWN, 'results.json: RIFLE point margin, 2001-2017, 2000 permutations, effect size from 200 simulations per share step: FBS r2 .598 vs permuted .547, prop .147 (p < .001, 2011 team-seasons, 344 coaches); NFL r2 .463 vs .432, prop .093 (p .078, 543 team-seasons, 111 coaches); NFL 1999-2025 prop .108 (p .009). College/NFL SD ratio 1.26 (1.17 against NFL 1999-2025)', 'gridiron-rifle-recompute', 'cfb_2001_2017 prop 0.147; nfl_2001_2017 prop 0.093', how='dataset computed'),
  ],
  'usedBy': [],
  'notes': 'One study (MIT Sloan Ideas Made to Matter, Coaching matters, reports the same paper, so it is not a second source; Berry and Fowler 2021, Science Advances, doi 10.1126/sciadv.abe3404, is the same authors). Searched OpenAlex, Consensus and the web on 2026-11-29 for an independent college versus pro comparison: none found (Adler, Berry and Doherty 2012 and Maxcy 2013 study college coaching changes and efficiency only, with no pro comparison). Team results, not player development; kept for the bible open question whether college coaches should have a wider range. Second source is OUR OWN derived estimate (facts/coach-effect-build/college-vs-pro/measure.py), not a published study: Berry and Fowler\'s method reimplemented on different data (nflverse games with head coach per game; cfbfastR-data FBS scores; Wikidata head coach P286 of each college team-season, 97 percent of FBS-vs-FBS team-seasons covered 2001-2017, thin after 2017 so later years are left out). It is a separate analysis of the same question, so a reader may discount it; it agrees on direction (college larger) but finds smaller shares than Berry and Fowler in the modern window (their 1922-2016 NFL sample is longer and older), and the NFL share alone is not significant at 5 percent in 2001-2017 (p .078; p .009 over 1999-2025). Value 1.12 (Berry and Fowler) is kept; our SD ratio is 1.17 to 1.26. Mid-season coach changes: the season goes to the coach with most games (NFL) or the single Wikidata coach (college); dropping NFL multi-coach seasons gives prop .099. Sports-Reference refused automated requests and the Wikipedia API rate-limited, so neither was used.'},
 {'id': 'F-coach-effect-0006', 'level': 'pro', 'domain': 'measured-rate',
  'statement': 'The best and worst MLB pitching coaches sit a few tenths of a run per nine innings from average: about 0.15 to 0.45 runs of FIP for the best and worst coaches 1993-2012, and about 0.4 (starters) to 0.6 (all pitchers) earned runs for the best-known one, Leo Mazzone (against league ERA and FIP near 4 to 4.4, so roughly 4 to 15 percent).',
  'validFor': 'MLB 1991-2012',
  'sources': [
   src(CARL13, 'best and worst pitching coach effects on FIP table (coaches with 10+ pitcher-seasons, 1993-2012)', 'carleton-bp', "Mazzone's pitchers, on the whole, performed about a third of a run better (as measured by FIP) than we might have expected them to."),
   src(BRAD, 'regression table of Mazzone impact on park-adjusted ERA: all -0.625 (98 pitchers, 694 seasons), starters -0.412, relievers -0.676; controls for age, run environment, career quality and defense', 'bradbury', "having Leo Mazzone as a pitching coach lowered a pitcher's ERA by a little more than half a run"),
  ],
  'usedBy': [], 'notes': 'Performance levels, not yearly gain; Carleton\'s 2014 follow-up (F-coach-effect-0003) found these coach rankings unreliable. Bradbury measured one coach (the top tail), Carleton every coach; both are independent of each other. Bradbury reports Baseball Think Factory follow-ups that "largely confirmed" his result, not read here. Searched for a third independent pitching coach estimate on 2026-11-29 (OpenAlex, web): only fan polls and single-coach blog posts found.'},
 {'id': 'F-coach-effect-0007', 'level': 'pro', 'domain': 'measured-rate',
  'statement': 'In top European soccer leagues, a manager at the 80th ability percentile wins about 0.3 to 0.5 more points per game than one at the 20th, against averages of 1.26 to 1.41 points per game: 0.30 in the Bundesliga (18 percent of the average, the authors\' figure), 0.46 in Serie A and 0.38 to 0.55 in the Premier League (the last two computed here from raw manager estimates, which include noise). The very best managers sit about 0.5 to 0.7 points per game above the median or expected.',
  'value': 0.3, 'unit': 'points per game (80th vs 20th percentile, Bundesliga)', 'validFor': 'Bundesliga 1993/94-2013/14, Serie A 2010/11 to first half of 2019/20 (19 half seasons, sample 6), Premier League 2004/05-2008/09',
  'sources': [
   src(MSSW, 'introduction; section on manager fixed effects, cumulative distribution (80th vs 20th percentile, average 1.41 points per game)', 'muehlheusser-et-al', 'teams employing a manager at the 80% ability percentile gain on average'),
   src(BUZZ, 'Table 10 column II, OLS manager-dummy coefficients on points per match vs the median manager (37 managers); 20th and 80th percentiles computed here: -0.255 and 0.208, gap 0.46; Table 2 average 1.258 points per match (full sample 1998/99-2019/20)', 'buzzacchi-et-al', '0.473 points per match more than a team guided by a manager of median ability', how='dataset computed'),
   src(BELL, 'Table 2, actual minus bootstrap-expected points per game for 59 managers; 20th and 80th percentiles computed here: unweighted -0.21 and 0.34 (gap 0.55), weighted by games 0.07 and 0.54 (gap 0.47), managers with 38+ games 0.04 and 0.41 (gap 0.38)', 'bell-brooks-markham', 'Alex Ferguson and Guus Hiddink, equal on 0.72 more points on average per match than would have been expected', how='dataset computed'),
  ],
  'usedBy': [], 'notes': 'Team results under head managers, not development. Three independent author groups and leagues. The raw Serie A and Premier League estimates carry sampling noise that widens the spread, so the Bundesliga 0.30 is kept as the value; Buzzacchi et al. say their result is in line with Muehlheusser et al.'},
]
REASON = {'F-coach-effect-0005': 'Own recomputation added (Berry and Fowler method on nflverse, cfbfastR-data and Wikidata, 2001-2017); a derived estimate, not a published study.'}
FIRST = {'F-coach-effect-0004': '1 of 3', 'F-coach-effect-0005': '1 of 3', 'F-coach-effect-0006': '1 of 3', 'F-coach-effect-0007': '1 of 3'}
for r in rows:
    r['status'] = status(r)
    first = FIRST.get(r['id'], r['status'])
    r['statusHistory'] = [{'date': D, 'status': first, 'reason': 'First entry: sources read in the open-network cloud environment.'}]
    if first != r['status']:
        reason = REASON.get(r['id'], 'Independent sources added (second sourcing pass).')
        r['statusHistory'].append({'date': D, 'status': r['status'], 'reason': reason})
out = os.path.join(os.path.dirname(__file__), '..', 'coach-effect.json')
json.dump({'domain': 'measured-rate', 'rows': rows}, open(out, 'w'), indent=2, ensure_ascii=False)
open(out, 'a').write('\n')
for r in rows: print(r['id'], r['status'])
