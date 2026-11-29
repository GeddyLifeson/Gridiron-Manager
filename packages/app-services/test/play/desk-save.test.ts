// The football desk and the play designer in a career save (Marlon, 2026-11-29): a loaded career keeps the coach's
// call sheet edits, his playbook and the plays he drew, and a new draft never reuses a published play's id.
import { describe, it, expect } from 'vitest';
import { FootballDesk, PlayDesignerDesk, decodeDeskValue, encodeDeskValue, type FootballDeskSave, type PlayDesignerSave } from '../../src/play/index.ts';

const fresh = () => new FootballDesk({ teamId: 4, ruleSetId: 'pro_2026', level: 'pro' });
const designerFor = (book: FootballDesk) => new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => '2026, week 1', onPublish: (p, v) => book.addDesigned(p, v) });
/** Through JSON, as the save file holds it. */
const disk = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('desk save', () => {
  it('tags Maps and Sets and refuses functions', () => {
    const v = { a: new Map<string, unknown>([['x', new Set([1, 2])], ['y', { z: [new Map([[3, 'q']])] }]]), n: null, u: undefined };
    const back = decodeDeskValue(disk(encodeDeskValue(v))) as typeof v;
    expect(back.a.get('x')).toEqual(new Set([1, 2]));
    expect((back.a.get('y') as { z: Map<number, string>[] }).z[0]!.get(3)).toBe('q');
    expect('u' in back).toBe(false);
    expect(() => encodeDeskValue({ f: () => 1 })).toThrow(/\$\.f is not plain data/);
  });

  it('a loaded desk keeps the call sheet edits, the playbook, last week\'s sheets and the drawn plays', () => {
    const d = fresh();
    const des = designerFor(d);
    des.send({ type: 'publish', confirmIllegal: false });
    const drawnId = `design:${des.play.id}`;
    d.prepare('1');
    d.prepare('2');
    const box = d.sheets().offense.boxes.find((b) => b.entries.length > 1)!;
    const gone = box.entries[0]!;
    expect(d.runGameplan('offense', { kind: 'remove_entry', boxId: box.id, entryId: gone.id }).ok).toBe(true);
    expect(d.runInstall('offense', 'week', { kind: 'fill' }).ok).toBe(true);
    expect(Object.keys(d.installSource('offense', 'week').placed).length).toBeGreaterThan(0);

    const saved = disk({ football: d.save(), designer: des.save() }) as { football: FootballDeskSave; designer: PlayDesignerSave };
    const back = fresh();
    const backDes = designerFor(back);
    back.restore(saved.football);
    backDes.restore(saved.designer);

    expect(back.gameId).toBe('2');
    expect(back.sheets()).toEqual(d.sheets());
    expect(back.sheets().offense.boxes.find((b) => b.id === box.id)!.entries.some((e) => e.id === gone.id)).toBe(false);
    expect(back.hasLastWeek('offense')).toBe(true);
    expect(back.playbook.plays.get(drawnId)).toEqual(d.playbook.plays.get(drawnId));
    expect(back.designedPlay(drawnId)).toEqual(d.designedPlay(drawnId));
    expect(back.installView('offense', 'week')).toEqual(d.installView('offense', 'week'));
    // The same game keeps the edits; the console calls from the restored sheet.
    back.prepare('2');
    expect(back.consoleConfig('2', []).sheets.offense).toEqual(d.consoleConfig('2', []).sheets.offense);
    // Saving the restored desk gives the same save back.
    expect(disk(back.save())).toEqual(disk(d.save()));
    // New ids keep counting after the saved ones.
    expect(back.sheetEntry('x').id).toBe(d.sheetEntry('x').id);
    // The designer keeps its versions and reopens the draft that was open (2026-11-29: drafts are saved); a new
    // draft is numbered after the published one.
    expect(backDes.published.map((p) => p.version)).toEqual([1]);
    expect(`design:${backDes.play.id}`).toBe(drawnId);
    backDes.newPlay();
    expect(`design:${backDes.play.id}`).not.toBe(drawnId);
  });

  it('refuses a desk saved for another team', () => {
    const saved = disk(fresh().save());
    const other = new FootballDesk({ teamId: 5, ruleSetId: 'pro_2026', level: 'pro' });
    expect(() => other.restore(saved)).toThrow(/team 4/);
  });
});
