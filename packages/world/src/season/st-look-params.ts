// Kicking-game looks of the sim's return units (tick content, F12, J9.4.3): how many men the punt return team rushes.
// Measured, not chosen: PFF charting of every 2018-2020 regular-season punt, published by the NFL in the 2022 Big Data
// Bowl (`PFFScoutingData.csv` column `puntRushers`, joined to `plays.csv` specialTeamsPlayType 'Punt'; 5,991 punts).
// Script and output: research/tuning/kick-blocks/punt_rush.py and punt_rush_output.txt in the project files.
// Seven or more rushers is the punt-block call (`st.pr.block`, the chart's punt_block share); 0 to 6 are the return look.
import type { Contract } from '@gm/engine-core';

export const ST_LOOK_MODULE = 'world.st-look';

type Row = Omit<Contract.TuningParam, 'belongsTo' | 'status'>;
const SRC = 'PFF puntRushers, NFL Big Data Bowl 2022, 2018-2020 punts (1 of 3: one charting source)';
const rows: Row[] = [
  // Share of return looks (punts with 0 to 6 rushers, 5,761 punts) that rush this many: 2983, 1321, 593, 256, 209, 229, 170.
  { name: 'stlook.puntRush.r0', value: 0.5178, min: 0, max: 1, unit: 'share', basis: 'assumption', leaf: 'J9.4.3', constrainedBy: SRC },
  { name: 'stlook.puntRush.r1', value: 0.2293, min: 0, max: 1, unit: 'share', basis: 'assumption', leaf: 'J9.4.3', constrainedBy: SRC },
  { name: 'stlook.puntRush.r2', value: 0.1029, min: 0, max: 1, unit: 'share', basis: 'assumption', leaf: 'J9.4.3', constrainedBy: SRC },
  { name: 'stlook.puntRush.r3', value: 0.0444, min: 0, max: 1, unit: 'share', basis: 'assumption', leaf: 'J9.4.3', constrainedBy: SRC },
  { name: 'stlook.puntRush.r4', value: 0.0363, min: 0, max: 1, unit: 'share', basis: 'assumption', leaf: 'J9.4.3', constrainedBy: SRC },
  { name: 'stlook.puntRush.r5', value: 0.0398, min: 0, max: 1, unit: 'share', basis: 'assumption', leaf: 'J9.4.3', constrainedBy: SRC },
  // r6 takes the remainder (170 of 5,761 = 0.0295).
];

export const PARAMS: Contract.ParamFile = {
  module: ST_LOOK_MODULE,
  version: '0.1.0',
  params: rows.map((r) => ({ ...r, belongsTo: ST_LOOK_MODULE, status: 'starting' as const })),
};
