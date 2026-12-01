// The seat's play designer (G-90) on the real football-lang designer: a new draft has the group's eleven,
// dragging snaps by the designer's parameters, the rule set's landmarks give the field lines, the real
// validator judges the picture, and publishing a legal play keeps a version.
import { describe, it, expect } from 'vitest';
import { PlayDesignerDesk } from '../../src/play/play-designer-desk.ts';
import { FootballDesk } from '../../src/play/football-desk.ts';

const desk = () => new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => '2026, week 1' });

describe('play designer desk', () => {
  it('opens a blank 11 personnel draft with field lines from the rule set', () => {
    const d = desk();
    const v = d.view();
    expect(v.canvas.markers.length).toBe(11);
    const [l, r] = v.canvas.lines.sidelines;
    expect(r - l).toBeCloseTo(160 / 3, 6);
    expect(v.canvas.lines.hashes[0]).toBeGreaterThan(l);
    expect(v.parts.find((p) => p.kind === 'personnel')!.options.map((o) => o.id)).toContain('12');
    expect(v.counts.refused).toBe(0);
  });

  it('drags snap, the validator speaks, and personnel can change', () => {
    const d = desk();
    const role = d.view().canvas.markers.find((m) => !m.lineman && !m.onLine)!.role;
    d.send({ type: 'drag', role, raw: [-1.04, 12.31], free: false });
    const m = d.view().canvas.markers.find((x) => x.role === role)!;
    expect(m.at).not.toEqual([-1.04, 12.31]);
    d.send({ type: 'select', role });
    expect(d.view().properties!.readout.length).toBeGreaterThan(0);
    d.send({ type: 'choose_part', kind: 'personnel', id: '12' });
    expect(d.play.personnel).toBe('12');
  });

  it('the Against tab lines the defensive calls up against the drawn formation', () => {
    const d = desk();
    const looks = d.view().looks;
    expect(looks.length).toBeGreaterThan(0);
    d.send({ type: 'look', id: looks[0]!.id });
    const shown = d.view().canvas.look!;
    expect(shown.id).toBe(looks[0]!.id);
    expect(shown.markers.length).toBe(11);
    // Defenders stand on their side of the ball.
    expect(shown.markers.every((m) => m.at[0] >= 0)).toBe(true);
  });

  it('the parts list offers the content formations, the book protections and tags, and the drop', () => {
    const book = new FootballDesk({ teamId: 4, ruleSetId: 'pro_2026', level: 'pro' });
    const d = new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => 'x', bookParts: () => book.playbook.parts.values() });
    const part = (k: string) => d.view().parts.find((p) => p.kind === k)!;
    const formation = part('formation').options.find((o) => o.label.endsWith('(11)'))!;
    const before = JSON.stringify(d.play.slots.map((x) => x.at));
    d.send({ type: 'choose_part', kind: 'formation', id: formation.id });
    expect(d.play.formation.id).toBe(formation.id);
    expect(JSON.stringify(d.play.slots.map((x) => x.at))).not.toBe(before);
    const protection = part('protection').options[0]!;
    d.send({ type: 'choose_part', kind: 'protection', id: protection.id });
    expect(d.play.protection!.id).toBe(protection.id);
    const tag = part('tags').options[0]!;
    d.send({ type: 'choose_part', kind: 'tags', id: tag.id });
    expect(d.play.tagsAllowed).toEqual([tag.id]);
    d.send({ type: 'choose_part', kind: 'tags', id: tag.id });
    expect(d.play.tagsAllowed).toEqual([]);
    d.send({ type: 'choose_part', kind: 'qb', id: 'drop5' });
    expect(d.play.qb.dropSteps).toBe(5);
  });

  it('the steps read in words: book words for protection and tags, the formation name, the drop spelled out', () => {
    const book = new FootballDesk({ teamId: 4, ruleSetId: 'pro_2026', level: 'pro' });
    const d = new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => 'x', bookParts: () => book.playbook.parts.values() });
    const part = (k: string) => d.view().parts.find((p) => p.kind === k)!;
    expect(part('qb').value).toBe('3-step drop, progression read');
    const protection = part('protection').options[0]!;
    d.send({ type: 'choose_part', kind: 'protection', id: protection.id });
    // The 2026-11-30 screenshot showed "protection.basedropback": the id, never the word.
    expect(part('protection').value).toBe(protection.label);
    expect(part('protection').value).not.toContain('.');
    const tag = part('tags').options[0]!;
    d.send({ type: 'choose_part', kind: 'tags', id: tag.id });
    expect(part('tags').value).toBe(tag.label);
    const formation = part('formation').options[0]!;
    d.send({ type: 'choose_part', kind: 'formation', id: formation.id });
    expect(part('formation').value).not.toContain('_');
    expect(part('formation').value).toContain('strength');
    d.send({ type: 'name_part', part: 'concept', text: 'Stick' });
    expect(part('concept').value).toBe('Stick');
    d.send({ type: 'undo' });
    expect(part('concept').value).toBe('');
  });

  it('a route drawn after a motion starts where the motion ends (2026-12-01: "I can\'t draw a route off of motion")', () => {
    const d = desk();
    const m0 = d.view().canvas.markers.find((m) => !m.lineman && !m.onLine)!;
    const [depth, lateral] = m0.at;
    d.send({ type: 'select', role: m0.role });
    d.send({ type: 'draw_begin', target: 'motion' });
    d.send({ type: 'draw_point', raw: [depth, lateral - 8], kind: 'cut' });
    d.send({ type: 'draw_end', behavior: null, free: false });
    const moved = d.view().canvas.markers.find((m) => m.role === m0.role)!;
    expect(moved.at).toEqual(m0.at);
    expect(moved.snapAt).toBeDefined();
    const end = moved.snapAt!;
    expect(end[1]).not.toBe(lateral);
    // Straight upfield from the end of the motion: a vertical leg there, not a diagonal from where he lined up.
    d.send({ type: 'draw_begin', target: 'path' });
    d.send({ type: 'draw_point', raw: [end[0] + 10, end[1] + 0.3], kind: 'cut' });
    d.send({ type: 'draw_point', raw: [end[0] + 10, end[1] + 0.4], kind: 'cut' }); // the double-click on the last spot
    d.send({ type: 'draw_end', behavior: 'route', free: false });
    const after = d.view().canvas.markers.find((m) => m.role === m0.role)!;
    expect(after.path.length).toBe(1);
    expect(after.path[0]![1]).toBe(end[1]);
    expect(after.path[0]![0]).toBeGreaterThan(end[0]);
    // A player with no motion has no snap spot of his own: his route starts at his alignment.
    expect(d.view().canvas.markers.filter((m) => m.role !== m0.role).every((m) => m.snapAt === undefined)).toBe(true);
  });

  it('a published play goes into the playbook, and publishing it again replaces it', () => {
    const book = new FootballDesk({ teamId: 4, ruleSetId: 'pro_2026', level: 'pro' });
    const before = book.playbookView('offense', {}).rows.length;
    const d = new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => '2026, week 1', onPublish: (p, v) => book.addDesigned(p, v) });
    d.send({ type: 'publish', confirmIllegal: false });
    expect(d.published.map((x) => x.version)).toEqual([1]);
    const id = `design:${d.play.id}`;
    const rows = book.playbookView('offense', {}).rows;
    expect(rows.length).toBe(before + 1);
    const row = rows.find((r) => r.id === id)!;
    expect(row.status).toBe('valid');
    expect(book.playbook.plays.get(id)!.parts.personnel).toBeDefined();
    d.send({ type: 'notes', text: 'beat cover 3' });
    d.send({ type: 'publish', confirmIllegal: false });
    expect(d.published.map((x) => x.version)).toEqual([1, 2]);
    expect(book.playbookView('offense', {}).rows.filter((r) => r.id === id).length).toBe(1);
    expect(book.playbook.plays.get(id)!.origin).toContain(':v2');
    // The staff draft no drawn play onto a sheet (it has no content play yet), and nothing breaks.
    book.prepare('1');
    expect(book.sheets().offense.boxes.flatMap((b) => b.entries).some((e) => e.call.playId === id)).toBe(false);
  });
  it('the career save keeps the open draft, unpublished or edited past its version, and the week\'s design hours', () => {
    let week = '2026:regular:3';
    const d = new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => '2026, week 3', weekKey: () => week });
    const before = d.saveVersion;
    d.send({ type: 'select', role: d.play.slots[0]!.role });
    expect(d.saveVersion).toBe(before); // a selection is not saved work
    d.send({ type: 'notes', text: 'beat cover 3' });
    expect(d.saveVersion).toBeGreaterThan(before);
    d.send({ type: 'publish', confirmIllegal: false });
    d.send({ type: 'notes', text: 'beat cover 3, alert the post' }); // edited past version 1, not published
    // Hours charged this week come back with their week (none charged by the bench without a game, so seed them).
    d.restore({ ...d.save(), hours: { week, usedH: 2.5 } });
    expect(d.hoursUsed()).toBe(2.5);
    const saved = JSON.parse(JSON.stringify(d.save())) as ReturnType<PlayDesignerDesk['save']>;

    const back = new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => '2026, week 3', weekKey: () => week });
    back.restore(saved);
    expect(back.play).toEqual(d.play);
    expect(back.play.notes).toBe('beat cover 3, alert the post');
    expect(back.published.map((x) => x.version)).toEqual([1]);
    expect(back.view()).toEqual(d.view());
    expect(back.hoursUsed()).toBe(2.5);
    expect(back.view().hours.usedThisWeekH).toBe(2.5);
    // The draft is still the one that was published (same id, version 1 is its base): publishing again makes v2.
    back.send({ type: 'publish', confirmIllegal: false });
    expect(back.published.map((x) => x.version)).toEqual([1, 2]);
    expect(back.published[1]!.play.id).toBe(d.play.id);
    // A new draft never reuses a saved id.
    back.newPlay();
    expect(back.play.id).not.toBe(d.play.id);
    // The week turns: the hours start again.
    week = '2026:regular:4';
    expect(back.hoursUsed()).toBe(0);
  });

  it('a save made before drafts were kept still loads, with a fresh draft numbered after the saved ones', () => {
    const d = desk();
    d.send({ type: 'publish', confirmIllegal: false });
    const old = { seq: d.save().seq, published: d.save().published };
    const back = desk();
    back.restore(JSON.parse(JSON.stringify(old)));
    expect(back.published.map((x) => x.version)).toEqual([1]);
    expect(back.play.id).not.toBe(d.play.id);
    expect(back.hoursUsed()).toBe(0);
  });
  it('design hours charged in an earlier week do not count against the new one, and a charge bumps the save', () => {
    let week = '2026:regular:3';
    const d = new PlayDesignerDesk({ ruleSetId: 'pro_2026', calendarLabel: () => '2026, week 3', weekKey: () => week });
    // The bench is the only command that charges hours, and it needs a game; the charge itself is what is checked.
    const charge = (h: number) => (d as unknown as { charge(h: number): void }).charge(h);
    charge(1.5); charge(1);
    expect(d.hoursUsed()).toBe(2.5);
    expect(d.save().hours).toEqual({ week: '2026:regular:3', usedH: 2.5 });
    week = '2026:regular:4';
    expect(d.save().hours).toEqual({ week: '2026:regular:4', usedH: 0 });
    charge(0.5);
    expect(d.hoursUsed()).toBe(0.5);
  });
});
