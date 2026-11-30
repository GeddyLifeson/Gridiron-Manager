// One history season through the new-game runner, as the app plays it (reference resolver): time, progress
// reports, and whether the bar only moves forward. Run: npx tsx scripts/history-season-probe.ts
import { newgame } from '../packages/app-services/src/index.ts';
const t0 = Date.now(); let reports = 0; let last = null as newgame.Progress | null; let fr: number[] = [];
const d = newgame.runDraft({ seedHex: '00000000000a11ce', size: (process.argv[2] ?? 'small') as 'small', historySeasons: 1, careerStartYear: 2026 }, 0, { now: Date.now, onProgress: (p) => { reports++; last = p; fr.push(p.fraction); if (reports % 40 === 0) console.log(((Date.now()-t0)/1000).toFixed(1), 'w', p.week, p.seasonGamesPlayed, '/', p.seasonGames, (p.fraction*100).toFixed(1)+'%', JSON.stringify(p.recent[0]), JSON.stringify(p.leaders)); } });
console.log('total', (Date.now()-t0)/1000, 's reports', reports, 'film', d.film.length, d.film[0]?.resolverId);
console.log('monotonic', fr.every((x,i)=> i===0 || x >= fr[i-1]!), 'last', JSON.stringify(last && { ...last, recent: last.recent.length }));
