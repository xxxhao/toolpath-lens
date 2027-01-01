import type { MachineId } from './types';

export interface SampleProgram {
  id: string;
  name: string;
  machine: MachineId;
  description: string;
  code: string;
}

export const SAMPLES: SampleProgram[] = [
  {
    id: 'fanuc-bracket',
    name: '支架轮廓与啄钻',
    machine: 'fanuc',
    description: 'Fanuc 0i 风格：T01 铣外轮廓（G01/G03 圆角），T02 用 G83 啄钻四个孔。',
    code: `%
O1001 (BRACKET PLATE - FANUC 0I)
(T01 D10 FLAT END MILL - OUTER PROFILE)
G90 G21 G17 G40 G49 G80 G94
G54
T01 M06
S6000 M03
G00 X-10. Y-10. Z50.
G43 H01 Z10. M08
G00 X0. Y0. Z5.
G01 Z-3. F120
G01 X80. Y0. F600
G03 X90. Y10. I0. J10.
G01 X90. Y50.
G03 X80. Y60. I-10. J0.
G01 X10. Y60.
G03 X0. Y50. I0. J-10.
G01 X0. Y10.
G03 X10. Y0. I10. J0.
G01 X0. Y0.
G00 Z10.
G00 Z50. M09
(T02 D5 PEck DRILL - 4 HOLES)
T02 M06
S2500 M03
G54
G00 X10. Y10. Z50.
G43 H02 Z10.
G99 G83 X10. Y10. Z-12. R2. Q3. F180
X70.
Y50.
X10.
G80
G00 Z50. M09
M05
M30
%
`,
  },
  {
    id: 'fanuc-dialog',
    name: 'G91 子程序往复',
    machine: 'fanuc',
    description: 'Fanuc 本地子程序：G91 增量 + M98 P2002 L2 两次调用，自然形成按 Y 偏移的往复刀路。',
    code: `%
O1002 (LOCAL SUBPROGRAM RASTER - FANUC)
G90 G21 G17 G40 G49 G80 G94
G54
T01 M06
S4000 M03
G00 X0. Y0. Z20.
G43 H01 Z5. M08
G01 Z-1. F100
G91
M98 P2002 L2
G90
G00 Z20. M09
M05
M30
%
%
O2002 (LOCAL SUBPROGRAM - RASTER STEP)
G01 X20. F250
G01 Y8.
G01 X-20.
G01 Y2.
M99
%
`,
  },
  {
    id: 'mazak-cover',
    name: '盖板轮廓与环形槽',
    machine: 'mazak',
    description: 'Mazak Smooth/Matrix EIA/ISO：外轮廓圆角 G03、整圆 G02 环槽 + G81 钻孔。',
    code: `%
O3001 (MAZAK SMOOTH EIA/ISO - COVER PLATE)
(T01 D10 FLAT END MILL - PROFILE + GROOVE)
G90 G21 G17 G40 G49 G80 G94
G54
T01 M06
S5200 M03
G00 X-10. Y-10. Z50.
G43 H01 Z10. M08
G00 X0. Y0. Z5.
G01 Z-2. F140
G01 X60. Y0. F560
G03 X70. Y10. I0. J10.
G01 X70. Y40.
G03 X60. Y50. I-10. J0.
G01 X10. Y50.
G03 X0. Y40. I0. J-10.
G01 X0. Y10.
G03 X10. Y0. I10. J0.
G01 X0. Y0.
G00 Z5.
G00 X35. Y25.
G01 Z-1.5 F120
G02 X35. Y25. I-9. J0. F420
G00 Z20.
G00 Z50. M09
(T02 D6 DRILL - G81)
T02 M06
S2400 M03
G00 X12. Y12. Z50.
G43 H02 Z10. M08
G99 G81 X12. Y12. Z-9. R2. F200
X58. Y12.
X58. Y38.
X12. Y38.
G80
G00 Z50. M09
M05
M30
%
`,
  },
  {
    id: 'okuma-mount',
    name: '安装板 · CALL 钻孔',
    machine: 'okuma',
    description: 'Okuma OSP：$O....MIN% 程序头、G15 H01 工件坐标、G56 H01 刀长补偿，主程序 CALL O4002，子程序 RTS 返回。',
    code: `$O4001.MIN%
(OKUMA OSP-P300 - MOUNTING PLATE)
(MAIN PROGRAM - PROFILE + FULL CIRCLE GROOVE)
G90 G21 G17 G40 G80 G94
G15 H01 (WORK COORDINATE SYSTEM 1)
G00 Z50.
T01 M06
G56 H01 (TOOL LENGTH COMPENSATION 1)
S5500 M03
G00 X-10. Y-10. Z10. M08
G00 Z5.
G01 Z-2. F150
G01 X70. Y0. F600
G03 X80. Y10. I0. J10.
G01 X80. Y40.
G03 X70. Y50. I-10. J0.
G01 X10. Y50.
G03 X0. Y40. I0. J-10.
G01 X0. Y10.
G03 X10. Y0. I10. J0.
G01 X0. Y0.
G00 Z10.
G00 X40. Y25.
G00 Z5.
G01 Z-1.5 F120
G02 X40. Y25. I-12. J0. F450
G00 Z30.
CALL O4002
G00 Z50. M09
M05
M02
%
$O4002.MIN%
(LOCAL SUBPROGRAM - DRILL FOUR HOLES)
G90 G21 G17 G94
G15 H01
G00 Z50.
T02 M06
G56 H02
S2200 M03
G00 X20. Y20. Z30. M08
G99 G83 X20. Y20. Z-12. R2. Q3. F160
X70. Y20.
X70. Y40.
X20. Y40.
G80
G00 Z50. M09
RTS
%
`,
  },
  {
    id: 'brother-sensor',
    name: '传感器支架 · G73 断屑',
    machine: 'brother',
    description: 'Brother B00：T01 铣外形（G03 圆角）与 G02 内圆环槽，T02 用 G73 断屑啄钻。',
    code: `%
O5001 (BROTHER B00 - SENSOR BRACKET)
(T01 D8 FLAT END MILL - OUTER CONTOUR)
G90 G21 G17 G40 G49 G80 G94
G54
T01 M06
S6500 M03
G00 X-12. Y-12. Z40. M08
G43 H01 Z10.
G00 X0. Y0. Z5.
G01 Z-2.5 F140
G01 X50. Y0. F700
G03 X60. Y10. I0. J10.
G01 X60. Y30.
G03 X50. Y40. I-10. J0.
G01 X10. Y40.
G03 X0. Y30. I0. J-10.
G01 X0. Y10.
G03 X10. Y0. I10. J0.
G01 X0. Y0.
G00 Z10.
G00 Z2.
G00 X30. Y20.
G01 Z-1. F120
G02 X30. Y20. I-6. J0. F450
G00 Z10.
G00 Z40. M09
(T02 D5 DRILL - G73 CHIP BREAK)
T02 M06
S3000 M03
G00 X15. Y25. Z30. M08
G43 H02 Z10.
G98 G73 X15. Y25. Z-10. R2. Q3. F200
X45. Y25.
G80
G00 Z40. M09
M05
M30
%
`,
  },
];

export function getSample(id: string): SampleProgram | undefined {
  return SAMPLES.find((sample) => sample.id === id);
}
