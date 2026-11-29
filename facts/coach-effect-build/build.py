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
MIT = 'MIT Sloan, "Coaching matters," Ideas Made to Matter (https://mitsloan.mit.edu/ideas-made-to-matter/coaching-matters)'

rows = [
 {'id': 'F-coach-effect-0001', 'level': 'both', 'domain': 'measured-rate',
  'statement': 'In school teaching, one standard deviation of teacher quality (value added) moves a student\'s yearly test score by about 0.11 to 0.16 student standard deviations: about 0.15 to 0.16 in math and 0.11 to 0.12 in reading.',
  'value': '0.11-0.16', 'unit': 'student SD per teacher SD per year', 'validFor': 'US grades 3-8, 1989-2009 data',
  'sources': [
   src(CFR, 'Section on the standard deviation of teacher effects, Table 2 Panel B final row (sigma 0.163 math, 0.124 English, elementary)', 'chetty-friedman-rockoff', 'This method yields estimates of', primary=True),
   src(HR, 'p. 267, Table 1 summary of existing estimates', 'hanushek-rivkin', 'the average standard deviation for reading is 0.11 and for math is 0.15'),
  ],
  'usedBy': ['league.development.teaching.swing'],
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
  'usedBy': ['league.development.teaching.swing'],
  'notes': 'Lipsey 2012 shares an author with the 2008 benchmark paper, so both sit in one independence group. The 0.3 ratio is computed here from two independent teacher papers over one benchmark source. Children learning school subjects gain far more per year than pro athletes near their peak, so 0.3 is an upper bound for the game, not a target.'},
 {'id': 'F-coach-effect-0003', 'level': 'both', 'domain': 'measured-rate',
  'statement': 'In professional and college sports, most coaches show no statistically reliable effect on the improvement or productivity of the players they coach; a few coaches at the tails do.',
  'validFor': 'NBA 1977-2008, NCAA D-I basketball 17 seasons, MLB 1993-2013',
  'sources': [
   src(BERRI, 'abstract', 'berri-nba-2009', 'Most coaches, however, do not have a statistically significant impact on their players or their teams', how='secondary summary'),
   src(CROFT, 'abstract (80+ coaches, 28,581 player observations, absorbed regression)', 'croft-ncaab-2023', 'Results indicated that there were no substantial effects that most coaches significantly alter the productivity of the players.', how='secondary summary'),
   src(CARL14, 'reliable change index section, hitting coaches then pitching coaches (reliability in the .20s at 50 player-seasons)', 'carleton-bp', 'There does not appear to be any reliably measurable talent that hitting coaches have for inducing big improvements in the hitters under their care.'),
  ],
  'usedBy': ['world.teaching.zAtScaleEdge', 'league.development.teaching.swing'],
  'notes': 'Berri 2009 and Croft 2023 share Berri and Mondello as authors but are separate data sets (NBA, NCAA). Carleton adds of pitching coaches: "found roughly the same thing". Carleton warns this does not mean coaches do not matter: big-league players have done most of their development already.'},
 {'id': 'F-coach-effect-0004', 'level': 'pro', 'domain': 'measured-rate',
  'statement': 'Individual NFL offensive coordinators measurably change quarterback development; elite and poor coordinators differ significantly, though coordinator characteristics (experience, background) predict little.',
  'validFor': 'NFL',
  'sources': [src(PITTS, 'abstract', 'pitts-evans', 'individual offensive coordinators do seem to play a role in quarterback development', how='secondary summary')],
  'usedBy': ['league.development.teaching.swing'],
  'notes': 'Full text was blocked to the cloud fetch (Wiley bot wall); effect sizes not read. Next step: read the PDF through the PC browser.'},
 {'id': 'F-coach-effect-0005', 'level': 'both', 'domain': 'measured-rate',
  'statement': 'Head coaches explain about 20 to 30 percent of variation in team results; the share is larger in college football (point margin 0.292) than in the NFL (0.231).',
  'value': 1.12, 'unit': 'college/NFL ratio of coach effect SD (sqrt of 0.292/0.231)', 'validFor': 'NFL 1922-2016, college football 1900-2016',
  'sources': [
   src(BF, 'Tables 2 and 3, point margin prop: NFL .231, college football .292', 'berry-fowler', 'the estimated effects are larger for college football than for professional football'),
  ],
  'usedBy': [],
  'notes': 'One study (MIT Sloan Ideas Made to Matter, Coaching matters, reports the same paper, so it is not a second source). Team results, not player development; kept for the bible open question whether college coaches should have a wider range.'},
 {'id': 'F-coach-effect-0006', 'level': 'pro', 'domain': 'measured-rate',
  'statement': 'The best and worst MLB pitching coaches 1993-2012 sat about 0.15 to 0.45 runs of FIP per nine innings from average (a team FIP near 4.0, so roughly 4 to 11 percent).',
  'validFor': 'MLB 1993-2012, coaches with 10+ pitcher-seasons',
  'sources': [src(CARL13, 'best and worst pitching coach effects on FIP table', 'carleton-bp', "Mazzone's pitchers, on the whole, performed about a third of a run better (as measured by FIP) than we might have expected them to.")],
  'usedBy': [], 'notes': 'Performance levels, not yearly gain; Carleton\'s 2014 follow-up (F-coach-effect-0003) found these coach rankings unreliable.'},
 {'id': 'F-coach-effect-0007', 'level': 'pro', 'domain': 'measured-rate',
  'statement': 'Bundesliga teams with a manager at the 80th ability percentile win about 0.30 more points per game than with one at the 20th, against an average of 1.41 points per game (about plus or minus 10 percent around the middle).',
  'value': 0.3, 'unit': 'points per game (80th vs 20th percentile)', 'validFor': 'Bundesliga 1993/94-2013/14',
  'sources': [src(MSSW, 'introduction; Table 2 note on average points', 'muehlheusser-et-al', 'teams employing a manager at the 80% ability percentile gain on average')],
  'usedBy': [], 'notes': 'Team results under head managers, not development.'},
]
for r in rows:
    r['status'] = status(r)
    r['statusHistory'] = [{'date': D, 'status': r['status'], 'reason': 'First entry: sources read in the open-network cloud environment.'}]
out = os.path.join(os.path.dirname(__file__), '..', 'coach-effect.json')
json.dump({'domain': 'measured-rate', 'rows': rows}, open(out, 'w'), indent=2, ensure_ascii=False)
open(out, 'a').write('\n')
for r in rows: print(r['id'], r['status'])
